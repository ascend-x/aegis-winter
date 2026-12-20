#!/usr/bin/env bash
set -euo pipefail
export AEGIS_TABLE="AegisTest$(date +%s%N)"
export PORT=8001
if [[ "${AEGIS_ENV:-local}" != local || -n "${AEGIS_OPERATORS:-}" || -n "${DYNAMO_ENDPOINT:-}" ]]; then exit 1; fi
./start.sh >/tmp/aegis-browser.log 2>&1 &
pid=$!
trap 'kill -TERM "$pid" 2>/dev/null || true; .venv/bin/python -c "from backend.main import table;table.delete()"' EXIT
sleep 2
kill -0 "$pid"
node tests/browser.cjs
