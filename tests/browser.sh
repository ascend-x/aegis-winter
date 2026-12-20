#!/usr/bin/env bash
set -euo pipefail
export AEGIS_TABLE="AegisTest$(date +%s%N)"
export PORT=8001 AEGIS_WORKERS=1
if [[ "${AEGIS_ENV:-local}" != local || -n "${AEGIS_OPERATORS:-}" || -n "${DYNAMO_ENDPOINT:-}" ]]; then exit 1; fi
./start.sh >/tmp/aegis-browser.log 2>&1 &
pid=$!
trap 'kill -TERM "$pid" 2>/dev/null || true; wait "$pid" || true; .venv/bin/python -c "from backend.main import table;table.delete()"' EXIT
for attempt in {1..60}; do
  if curl -sf http://127.0.0.1:8001/ready >/dev/null; then break; fi
  sleep 1
done
kill -0 "$pid"
node tests/browser.cjs
