#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
# Build a portable, filtered startup snapshot without contact tables.
.venv/bin/python - <<'PY'
from backend.directory import BUNDLED, refresh
import json
data=refresh()
tmp=BUNDLED.with_suffix(".tmp")
tmp.write_text(json.dumps(data,ensure_ascii=False))
tmp.replace(BUNDLED)
print(f"Loaded {len(data['records'])} shelters. Fetching public location fields serially.")
PY
.venv/bin/python -m backend.locations
.venv/bin/python - <<'PY'
from backend.locations import FILE
import json
if not FILE.exists():
    raise SystemExit("No detail records available. Retry setup-data.sh later.")
rows=json.loads(FILE.read_text())
print(f"Received {len(rows)} detail records, {sum(bool(v) for v in rows.values())} usable coordinate pairs.")
PY
