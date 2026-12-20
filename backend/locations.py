"""Refresh only coordinates published in DUSIB shelter detail pages, serially."""

import json
import re
import sys
import time
from pathlib import Path

import httpx

from .directory import SOURCE, load

FILE = Path(__file__).with_name("locations.json")


def point(page):
    values = sorted(
        float(v) for v in re.findall(r"var\s+(?:lat|lng)\s*=\s*([0-9.]+)", page)
    )
    if len(values) == 2 and 28.38 <= values[0] <= 28.92 and 76.80 <= values[1] <= 77.40:
        return values


if __name__ == "__main__":
    data = json.loads(FILE.read_text()) if FILE.exists() else {}
    with httpx.Client(
        timeout=10,
        follow_redirects=True,
        headers={
            "User-Agent": "AegisWinter/1.0 (Delhi shelter directory; location sync)"
        },
    ) as client:
        for record in load()["records"]:
            code = str(record["code"])
            if code in data and (data[code] or "--retry-missing" not in sys.argv):
                continue
            start = time.monotonic()
            try:
                r = client.get(SOURCE + "ns-detail.php?nsid=" + code)
                if r.status_code in (403, 429):
                    break
                data[code] = point(r.raise_for_status().text)
                temp = FILE.with_suffix(".tmp")
                temp.write_text(json.dumps(data))
                temp.replace(FILE)
            except (httpx.HTTPError, ValueError):
                print("Unavailable", code, flush=True)
            time.sleep(max(0.05, 0.85 - (time.monotonic() - start)))
