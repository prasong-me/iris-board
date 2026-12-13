# IRIS Board

Kanban control surface for the IRIS state machine.

- **Live site (read-only snapshot):** https://prasong-me.github.io/iris-board/
- Repo layout:
  - `/` → static preview (GitHub Pages). Board data comes from `data/board.json`.
  - `/app/` → the full live application: `server.py` (FastAPI), `runtime_src/` (controller,
    database, model), `web/` (frontend), `deploy/` (Dockerfile, fly.toml, render.yaml).

## Why the root is read-only

GitHub Pages can only serve static files. The board's writes (create work unit, advance step,
final verify) and the AI assistant both need a server. `static-shim.js` intercepts `fetch()`
and returns HTTP 501 with a clear explanation instead of a stack trace.

## Run the full app locally

```bash
cd app
pip install -r runtime_src/requirements.txt
export OPENAI_API_KEY=sk-...      # optional, only for the assistant
uvicorn server:app --host 0.0.0.0 --port 8140
```

## Deploy the full app (writes + chat)

```bash
cd app
fly launch --no-deploy --copy-config --name iris-board
fly secrets set OPENAI_API_KEY=sk-... IRIS_BOARD_ORIGINS=https://your.domain
fly deploy
```

Or use Render: point the dashboard at this repo, it reads `app/render.yaml`.

**Before production:** mount a persistent volume for the SQLite file (container filesystems
are ephemeral) and set `IRIS_BOARD_ORIGINS` to an exact origin — the default `*` would expose
the `/api/chat` LLM proxy to any origin.

See `app/DEPLOY.md` for the full guide.
