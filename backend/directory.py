"""Public DUSIB occupancy and district records. Never persist contact details."""

import json
import os
import tempfile
from datetime import date, datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import httpx
from lxml import html

shared = None
SOURCE = "https://www.delhishelterboard.in/occupancy-report/"
DISTRICTS = "https://delhishelterboard.in/occupancy-report/index-ag2.php"
BUNDLED = Path(__file__).with_name("shelters.json")
LOCATION = (
    Path(
        os.getenv("AEGIS_DATA", str(Path.home() / ".local" / "share" / "aegis-winter"))
    )
    / "shelters.json"
)
IST = ZoneInfo("Asia/Kolkata")


def clean(node):
    return " ".join(node.text_content().split())


def parse(occupancy, districts):
    table = html.fromstring(occupancy, parser=html.HTMLParser(encoding="utf-8"))
    places = html.fromstring(districts, parser=html.HTMLParser(encoding="utf-8"))
    areas = {
        int(clean(r[1])): clean(r[2])
        for r in places.xpath("//tr[count(td)=12]")
        if clean(r[0]).isdigit() and clean(r[1]).isdigit()
    }
    header = next(
        r for r in table.xpath("//tr[count(td)=11]") if clean(r[1]) == "NS Code"
    )
    dates = [
        datetime.strptime(clean(node), "%d/%m/%Y").date().isoformat()
        for node in header[4:]
    ]
    if (
        len(set(dates)) != 7
        or dates != sorted(dates)
        or date.fromisoformat(dates[-1]) > datetime.now(IST).date()
    ):
        raise ValueError("Invalid report window")
    records = []
    for row in table.xpath("//tr[count(td)=18]"):
        if not clean(row[0]).isdigit():
            continue
        code = int(clean(row[1]))
        names = row[2].xpath(".//a[@onclick]")
        name = clean(names[0])
        cap = int(clean(row[3]))
        nights = []
        for cell in row[5::2]:
            value = clean(cell)
            if value not in ("NA", "N/A", "", "-") and not value.isdigit():
                raise ValueError("Unexpected occupancy")
            nights.append(int(value) if value.isdigit() else None)
        if (
            not name
            or len(name) > 300
            or not 0 <= cap <= 10000
            or any(x is not None and x > 10000 for x in nights)
        ):
            raise ValueError("Invalid record")
        records.append(
            dict(
                code=code,
                name=name,
                district=areas.get(code) or "Unlisted",
                capacity=cap,
                nights=nights,
            )
        )
    if len(records) < 100 or len(set(r["code"] for r in records)) != len(records):
        raise ValueError("Incomplete or duplicate shelter list")
    last = max(i for i in range(7) if any(r["nights"][i] is not None for r in records))
    return dict(
        records=records,
        dates=dates,
        last=last,
        fetched=datetime.now(timezone.utc).isoformat(),
        source=SOURCE,
    )


def refresh():
    with httpx.Client(timeout=15, follow_redirects=True) as client:
        data = parse(
            client.get(SOURCE).raise_for_status().content,
            client.get(DISTRICTS).raise_for_status().content,
        )
    if LOCATION.exists() or shared is not None:
        old = load()
        if data["dates"][data["last"]] < old["dates"][old["last"]] or len(
            data["records"]
        ) < 0.8 * len(old["records"]):
            raise ValueError("Regressed report")
    LOCATION.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=LOCATION.parent, delete=False) as f:
        json.dump(data, f, ensure_ascii=False)
    os.replace(f.name, LOCATION)
    return data


def load():
    return shared() if shared else local_snapshot()


def local_snapshot():
    return json.loads((LOCATION if LOCATION.exists() else BUNDLED).read_text())


def latest(record, dates):
    return next(
        (
            (n, day)
            for n, day in reversed(list(zip(record["nights"], dates)))
            if n is not None
        ),
        (None, None),
    )


if __name__ == "__main__":
    data = refresh()
    print(len(data["records"]), data["dates"], data["last"])
