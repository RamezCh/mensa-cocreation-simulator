#!/usr/bin/env bash
# One-command setup + run for macOS / Linux:  ./start.sh [--rebuild] [port]
set -euo pipefail
cd "$(dirname "$0")"
REBUILD=0; PORT=8000
for a in "$@"; do case "$a" in --rebuild) REBUILD=1;; *) PORT="$a";; esac; done

if [ ! -x backend/.venv/bin/python ]; then
  echo "Creating Python virtual environment..."; python3 -m venv backend/.venv
fi
backend/.venv/bin/python -m pip install -q --upgrade pip
backend/.venv/bin/python -m pip install -q -r backend/requirements.txt

if [ "$REBUILD" = 1 ] || [ ! -f frontend/dist/index.html ]; then
  command -v npm >/dev/null || { echo "Node.js / npm not found (need 18+)"; exit 1; }
  (cd frontend && npm install --no-audit --no-fund && npm run build)
fi

echo "Open http://127.0.0.1:$PORT  (Ctrl+C to stop)"
cd backend && exec .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port "$PORT"
