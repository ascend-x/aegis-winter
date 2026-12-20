#!/usr/bin/env bash
# Linux only. Exercise the actual images with ephemeral local storage and shared loopback.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ "${AEGIS_ENV:-local}" != local || -n "${AEGIS_OPERATORS:-}" || -n "${DYNAMO_ENDPOINT:-}" || -n "${AEGIS_VALKEY_URL:-}" ]];then exit 1;fi
export AEGIS_TABLE="AegisTest$(date +%s%N)"
api="" router=""
cleanup(){
  if [[ -n "$api" ]];then docker stop "$api" >/dev/null || true;fi
  if [[ -n "$router" ]];then docker stop "$router" >/dev/null || true;fi
  .venv/bin/python -c "from backend.main import table; table.delete()" || true
}
trap cleanup EXIT
router=$(docker run --rm -d --network host aegis-router:local osrm-routed --ip 127.0.0.1 --port 5013 --algorithm mld --max-table-size 600 --max-viaroute-size 600 --threads 2 /data/nct.osrm)
api=$(docker run --rm -d --network host -e AEGIS_TABLE -e AEGIS_ROUTER=http://127.0.0.1:5013 aegis-app:verified uvicorn backend.fargate:app --host 127.0.0.1 --port 8026)
for i in {1..35};do
  if curl -fs http://127.0.0.1:8026/_task/ready >/dev/null;then break;fi
  sleep 1
done
docker logs "$api" 2>&1|tail -15
curl -fs http://127.0.0.1:8026/_task/ready
curl -fs http://127.0.0.1:8026/api/shelters | .venv/bin/python -c 'import json,sys; data=json.load(sys.stdin);assert len(data["records"])>=100; print(len(data["records"]),"shelters")'
test "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8026/api/state)" = 401
docker exec "$api" python -c 'from backend.advisors import engine; assert engine()'
