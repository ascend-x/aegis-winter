"""Run independent servers on two ports against a fresh, local-only test table."""

import asyncio
import json
import os
import secrets
import socket
import statistics
import subprocess
import sys
import time
from uuid import uuid4

import httpx
import websockets

if os.getenv("AEGIS_ENV", "local") != "local" or any(
    os.getenv(k) for k in ("DYNAMO_ENDPOINT", "AEGIS_VALKEY_URL", "AEGIS_OPERATORS")
):
    raise SystemExit("Local dependencies only")
key = secrets.token_urlsafe(40)
token = secrets.token_urlsafe(40)
os.environ.update(
    AEGIS_OPERATORS=json.dumps({"test": {"role": "Coordinator", "key": key}}),
    AEGIS_TABLE="AegisTest" + uuid4().hex,
    AEGIS_METRICS_TOKEN=token,
)

from backend import cluster, main


def launch():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    server = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "backend.main:app",
            "--port",
            str(port),
            "--log-level",
            "warning",
        ]
    )
    return server, f"http://127.0.0.1:{port}"


async def run():
    # Avoid hitting the upstream website in a load test.
    cluster.cache.set(cluster.prefix + "refresh-delay", 1, ex=180)
    one, a = launch()
    two, b = launch()
    try:
        async with httpx.AsyncClient(timeout=10, trust_env=False) as c:
            for url in (a, b):
                for _ in range(60):
                    try:
                        if (await c.get(url + "/ready")).status_code == 200:
                            break
                    except httpx.HTTPError:
                        pass
                    await asyncio.sleep(0.25)
                else:
                    raise RuntimeError("Replica failed readiness")
            assert (await c.get(b + "/metrics")).status_code == 404
            assert (
                await c.post(a + "/api/login", json={"key": key})
            ).status_code == 200
            before = (await c.get(b + "/api/state")).raise_for_status()
            headers = {"If-None-Match": before.headers["etag"]}
            assert (await c.get(a + "/api/state", headers=headers)).status_code == 304
            async with websockets.connect(
                b.replace("http:", "ws:") + "/api/events",
                origin=b,
                additional_headers={"Cookie": f"aegis={c.cookies['aegis']}"},
                proxy=None,
            ) as ws:
                payload = {
                    "action": "receive",
                    "version": before.json()["version"],
                    "amount": 23,
                    "receipt": "TEST-001",
                }
                r = await c.post(a + "/api/change", json=payload)
                r.raise_for_status()
                version = r.json()["version"]
                assert int(await asyncio.wait_for(ws.recv(), 4)) == version
                updated = (
                    await c.get(b + "/api/state", headers=headers)
                ).raise_for_status()
                assert updated.status_code == 200 and updated.json()["stock"] == 23
            results = await asyncio.gather(
                *(
                    c.post(
                        url + "/api/change",
                        json={**payload, "version": version, "receipt": "TEST-002"},
                    )
                    for url in (a, b)
                )
            )
            assert sorted(x.status_code for x in results) == [200, 409]
            snap = (await c.get(b + "/api/state")).raise_for_status()
            assert snap.json()["stock"] == 46
            etag = {"If-None-Match": snap.headers["etag"]}
            times = []

            async def reader(i):
                for _ in range(20):
                    t = time.perf_counter()
                    resp = await c.get((a, b)[i % 2] + "/api/state", headers=etag)
                    assert resp.status_code == 304 and not resp.content
                    times.append(time.perf_counter() - t)

            start = time.perf_counter()
            await asyncio.gather(*(reader(i) for i in range(20)))
            elapsed = time.perf_counter() - start
            print(
                f"{len(times)} conditional reads, concurrency 20, {len(times) / elapsed:.0f} req/s, p95 {statistics.quantiles(times, n=100)[94] * 1000:.0f} ms"
            )
            assert (
                "aegis_request_seconds_count"
                in (
                    await c.get(
                        a + "/metrics", headers={"Authorization": "Bearer " + token}
                    )
                ).text
            )
            one.terminate()
            one.wait(timeout=10)
            assert (await c.get(b + "/api/state")).json()["stock"] == 46
            cookie = c.cookies["aegis"]
            assert (await c.post(b + "/api/logout", json={})).status_code == 200
            assert (
                await c.get(b + "/api/state", headers={"Cookie": "aegis=" + cookie})
            ).status_code == 401
            print(
                "Shared sessions, events, invalidation, conflicting writes, metrics, failover and revocation passed."
            )
    finally:
        for process in (one, two):
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=12)
        main.table.delete()
        for k in cluster.cache.scan_iter(match=cluster.prefix + "*"):
            cluster.cache.delete(k)


if __name__ == "__main__":
    asyncio.run(run())
