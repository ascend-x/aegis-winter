"""Delhi model feeds. Preserve sample times and disclose cached failures."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from threading import Lock
from time import monotonic
from zoneinfo import ZoneInfo

import httpx

DELHI = ZoneInfo("Asia/Kolkata")
CACHE = {}
lock = Lock()


def fetch(source):
    now = monotonic()
    past = CACHE.get(source)
    if past and now < past[0]:
        return past[1]
    params = dict(latitude=28.64, longitude=77.22, timezone="Asia/Kolkata")
    if source == "weather":
        url = "https://api.open-meteo.com/v1/forecast"
        params.update(
            current="temperature_2m,wind_speed_10m,relative_humidity_2m,weather_code,apparent_temperature",
            hourly="temperature_2m,visibility",
            forecast_hours=25,
        )
    else:
        url = "https://air-quality-api.open-meteo.com/v1/air-quality"
        params.update(current="pm2_5,us_aqi")
    try:
        data = httpx.get(url, params=params, timeout=6).raise_for_status().json()
        current = data["current"]
        age = (
            datetime.now(DELHI)
            - datetime.fromisoformat(current["time"]).replace(tzinfo=DELHI)
        ).total_seconds()
        if not -1200 < age < 7200 or any(x is None for x in current.values()):
            raise ValueError("Invalid sample")
        result = dict(
            **current, stale=False, fetched=datetime.now(timezone.utc).isoformat()
        )
        if source == "weather":
            h = data["hourly"]
            series = list(
                zip(h["time"], h["temperature_2m"], h["visibility"], strict=True)
            )
            if len(series) != 25 or any(t is None or v is None for _, t, v in series):
                raise ValueError("Missing hours")
            result.update(
                series=series,
                low=round(min(t for _, t, _ in series[1:])),
                day="Next 24 hours",
            )
        CACHE[source] = (now + 300, result)
    except (httpx.HTTPError, KeyError, ValueError, TypeError):
        result = {**past[1], "stale": True} if past and past[1] else None
        CACHE[source] = (now + 45, result)
    return result


def conditions():
    with lock, ThreadPoolExecutor(2) as pool:
        return dict(zip(["weather", "air"], pool.map(fetch, ["weather", "air"])))
