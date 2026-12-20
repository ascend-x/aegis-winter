#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
for asset in out/index.html backend/shelters.json backend/locations.json models/qwen.gguf routing/nct.osrm.mldgr; do
  [[ -s "$asset" ]] || { echo "Missing $asset. Complete the build in README.md first." >&2; exit 1; }
done
# Build clean, allowlisted Docker contexts. Never send the workspace or keys to Docker.
mkdir -p infra/build
dir=$(mktemp -d infra/build/stage.XXXXXX)
mkdir -p "$dir"/{app/{models,backend},router}
cp infra/Dockerfile requirements.txt "$dir/app/"
cp backend/{*.py,access.cedar,shelters.json,locations.json} "$dir/app/backend/"
cp -r out "$dir/app/"
cp --reflink=auto models/qwen.gguf "$dir/app/models/"
cp infra/Routerfile "$dir/router/Dockerfile"
cp --reflink=auto routing/nct.osrm* "$dir/router/"
ln -sfn "${dir##*/}" infra/build/current
