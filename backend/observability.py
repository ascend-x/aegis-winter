"""Bounded-cardinality Prometheus metrics and correlation IDs."""

import os
import secrets
import time

from fastapi import HTTPException, Request, Response
from fastapi.responses import JSONResponse
from prometheus_client import (
    REGISTRY,
    CollectorRegistry,
    Counter,
    Histogram,
    generate_latest,
    multiprocess,
)
from prometheus_client.exposition import CONTENT_TYPE_LATEST
from redis import RedisError

latency = Histogram("aegis_request_seconds", "Request duration", ["route", "status"])
reads = Counter("aegis_snapshot_reads", "Operations read results", ["result"])


def install(app):
    @app.middleware("http")
    async def observe(request: Request, call_next):
        start = time.monotonic()
        rid = secrets.token_hex(12)
        status = "500"
        try:
            try:
                response = await call_next(request)
            except RedisError:
                response = JSONResponse(
                    {"detail": "Coordination service unavailable."},
                    status_code=503,
                    headers={"Retry-After": "3"},
                )
            status = str(response.status_code)
            response.headers["X-Request-ID"] = rid
            return response
        finally:
            route = getattr(request.scope.get("route"), "path", None) or "other"
            latency.labels(route, status).observe(time.monotonic() - start)

    @app.get("/metrics")
    def metrics(request: Request):
        token = os.getenv("AEGIS_METRICS_TOKEN")
        if not token or not secrets.compare_digest(
            request.headers.get("authorization", "").encode(),
            ("Bearer " + token).encode(),
        ):
            raise HTTPException(404)
        registry = REGISTRY
        if os.getenv("PROMETHEUS_MULTIPROC_DIR"):
            registry = CollectorRegistry()
            multiprocess.MultiProcessCollector(registry)
        return Response(generate_latest(registry), media_type=CONTENT_TYPE_LATEST)
