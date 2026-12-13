"""IRIS Board API — thin read/write layer over the real controller.py + database.py.

No re-implementation of the state machine: run_step / final_verify / checkpoint /
record_error are imported from the packaged runtime so the board can never
invent a transition the controller would refuse.

Board-specific additions (kept out of the controller):
  - GET  /api/board            -> kanban columns derived from work_units + step_runs
  - POST /api/work             -> create_work
  - POST /api/work/{id}/step   -> run_step (gated by the controller)
  - POST /api/work/{id}/verify -> final_verify
  - GET  /api/work/{id}        -> get_work (steps, errors, checkpoints, audit)
  - POST /api/chat             -> LLM proxy; the key never reaches the browser
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).parent / "runtime_src"))

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import controller as C
from database import init_db
from model import STEP_DEFINITIONS, StepStatus

WEB_DIR = Path(__file__).parent / "web"

# The packaged runtime never calls init_db() on import; the board owns that so a
# fresh checkout works without the legacy entrypoints.
init_db()

app = FastAPI(title="IRIS Board API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in os.getenv("IRIS_BOARD_ORIGINS", "*").split(",") if o.strip()],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------------------------------------------------------------- board mapping

COLUMN_OF_STATUS = {
    StepStatus.CREATED.value: "queued",
    StepStatus.CHECKING.value: "running",
    StepStatus.WORKING.value: "running",
    StepStatus.VERIFYING.value: "running",
    StepStatus.FAILED.value: "blocked",
    StepStatus.BLOCKED.value: "blocked",
    StepStatus.PASSED.value: "done",
}


def _card(work: dict) -> dict[str, Any]:
    """One work_unit -> one kanban card. Status is derived, never stored twice."""
    steps = C.many("SELECT * FROM step_runs WHERE work_id=? ORDER BY id", (work["id"],))
    latest: dict[int, dict] = {}
    for s in steps:
        latest[s["step"]] = s
    passed = [n for n, s in latest.items() if s["status"] == StepStatus.PASSED.value]
    last = steps[-1] if steps else None
    status = last["status"] if last else work["status"]
    errors = C.many("SELECT * FROM errors WHERE work_id=? ORDER BY id", (work["id"],))
    checkpoints = C.many("SELECT * FROM checkpoints WHERE work_id=? ORDER BY id", (work["id"],))
    return {
        "id": work["id"],
        "title": work["title"],
        "column": COLUMN_OF_STATUS.get(status, "queued"),
        "status": status,
        "current_step": work["current_step"],
        "steps_passed": sorted(passed),
        "attempts": len(steps),
        "errors": len(errors),
        "checkpoints": len(checkpoints),
        "updated_at": work["updated_at"],
        "steps": [
            {
                "step": n,
                "name": STEP_DEFINITIONS[n]["name"],
                "output": STEP_DEFINITIONS[n]["output"],
                "status": latest.get(n, {}).get("status", "NOT_STARTED"),
                "attempt": latest.get(n, {}).get("attempt"),
                "expected": latest.get(n, {}).get("expected"),
                "actual": latest.get(n, {}).get("actual"),
            }
            for n in range(1, 6)
        ],
    }


@app.get("/api/board")
def board() -> dict[str, Any]:
    works = C.many("SELECT * FROM work_units ORDER BY created_at DESC", ())
    cards = [_card(w) for w in works]
    columns = {k: [] for k in ("queued", "running", "blocked", "done")}
    for c in cards:
        columns[c["column"]].append(c)
    return {
        "columns": columns,
        "step_definitions": STEP_DEFINITIONS,
        "counts": {k: len(v) for k, v in columns.items()},
    }


# ------------------------------------------------------------------- commands


class WorkIn(BaseModel):
    work_id: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=200)


class StepIn(BaseModel):
    step: int = Field(ge=1, le=5)
    expected: str
    actual: str
    note: str = ""
    fail_attempts: int = Field(default=0, ge=0, le=9)
    max_attempts: int = Field(default=10, ge=1, le=10)


class VerifyIn(BaseModel):
    expected: str
    actual: str
    note: str = ""


@app.post("/api/work", status_code=201)
def create_work(item: WorkIn) -> dict[str, Any]:
    if C.one("SELECT * FROM work_units WHERE id=?", (item.work_id,)):
        raise HTTPException(409, f"work_id already exists: {item.work_id}")
    C.create_work(item.work_id, item.title)
    return {"status": "OK", "work_id": item.work_id}


@app.post("/api/work/{work_id}/step", status_code=201)
def run_step(work_id: str, item: StepIn) -> dict[str, Any]:
    """Delegates to the packaged controller. A gate failure is a 422 with the
    controller's own message — the board does not soften or re-word it."""
    try:
        return {"status": "OK", **C.run_step(
            work_id, item.step, item.expected, item.actual, item.note,
            item.fail_attempts, item.max_attempts,
        )}
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.post("/api/work/{work_id}/verify", status_code=201)
def final_verify(work_id: str, item: VerifyIn) -> dict[str, Any]:
    steps = C.many(
        "SELECT step, status FROM step_runs WHERE work_id=? ORDER BY id", (work_id,)
    )
    last: dict[int, str] = {}
    for s in steps:
        last[s["step"]] = s["status"]
    missing = [n for n in range(1, 6) if last.get(n) != StepStatus.PASSED.value]
    if missing:
        raise HTTPException(422, f"steps not passed: {missing}")
    ok = C.verify_pair(item.expected, item.actual)
    status = "VERIFIED" if ok else "NOT VERIFIED"
    with C.get_connection() as conn:
        conn.execute(
            "INSERT INTO verifications(work_id,expected,actual,status,note) VALUES(?,?,?,?,?)",
            (work_id, item.expected, item.actual, status, item.note),
        )
        conn.execute(
            "UPDATE work_units SET status=?, updated_at=CURRENT_TIMESTAMP WHERE id=?",
            ("DELIVERED" if ok else "BLOCKED", work_id),
        )
        conn.execute(
            "INSERT INTO audit_log(work_id,action,details) VALUES(?,?,?)",
            (work_id, "FINAL_VERIFY", status),
        )
    return {"status": status, "expected": item.expected, "actual": item.actual}


