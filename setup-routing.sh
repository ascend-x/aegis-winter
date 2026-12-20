#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p routing
img=osrm/osrm-backend@sha256:bdfa60e64ae1376bff6ff5605991be50600132a27469a4a9e77c23afd3a6d555
if docker container inspect aegis-delhi-routing >/dev/null 2>&1; then
  docker start aegis-delhi-routing >/dev/null
else
  if [[ ! -s routing/nct.osrm.mldgr ]];then
    curl -fL --retry 3 https://download.openstreetmap.fr/extracts/asia/india/national_capital_territory_of_delhi-latest.osm.pbf -o routing/nct.tmp
    mv routing/nct.tmp routing/nct.osm.pbf
    run_osrm(){ docker run --rm -u "$(id -u):$(id -g)" -v "$PWD/routing:/data" "$img" "$@" --threads 4; }
    run_osrm osrm-extract -p /opt/car.lua /data/nct.osm.pbf
    run_osrm osrm-partition /data/nct.osrm
    run_osrm osrm-customize /data/nct.osrm
  fi
  docker run -d --name aegis-delhi-routing -p 127.0.0.1:5011:5000 -v "$PWD/routing:/data:ro" "$img" osrm-routed --algorithm mld --max-table-size 600 --max-viaroute-size 600 --threads 4 /data/nct.osrm
fi
for i in {1..45};do
 if curl -sf 'http://127.0.0.1:5011/nearest/v1/driving/77.22,28.62' >/dev/null;then exit 0;fi
 sleep 1
done
echo "Local road router unavailable" >&2
exit 1
