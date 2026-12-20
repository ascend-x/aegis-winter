#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ "${AEGIS_ENV:-local}" == "local" && -z "${DYNAMO_ENDPOINT:-}" ]]; then
  if docker container inspect aegis-winter-database >/dev/null 2>&1; then
    docker start aegis-winter-database >/dev/null
  else
    docker run -d --name aegis-winter-database -p 127.0.0.1:8100:8000 \
      -v aegis-winter-data:/home/dynamodblocal/data -u root \
      amazon/dynamodb-local@sha256:6ada631ec7aa5fc83446855eb17233e3dad184fec47477e8140c6c569cfe0c86 \
      -jar DynamoDBLocal.jar -sharedDb -dbPath ./data
  fi
  for attempt in {1..60}; do
    if curl -s -o /dev/null http://127.0.0.1:8100; then break; fi
    sleep 1
  done
fi
if [[ "${AEGIS_ENV:-local}" == local && -z "${AEGIS_ROUTER:-}" ]]; then
  ./setup-routing.sh
fi
if [[ "${AEGIS_ENV:-local}" == local ]]; then
  if [[ -z "${AEGIS_VALKEY_URL:-}" ]]; then ./setup-cache.sh; fi
  .venv/bin/python -c 'from backend.auth import keys; keys()'
fi
if [[ -n "${AEGIS_METRICS_TOKEN:-}" && -z "${PROMETHEUS_MULTIPROC_DIR:-}" ]]; then
  PROMETHEUS_MULTIPROC_DIR="$(mktemp -d)"
  export PROMETHEUS_MULTIPROC_DIR
fi
exec .venv/bin/uvicorn backend.main:app --workers "${AEGIS_WORKERS:-2}" --timeout-graceful-shutdown 10 --host 127.0.0.1 --port "${PORT:-8000}"
