#!/usr/bin/env bash
#
# Refresh the data, serve the dashboard locally and open it in the browser.
# The server keeps running in the foreground; press Ctrl+C to stop it.
#
# Usage: scripts/dev.sh [org] [port]
#   org   organization to fetch (default: nestjs)
#   port  local port to serve on (default: $PORT or 8080)

set -euo pipefail

ORG="${1:-nestjs}"
PORT="${2:-${PORT:-8080}}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
URL="http://localhost:${PORT}"

command -v python3 >/dev/null 2>&1 || { echo "error: python3 not found" >&2; exit 1; }

if curl -fs -o /dev/null --max-time 1 "$URL" 2>/dev/null; then
  echo "error: something is already listening on port ${PORT}. Pass another port: $0 ${ORG} 8081" >&2
  exit 1
fi

"${SCRIPT_DIR}/fetch-repos.sh" "$ORG"

echo "Serving ${ROOT_DIR} at ${URL} (Ctrl+C to stop)" >&2
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$ROOT_DIR" &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true' EXIT INT TERM

# Wait until the server answers before opening the browser.
for _ in $(seq 1 50); do
  if curl -fs -o /dev/null "$URL"; then
    break
  fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "error: server exited early (is port ${PORT} already in use?)" >&2
    exit 1
  fi
  sleep 0.1
done

if command -v open >/dev/null 2>&1; then
  open "$URL"
elif command -v xdg-open >/dev/null 2>&1; then
  xdg-open "$URL"
else
  echo "Open ${URL} in your browser." >&2
fi

wait "$SERVER_PID"
