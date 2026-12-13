# IRIS Board — Static Preview (GitHub Pages ready)

This folder is the **public, read-only** build of the IRIS Board web app. It runs on any
static host (GitHub Pages, Cloudflare Pages, Netlify, S3, nginx) with **no backend** and
**no API keys in the browser**.

## What works here

- Full kanban board UI (columns, cards, step chips, error/checkpoint badges)
- Work-unit explorer tree, assistant panel, settings, density toggle
- Board data served from `data/board.json` — a snapshot exported from the live app

## What is disabled (by design)

| Feature | Behaviour in static mode |
|---|---|
| `POST /api/work` (create) | 501 — read-only |
| `POST /api/work/{id}/step` (advance step) | 501 — read-only |
| `POST /api/work/{id}/verify` | 501 — read-only |
| `POST /api/chat` (LLM assistant) | 501 — no key client-side, ever |

`static-shim.js` intercepts `fetch()` **before** `app.js` runs and returns a clear
"needs the live backend" message instead of a stack trace. A small banner at the bottom
of the page makes the mode obvious.

## Deploy to GitHub Pages

```bash
cd static-preview
git init -q && git add -A
git commit -m "IRIS Board static preview"
git branch -M main
git remote add origin https://github.com/<you>/<repo>.git
git push -u origin main
```

Then in the repo: **Settings → Pages → Source: Deploy from a branch → `main` / `/ (root)`**.

Live URL: `https://<you>.github.io/<repo>/`

> ⚠️ The repo must be **public** (or GitHub Pro) for Pages to serve it, unless you
> deploy to a private repo with GitHub Pages for private repositories (paid).

## Refresh the snapshot

To publish fresh board data, re-export it from the running app:

```bash
python3 - <<'PY'
import json, sys
from pathlib import Path
sys.path.insert(0, '../runtime_src')
import controller as C
from database import init_db
from model import STEP_DEFINITIONS
import server as S

init_db()
works = C.many("SELECT * FROM work_units ORDER BY created_at DESC", ())
cards = [S._card(w) for w in works]
cols = {k: [] for k in ("queued", "running", "blocked", "done")}
for c in cards:
    cols[c["column"]].append(c)
data = {"columns": cols, "step_definitions": STEP_DEFINITIONS,
        "counts": {k: len(v) for k, v in cols.items()}}
Path("data/board.json").write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
print("board.json updated:", data["counts"])
PY
git commit -am "data: refresh board snapshot" && git push
```

## Run the FULL app (with writes + chat)

The live app needs the FastAPI backend — it owns the state machine and keeps the API key server-side:

```bash
cd ..                 # iris-board-app/
pip install -r runtime_src/requirements.txt
export OPENAI_API_KEY=sk-...        # optional; only needed for the assistant
uvicorn server:app --host 0.0.0.0 --port 8140
# → http://localhost:8140
```

To expose it publicly, put it behind a reverse proxy with TLS (Caddy/nginx) and set
`IRIS_BOARD_ORIGINS` to the exact allowed origin (do **not** leave `*` in production).

## Notes

- `404.html` is a copy of `index.html` so unknown paths still land on the board.
- `.nojekyll` stops GitHub Pages from running Jekyll (keeps `_`-prefixed paths intact).
- The static snapshot contains board metadata only — no prompts, no keys, no LLM output.
