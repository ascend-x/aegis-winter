"""Ephemeral coordination for stateless workers. DynamoDB remains authoritative."""

import asyncio
import hashlib
import logging
import os
import secrets
from contextlib import contextmanager
from urllib.parse import quote

import redis
import redis.asyncio as aio
from fastapi import HTTPException
from redis.backoff import NoBackoff
from redis.retry import Retry

production = os.getenv("AEGIS_ENV") == "production"
url = os.getenv("AEGIS_VALKEY_URL", "" if production else "redis://127.0.0.1:6386/0")
if os.getenv("AEGIS_CACHE_HOST"):
    password = quote(os.environ["AEGIS_CACHE_PASSWORD"], safe="")
    url = "rediss://:" + password + "@" + os.environ["AEGIS_CACHE_HOST"] + ":6379/0"
if production and not url.startswith("rediss://"):
    raise RuntimeError("Set a private TLS AEGIS_VALKEY_URL")
prefix = "aegis:v3:" + os.getenv("AEGIS_TABLE", "AegisDelhiOperations") + ":"
cache = redis.Redis.from_url(
    url,
    socket_connect_timeout=2,
    socket_timeout=2,
    max_connections=80,
    retry=Retry(NoBackoff(), 0),
)
channel = prefix + "events"
snapshot = prefix + "directory"
generation = prefix + "generation"
log = logging.getLogger("aegis.cluster")


def rate_limit(scope, client, count, seconds=60):
    key = prefix + "limit:" + scope + ":" + hashlib.sha256(client.encode()).hexdigest()
    n = cache.eval(
        """local n=redis.call('INCR',KEYS[1])
    if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end
    return n""",
        1,
        key,
        seconds,
    )
    if n > count:
        raise HTTPException(
            429,
            "Rate limit reached. Please retry shortly.",
            headers={"Retry-After": str(seconds)},
        )


@contextmanager
def lease(name, seconds):
    lock = cache.lock(prefix + "lock:" + name, timeout=seconds, blocking=False)
    acquired = lock.acquire()
    try:
        yield acquired
    finally:
        if acquired:
            try:
                lock.release()
            except redis.RedisError:
                log.warning("Lease expired or unavailable: %s", name)


def notify(version):
    # Invalidate before publishing. Old in-flight readers can only fill an old key.
    try:
        with cache.pipeline(transaction=False) as p:
            p.set(generation, secrets.token_hex(12), ex=60)
            p.publish(channel, str(version))
            p.execute()
    except redis.RedisError:
        log.exception("Committed revision %s, refresh deferred to polling", version)


async def listen(broadcast):
    async with aio.Redis.from_url(
        url, socket_connect_timeout=2, health_check_interval=15
    ) as client:
        while True:
            try:
                async with client.pubsub() as sub:
                    await sub.subscribe(channel)
                    async for message in sub.listen():
                        if message["type"] == "message":
                            await broadcast(message["data"].decode())
            except (redis.RedisError, OSError):
                log.warning("Event stream disconnected, reconnecting")
                await asyncio.sleep(1)


slots = int(os.getenv("AEGIS_AI_SLOTS", "1"))
if not 1 <= slots <= 32:
    raise RuntimeError("AEGIS_AI_SLOTS must be between 1 and 32")


@contextmanager
def inference_slot():
    for index in range(slots):
        with lease("local-ai:" + str(index), 120) as acquired:
            if acquired:
                yield True
                return
    yield False
