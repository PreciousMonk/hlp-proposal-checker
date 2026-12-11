#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if [ ! -d "$ROOT_DIR/frontend/dist" ]; then
  echo "Building frontend..."
  (cd "$ROOT_DIR/frontend" && npm run build)
fi

PORT="${PORT:-8000}"
echo "Starting HLP Proposal Checker on http://0.0.0.0:${PORT}"
exec uvicorn backend.main:app --host 0.0.0.0 --port "$PORT"
