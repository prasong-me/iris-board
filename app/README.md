# IRIS Workspace — a VS Code-style workbench over the IRIS five-step controller

A workspace that drives work units through the five gated steps that already
exist in the packaged `iris-controller` runtime. The UI does **not**
re-implement the state machine: it calls `controller.run_step`,
`controller.final_verify` and `controller.get_work` directly, so the UI can
never advance a step the controller would refuse.

The shell is a VS Code workbench: activity bar, explorer, tabs, editor, assistant
panel, command palette, status bar.

## Layout

```
title bar     File Edit View Run Help   ·  command centre   ·  runtime health
────────────┬──────────────┬───────────────────────────┬──────────────
activity bar │  side bar    │  tab strip + editor       │  assistant
  explorer   │  Explorer    │  Welcome / Board /        │  panel
  search     │  Search      │  work unit / guide /      │  (SSE stream)
  worksteps  │  Worksteps   │  shortcuts                │
  assistant  │  Settings    │                           │
────────────┴──────────────┴───────────────────────────┴──────────────
status bar   main · problems · work units            step n/5 · IRIS · clock
```

| Region | What it does |
|---|---|
| Activity bar | Switches the side bar view; the robot icon focuses the assistant |
| Explorer | `IRIS-WORKSPACE` tree grouped by board column, with a `n/5` badge per item |
| Search | Filter work units by title or id |
| Worksteps | The five steps of the currently open work unit |
| Settings | Density (comfortable/compact) and board auto-refresh, stored in `localStorage` |
| Tabs | Welcome, Board, one tab per open work unit, guide, shortcuts |
| Editor | Welcome page · board (4 columns) · work unit (5 collapsible step cards) |
| Assistant | Context-aware chat panel; the model key stays on the server |
| Status bar | Work-unit count, retained problems, current step, clock |

## Keyboard shortcuts

| Keys | Action |
|---|---|
| `Ctrl`+`Shift`+`P` | Command palette (10 commands, filterable) |
| `Ctrl`+`Shift`+`N` | New work unit |
| `Ctrl`+`B` | Toggle side bar |
| `Ctrl`+`Alt`+`B` | Toggle assistant panel |
| `Ctrl`+`W` | Close current tab |
| `Ctrl`+`Enter` | Send message to assistant |
| `Esc` | Close palette or dialog |

## Why the step names are English

`runtime_src/model.py` is the packaged runtime with one edit: `STEP_DEFINITIONS`
names were translated to English (Concept / Design / Execute / Deliver /
Verify on ChatGPT workspace) so the whole UI is in English. The Thai names
remain in the upstream package at `iris-controller/runtime/model.py:4` if you
want them back.

## Files

```
server.py          FastAPI app: workspace API + LLM proxy + static hosting
web/index.html     workbench shell: title bar, activity bar, tabs, editor, panel
web/styles.css     VS Code dark theme; responsive down to 390px
web/app.js         tree, tabs, board, step forms, palette, SSE chat client
runtime_src/       the packaged controller runtime (verbatim except model.py)
```

## Run

```bash
export IRIS_DB_PATH=/tmp/iris-board.db      # optional; default data/iris.db
python3 -m uvicorn server:app --host 127.0.0.1 --port 8137
```

Open http://127.0.0.1:8137/

## AI assistant

The browser never holds a model key. The server proxies to an OpenAI-compatible
chat-completions endpoint and streams SSE back to the browser.

```bash
export OPENAI_API_KEY=sk-...                 # required
export OPENAI_BASE_URL=https://api.openai.com/v1   # optional, this is the default
export IRIS_CHAT_MODEL=gpt-4o-mini           # optional
```

The system prompt is built server-side and includes the currently selected work
unit (title, status, current step, last 10 step runs) so the assistant can talk
about the open card. The assistant cannot advance a step — only the operator can.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | runtime + chat readiness |
| GET | `/api/board` | kanban columns derived from work_units + step_runs |
| POST | `/api/work` | create a work unit |
| GET | `/api/work/{id}` | full detail: steps, errors, checkpoints, audit, verifications |
| POST | `/api/work/{id}/step` | run one gated step (delegates to `controller.run_step`) |
| POST | `/api/work/{id}/verify` | final expected-vs-actual verification |
| POST | `/api/chat` | SSE assistant stream |

### Gate behaviour (verified in Chromium against the live server)

| Request | Result |
|---|---|
| step 2 before step 1 passed | `422 step 2 requires step 1 to PASS` |
| expected != actual | `409 step N did not pass within M attempts`, error + checkpoint retained |
| expected == actual | `200 {"status":"PASSED","attempt":N,"errors_retained":true}` |
| verify before all 5 pass | `422 steps not passed: [...]` |
| verify with all 5 passed | `200 {"status":"VERIFIED"}` → work status `DELIVERED` |

The board shows every column of the board from `work_units`/`step_runs` only —
there is no second source of truth for status.

## Column mapping

| Column | Derived from |
|---|---|
| Queued | last step status CREATED, or no steps yet |
| Running | last step status CHECKING / WORKING / VERIFYING |
| Blocked | last step status FAILED / BLOCKED |
| Delivered | work status DELIVERED after final verification |

## Known gaps

- `route_tool` in the packaged runtime selects a tool but does not invoke a
  provider, so the board does not offer "run this tool" as a button. That
  would need a real adapter.
- The board does not expose `check_project_policy` / `create_controlled_task`
  (the merged extension). Adding them means surfacing project, phase, budget
  and duplicate-task gates in the UI.
- The board talks to SQLite directly. It does not speak MCP, so it is a
  separate client from the ChatGPT plugin path.
- The VS Code chrome is a visual shell. It does not embed a real file
  explorer: the "Explorer" tree lists work units, not files on disk.
