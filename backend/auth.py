"""Shared eight-hour sessions, scoped to the campaign and operator configuration."""

import hashlib
import json
import os
import secrets
from pathlib import Path

from fastapi import HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import cluster

if os.getenv("AEGIS_ENV", "local") not in ("local", "production"):
    raise RuntimeError("Unknown AEGIS_ENV")
production = os.getenv("AEGIS_ENV", "local") == "production"
host = os.getenv("AEGIS_HOST", "")
keyfile = Path.home() / ".config" / "aegis-winter" / "coordinator.key"
cookie = "__Host-aegis" if production else "aegis"
operators = {}


def keys():
    if os.getenv("AEGIS_OPERATORS"):
        operators = json.loads(os.environ["AEGIS_OPERATORS"])
    elif production:
        raise RuntimeError("Set AEGIS_OPERATORS for production")
    else:
        keyfile.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        for keyfile_local in [keyfile, keyfile.with_name("volunteer.key")]:
            if not keyfile_local.exists():
                with os.fdopen(
                    os.open(keyfile_local, os.O_WRONLY | os.O_EXCL | os.O_CREAT, 0o600),
                    "w",
                ) as f:
                    f.write(secrets.token_urlsafe(36) + "\n")
        operators = {
            "volunteer": {
                "role": "Volunteer",
                "key": keyfile.with_name("volunteer.key").read_text().strip(),
            },
            "local": {"role": "Coordinator", "key": keyfile.read_text().strip()},
        }
    if any(not name.strip() or len(name) > 64 for name in operators):
        raise RuntimeError("Invalid operator name")
    if not operators or any(
        o["role"] not in ("Coordinator", "Volunteer")
        or len(o["key"]) < 32
        or not o["key"].isascii()
        for o in operators.values()
    ):
        raise RuntimeError("Invalid operator configuration")
    if len(set(o["key"] for o in operators.values())) != len(operators):
        raise RuntimeError("Operator keys must be unique")
    return operators


def session_key(token):
    return cluster.prefix + "session:" + hashlib.sha256(token.encode()).hexdigest()


def identity(connection):
    token = connection.cookies.get(cookie)
    if not token or len(token) > 128:
        return None
    raw = cluster.cache.get(session_key(token))
    if not raw:
        return None
    op = json.loads(raw)
    user = operators.get(op["name"])
    if not user or not secrets.compare_digest(op["config"], fingerprint(user)):
        return None
    return {"name": op["name"], "role": user["role"]}


def fingerprint(user):
    return hashlib.sha256(json.dumps(user, sort_keys=True).encode()).hexdigest()


class Login(BaseModel):
    key: str = Field(min_length=1, max_length=256)


def install(app):
    if production and not host:
        raise RuntimeError("Set AEGIS_HOST")
    global operators
    operators = keys()
    app.add_middleware(
        TrustedHostMiddleware,
        allowed_hosts=[host]
        if production
        else ["127.0.0.1", "localhost", "testserver", "[::1]"],
    )

    @app.middleware("http")
    async def protect(request: Request, call_next):
        path = request.url.path
        if production and request.url.scheme != "https":
            return JSONResponse({"detail": "HTTPS required"}, 400)
        if request.method == "POST":
            origin = request.headers.get("origin")
            if origin and origin != str(request.base_url).rstrip("/"):
                return JSONResponse({"detail": "Origin rejected"}, 403)
            if (
                request.headers.get("content-type", "").split(";")[0]
                != "application/json"
            ):
                return JSONResponse({"detail": "JSON required"}, 415)
        request.state.operator = None
        if path.startswith("/api/") and path not in {
            "/api/login",
            "/api/shelters",
            "/api/conditions",
        }:
            request.state.operator = await run_in_threadpool(identity, request)
        if (
            path.startswith("/api/")
            and path
            not in {"/api/shelters", "/api/login", "/api/session", "/api/conditions"}
            and not request.state.operator
        ):
            return JSONResponse({"detail": "Sign in to access operations."}, 401)
        response = await call_next(request)
        if path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://tile.openstreetmap.org; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"
        )
        if production:
            response.headers["Strict-Transport-Security"] = "max-age=31536000"
        return response

    @app.get("/api/session")
    def session(request: Request):
        op = request.state.operator
        return dict(role=op["role"], name=op["name"]) if op else {}

    @app.post("/api/login")
    def login(body: Login, response: Response, request: Request):
        cluster.rate_limit(
            "login", request.client.host if request.client else "unknown", 20
        )
        for name, user in operators.items():
            if secrets.compare_digest(user["key"].encode(), body.key.strip().encode()):
                sid = secrets.token_urlsafe(36)
                cluster.cache.set(
                    session_key(sid),
                    json.dumps(dict(name=name, config=fingerprint(user))),
                    ex=28800,
                )
                response.set_cookie(
                    cookie,
                    sid,
                    max_age=28800,
                    httponly=True,
                    samesite="strict",
                    secure=production,
                )
                return dict(role=user["role"], name=name)
        raise HTTPException(401, "Invalid access key.")

    @app.post("/api/logout")
    def logout(request: Request, response: Response):
        cluster.cache.delete(session_key(request.cookies[cookie]))
        response.delete_cookie(
            cookie, secure=production, httponly=True, samesite="strict"
        )
        return {}