@app.get("/api/work/{work_id}")
def work_detail(work_id: str) -> dict[str, Any]:
    data = C.get_work(work_id)
    if not data:
        raise HTTPException(404, "work not found")
    return data


# ----------------------------------------------------------------- AI chat


class ChatIn(BaseModel):
    messages: list[dict[str, Any]]
    work_id: str | None = None


SYSTEM_PROMPT = """You are the IRIS board assistant. You help the operator move a work
unit through five gated steps. The steps are:
1 {s1} -> 2 {s2} -> 3 {s3} -> 4 {s4} -> 5 {s5}
A step only advances when expected == actual (string comparison after trim).
Never claim a step passed unless the operator ran it and the runtime returned PASSED.
Label every statement OBSERVED, DECLARED, UNKNOWN or BLOCKED."""


@app.post("/api/chat")
async def chat(item: ChatIn):
    key = os.getenv("OPENAI_API_KEY")
    if not key:
        raise HTTPException(503, "OPENAI_API_KEY not configured on the server")
    import httpx

    base = os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    system = {"role": "system", "content": SYSTEM_PROMPT.format(
        s1=STEP_DEFINITIONS[1]["name"], s2=STEP_DEFINITIONS[2]["name"],
        s3=STEP_DEFINITIONS[3]["name"], s4=STEP_DEFINITIONS[4]["name"],
        s5=STEP_DEFINITIONS[5]["name"],
    )}
    if item.work_id:
        detail = C.get_work(item.work_id)
        if detail:
            system["content"] += "\n\nCurrent work unit:\n" + json.dumps(
                {"work": detail["work"], "steps": detail["steps"][-10:]},
                ensure_ascii=False,
            )
    payload = {"model": os.getenv("IRIS_CHAT_MODEL", "gpt-4o-mini"),
               "messages": [system, *item.messages], "stream": True}
    async with httpx.AsyncClient(timeout=120) as client:
        req = client.build_request(
            "POST", f"{base}/chat/completions",
            json=payload, headers={"Authorization": f"Bearer {key}"},
        )
        resp = await client.send(req, stream=True)
        if resp.status_code >= 400:
            body = await resp.aread()
            raise HTTPException(resp.status_code, body.decode()[:500])

    async def relay():
        async for line in resp.aiter_lines():
            if line.startswith("data: "):
                chunk = line[6:]
                if chunk == "[DONE]":
                    yield "data: [DONE]\n\n"
                    break
                try:
                    delta = json.loads(chunk)["choices"][0]["delta"].get("content")
                except (KeyError, IndexError, json.JSONDecodeError):
                    continue
                if delta:
                    yield "data: " + json.dumps({"delta": delta}) + "\n\n"

    return StreamingResponse(relay(), media_type="text/event-stream")


@app.get("/health")
def health() -> dict[str, Any]:
    try:
        C.one("SELECT 1 AS ok", ())
        db_ok = True
    except Exception:
        db_ok = False
    return {"status": "ok" if db_ok else "degraded",
            "db": "sqlite" if db_ok else "unavailable",
            "chat": "configured" if os.getenv("OPENAI_API_KEY") else "not_configured"}


app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="web")
