#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
REBUILD=0; FRESH=0; PORT=8000
for a in "$@"; do
  case "$a" in
    --rebuild) REBUILD=1;;
    --fresh) FRESH=1;;
    *) PORT="$a";;
  esac
done

hash_files() {
  if command -v sha1sum >/dev/null; then sha1sum "$@" | sha1sum | cut -d' ' -f1
  else shasum "$@" | shasum | cut -d' ' -f1; fi
}

PY=python3
command -v python3 >/dev/null || PY=python
if [ ! -x backend/.venv/bin/python ]; then
  echo "Creating Python virtual environment..."; "$PY" -m venv backend/.venv
fi
REQ_HASH=$(hash_files backend/requirements.txt)
if [ "$(cat backend/.venv/.req-hash 2>/dev/null || true)" != "$REQ_HASH" ]; then
  echo "Installing Python packages..."
  backend/.venv/bin/python -m pip install -q --upgrade pip
  backend/.venv/bin/python -m pip install -q -r backend/requirements.txt
  echo "$REQ_HASH" > backend/.venv/.req-hash
fi

SRC_HASH=$(hash_files frontend/index.html frontend/package.json frontend/package-lock.json frontend/tsconfig.json frontend/vite.config.ts $(find frontend/src -type f | LC_ALL=C sort))
if [ "$REBUILD" = 1 ] || [ ! -f frontend/dist/index.html ] || [ "$(cat frontend/dist/.src-hash 2>/dev/null || true)" != "$SRC_HASH" ]; then
  command -v npm >/dev/null || { echo "Node.js / npm not found (need 18+). Install it from https://nodejs.org"; exit 1; }
  echo "Frontend code changed since the last build: building..."
  (cd frontend && npm install --no-audit --no-fund && npm run build)
  echo "$SRC_HASH" > frontend/dist/.src-hash
fi

if [ "$FRESH" = 1 ] && [ -d backend/storage ]; then
  BK="backend/storage-backup-$(date +%Y%m%d-%H%M%S)"
  mv backend/storage "$BK"
  echo "Moved your saved layouts, personas and runs to $BK; starting with the shipped samples."
elif [ -d backend/storage ]; then
  OVR=""
  [ -f backend/storage/personas.json ] && OVR="$OVR personas"
  for f in baseline_grid zoned_hub bht_mensa tu_mensa; do
    [ -f "backend/storage/layouts/$f.json" ] && OVR="$OVR $f"
  done
  [ -f backend/storage/staff.json ] && OVR="$OVR cashier-staff"
  if [ -n "$OVR" ]; then
    echo "Note: your own saved copies are used instead of the shipped versions for:$OVR"
    echo "      Run with --fresh to start from the shipped samples (your files are kept in a backup folder)."
  fi
fi

echo "Open http://127.0.0.1:$PORT  (Ctrl+C to stop)"
cd backend && exec .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port "$PORT"
