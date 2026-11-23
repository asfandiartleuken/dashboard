#!/usr/bin/env bash
# Start the dashboard on http://127.0.0.1:8765  (HOST=0.0.0.0 ./run.sh to open it from other devices in your LAN)
cd "$(dirname "$0")"
exec .venv/bin/uvicorn app.main:app --host "${HOST:-127.0.0.1}" --port "${PORT:-8765}"
