import asyncio
import copy
import hashlib
import json
import logging
import os
import time
import zlib
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Literal

import boto3
import cedarpy
import httpx
import redis
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import (
    FastAPI,
    HTTPException,
    Request,
    Response,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool
from starlette.middleware.gzip import GZipMiddleware

from . import auth, cluster, directory, observability
from .advisors import MODEL, Ask, analyze
from .conditions import conditions
from .planner import city_batch, plan


def restore_directory():
    """Restore the last accepted public snapshot on a fresh cache or replacement host."""
    raw = cluster.cache.get(cluster.snapshot)
    if raw is None:
        saved = table.get_item(Key={"pk": "Delhi#directory"}, ConsistentRead=True).get(
            "Item"
        )
        raw = bytes(saved["body"]) if saved else pack(directory.local_snapshot())
        cluster.cache.set(cluster.snapshot, raw, nx=True)
        raw = cluster.cache.get(cluster.snapshot) or raw
    return json.loads(zlib.decompress(raw))


def bootstrap():
    # A rolling restart can bring several application replicas up simultaneously.
    with cluster.cache.lock(
        cluster.prefix + "lock:bootstrap", timeout=90, blocking_timeout=75
    ):
        if not auth.production:
            create_local_table()
        restore_directory()
        directory.shared = restore_directory
        init(ensure_table=False)


def refresh_once():
    cache = cluster.cache
    due = cluster.prefix + "refresh-delay"
    if cache.exists(due):
        return
    with cluster.lease("directory", 150) as acquired:
        if not acquired or cache.exists(due):
            return
        try:
            data = directory.refresh()
            raw = pack(data)
            table.put_item(
                Item={
                    "pk": "Delhi#directory",
                    "body": raw,
                    "reported": data["dates"][data["last"]],
                },
                ConditionExpression="attribute_not_exists(pk) OR reported <= :night",
                ExpressionAttributeValues={":night": data["dates"][data["last"]]},
            )
            cache.set(cluster.snapshot, raw)
            reconcile(data)
            cache.delete(cluster.prefix + "refresh-error")
            cache.set(due, 1, ex=1800)
        except Exception:
            cache.set(cluster.prefix + "refresh-error", 1)
            cache.set(due, 1, ex=120)
            raise


async def synchronize():
    while True:
        try:
            await run_in_threadpool(refresh_once)
        except Exception:
            logging.exception("DUSIB refresh deferred")
        await asyncio.sleep(30)


@asynccontextmanager
async def lifespan(app):
    await run_in_threadpool(bootstrap)
    tasks = [
        asyncio.create_task(synchronize()),
        asyncio.create_task(cluster.listen(broadcast)),
    ]
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        directory.shared = None


app = FastAPI(
    title="Aegis Winter",
    lifespan=lifespan,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)
auth.install(app)
app.add_middleware(GZipMiddleware, minimum_size=1200, compresslevel=4)
observability.install(app)


@app.get("/api/shelters")
def shelters():
    return dict(
        **directory.load(),
        refreshFailed=bool(cluster.cache.exists(cluster.prefix + "refresh-error")),
    )


listeners = set()


async def broadcast(version):
    for queue in tuple(listeners):
        if queue.full():
            queue.get_nowait()
        queue.put_nowait(version)


@app.websocket("/api/events")
async def events(socket: WebSocket):
    if socket.headers.get("origin") != (
        "https://" if auth.production else "http://"
    ) + socket.headers.get("host", "") or not await run_in_threadpool(
        auth.identity, socket
    ):
        await socket.close(code=1008)
        return
    await socket.accept()
    queue = asyncio.Queue(maxsize=1)
    listeners.add(queue)
    incoming = asyncio.create_task(socket.receive_text())
    pending = asyncio.create_task(queue.get())
    try:
        while True:
            done, _ = await asyncio.wait(
                [incoming, pending], timeout=30, return_when=asyncio.FIRST_COMPLETED
            )
            if incoming in done:
                incoming.result()
                await socket.close(code=1008)
                return
            if not await run_in_threadpool(auth.identity, socket):
                await socket.close(code=1008)
                return
            if pending in done:
                await asyncio.wait_for(socket.send_text(pending.result()), 2)
                pending = asyncio.create_task(queue.get())
    except (WebSocketDisconnect, TimeoutError, redis.RedisError, OSError):
        pass
    finally:
        listeners.discard(queue)
        incoming.cancel()
        pending.cancel()
        await asyncio.gather(incoming, pending, return_exceptions=True)


policy = Path(__file__).with_name("access.cedar").read_text()
endpoint = os.getenv("DYNAMO_ENDPOINT", "http://127.0.0.1:8100")
if auth.production and not os.getenv("AEGIS_TABLE"):
    raise RuntimeError("Set AEGIS_TABLE")
db_config = Config(
    connect_timeout=2,
    read_timeout=5,
    max_pool_connections=48,
    retries={"mode": "standard", "total_max_attempts": 3},
)
db = (
    boto3.resource(
        "dynamodb", config=db_config, region_name=os.getenv("AWS_REGION", "ap-south-1")
    )
    if auth.production
    else boto3.resource(
        "dynamodb",
        region_name="ap-south-1",
        endpoint_url=endpoint,
        config=db_config,
        aws_access_key_id="local",
        aws_secret_access_key="local",
    )
)
table = db.Table(os.getenv("AEGIS_TABLE", "AegisDelhiOperations"))


class Vehicle(BaseModel):
    name: str = Field(
        min_length=1, max_length=48, pattern=r"^[a-zA-Z0-9][a-zA-Z0-9 ._/-]*$"
    )
    capacity: int = Field(ge=1, le=10000)
    available: bool


class Scenario(BaseModel):
    temp: int = Field(6, ge=-10, le=45)
    down: int = Field(-1, ge=-1, le=99)
    hold: int = Field(0, ge=0, le=1000000)
    extra: int = Field(0, ge=0, le=2000)
    site: int = Field(0, ge=0, le=9999)


class Census(BaseModel):
    code: int = Field(gt=0)
    people: int = Field(ge=0, le=10000)
    vulnerable: int = Field(ge=0, le=10000)


class Pin(BaseModel):
    code: int = Field(gt=0)
    lat: float = Field(ge=28.38, le=28.92)
    lng: float = Field(ge=76.8, le=77.4)


class Change(BaseModel):
    census: list[Census] = Field(default_factory=list, max_length=1000)
    pins: list[Pin] = Field(default_factory=list, max_length=1000)
    action: Literal[
        "approve",
        "claim",
        "unclaim",
        "request",
        "deliver",
        "receive",
        "cancel",
        "report",
        "depot",
        "fleet",
        "count",
        "remove",
        "pin",
        "importPins",
        "importCensus",
    ]
    version: int
    scenario: Scenario = Scenario()
    signature: str = ""
    amount: int = Field(0, ge=0, le=1000000)
    vehicle: int = Field(0, ge=0, le=99)
    shelter: int = Field(0, ge=0, le=9999)
    stop: int | None = Field(None, ge=0, le=9999)
    people: int = Field(0, ge=0, le=10000)
    vulnerable: int = Field(0, ge=0, le=10000)
    receipt: str = Field("", max_length=80)
    name: str = Field("", max_length=80)
    lat: float | None = Field(None, ge=28.38, le=28.92)
    lng: float | None = Field(None, ge=76.8, le=77.4)
    vehicles: list[Vehicle] | None = Field(None, max_length=100)


def initial():
    batch = city_batch()
    return dict(
        schema=2,
        stock=0,
        batch=batch,
        reports={},
        requests={},
        pins={},
        depot=None,
        depotName="",
        vehicles=[],
        confirmed=False,
        delivered=[0] * len(batch),
        active=None,
        scenario=Scenario().model_dump(),
        log=[],
        version=0,
    )


def pack(data):
    return zlib.compress(
        json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode(), 6
    )


def item(s):
    return dict(pk="Delhi", revision=s["version"], body=pack(s))


def create_local_table():
    try:
        db.create_table(
            TableName=table.name,
            KeySchema=[dict(AttributeName="pk", KeyType="HASH")],
            AttributeDefinitions=[dict(AttributeName="pk", AttributeType="S")],
            BillingMode="PAY_PER_REQUEST",
        )
    except db.meta.client.exceptions.ResourceInUseException:
        pass
    table.wait_until_exists(WaiterConfig={"Delay": 1})


def init(ensure_table=True):
    if ensure_table and not auth.production:
        create_local_table()
    try:
        table.put_item(
            Item=item(initial()), ConditionExpression="attribute_not_exists(pk)"
        )
    except db.meta.client.exceptions.ConditionalCheckFailedException:
        old = read()
        if old.get("schema") != 2:
            if old["active"]:
                raise RuntimeError(
                    "Close the previous campaign's dispatch before migration"
                )
            new = initial()
            remap(old, new)
            new.update(stock=old["stock"], log=old["log"], version=old["version"] + 1)
            persist(new, old["version"], {"migration": "citywide", "previous": old})
        else:
            reconcile(directory.load())


def read():
    body = table.get_item(Key=dict(pk="Delhi"), ConsistentRead=True)["Item"]["body"]
    return json.loads(body if isinstance(body, str) else zlib.decompress(bytes(body)))


def remap(old, new):
    indices = {r["code"]: i for i, r in enumerate(new["batch"])}
    for i, r in enumerate(old["batch"]):
        idx = indices.get(r["code"])
        if idx is None:
            if old["delivered"][i] or str(i) in old["reports"]:
                raise ValueError(
                    "Reconcile retired NS codes before removing recorded history"
                )
            continue
        new["delivered"][idx] = old["delivered"][i]
        if str(i) in old["reports"]:
            new["reports"][str(idx)] = old["reports"][str(i)]


def allowed(role, action):
    return cedarpy.is_authorized(
        dict(
            principal=f'Role::"{role}"',
            action=f'Action::"{action}"',
            resource='Depot::"Delhi"',
        ),
        policy,
        [],
    ).allowed


@lru_cache(maxsize=8)
def compute(snapshot, params, day):
    return plan(json.loads(snapshot), json.loads(params))


def propose(s, sc):
    if sc["site"] >= len(s["batch"]) or sc["down"] >= len(s["vehicles"]):
        raise HTTPException(422, "Select an existing shelter or vehicle.")
    key = {k: v for k, v in s.items() if k not in ("log", "active")}
    result = compute(
        json.dumps(key, sort_keys=True),
        json.dumps(sc, sort_keys=True),
        datetime.now(directory.IST).date().isoformat(),
    )
    if (result["issue"] or "").startswith("Road routing unavailable"):
        compute.cache_clear()
    return result


@app.get("/live")
def live():
    return {"status": "alive"}


@app.get("/ready")
def ready():
    from .planner import ROUTER

    try:
        cluster.cache.ping()
        read()
        result = httpx.get(ROUTER + "/nearest/v1/driving/77.22,28.62", timeout=2)
        if result.raise_for_status().json()["code"] != "Ok":
            raise ValueError()
    except (
        httpx.HTTPError,
        ValueError,
        KeyError,
        redis.RedisError,
        BotoCoreError,
        ClientError,
    ):
        raise HTTPException(503, "A dependency is not ready.")
    return {"status": "ready"}


@app.get("/health")
def health():
    read()
    return dict(status="ok")


@app.get("/api/permissions")
def permissions(request: Request):
    role = request.state.operator["role"]
    return {
        action: allowed(role, action)
        for action in (
            "claim",
            "deliver",
            "receive",
            "approve",
            "request",
            "fleet",
            "cancel",
        )
    }


@app.get("/api/state")
def dashboard(request: Request):
    # Only GETs may use a cached view. Writes always read DynamoDB consistently.
    token = cluster.cache.get(cluster.generation) or b"initial"
    key = (
        cluster.prefix
        + "view:"
        + token.decode()
        + ":"
        + datetime.now(directory.IST).date().isoformat()
    )
    raw = cluster.cache.get(key)
    if raw is None:
        with cluster.lease(key, 30) as first:
            if not first:
                for _ in range(30):
                    time.sleep(0.05)
                    raw = cluster.cache.get(key)
                    if raw is not None:
                        break
                if raw is None:
                    raise HTTPException(
                        503,
                        "Updating routes. Retry shortly.",
                        headers={"Retry-After": "2"},
                    )
            else:
                raw = cluster.cache.get(key)
                if raw is None:
                    raw = json.dumps(
                        state(), ensure_ascii=False, separators=(",", ":")
                    ).encode()
                    cluster.cache.set(key, raw, ex=4)
                    observability.reads.labels("computed").inc()
    etag = 'W/"' + hashlib.sha256(raw).hexdigest() + '"'
    headers = {"ETag": etag}
    if request.headers.get("if-none-match") == etag:
        observability.reads.labels("unchanged").inc()
        return Response(status_code=304, headers=headers)
    observability.reads.labels("sent").inc()
    return Response(raw, media_type="application/json", headers=headers)


def state():
    s = read()
    return dict(
        **{k: v for k, v in s.items() if k not in ("batch", "active", "pins")},
        active=bool(s["active"]),
        plan=s["active"] or propose(s, s["scenario"]),
        ai=bool(os.getenv("BEDROCK_MODEL")),
        local=MODEL.is_file(),
    )


@app.post("/api/simulate")
def simulate(sc: Scenario, request: Request):
    cluster.rate_limit("simulate", request.state.operator["name"], 30)
    s = read()
    if s["active"]:
        raise HTTPException(409, "Complete or cancel the dispatch first.")
    return dict(**propose(s, sc.model_dump()), version=s["version"])


def change(s, c, role, operator=None):
    if not allowed(role, c.action):
        raise HTTPException(403, "Cedar requires a coordinator for this action.")
    if c.version != s["version"]:
        raise HTTPException(409, "Inventory changed. Review the updated plan.")
    active = s["active"]
    before = s["stock"]
    if (
        c.action in {"depot", "fleet", "report", "pin", "importPins", "importCensus"}
        and active
    ):
        raise HTTPException(
            409, "Finish or release pending deliveries before changing the plan."
        )
    if c.shelter >= len(s["batch"]):
        raise HTTPException(422, "Unknown shelter")
    if (
        c.action in {"receive", "count", "remove", "deliver"}
        and len(c.receipt.strip()) < 3
    ):
        raise HTTPException(
            422, "A unique receipt or adjustment reference is required."
        )
    if c.action == "approve":
        if active:
            raise HTTPException(409, "Already reserved.")
        if not s["confirmed"]:
            raise HTTPException(409, "Save the depot and fleet first.")
        if s["batch"] != city_batch():
            raise HTTPException(409, "Refresh the occupancy report before approving.")
        sc = c.scenario.model_dump()
        proposal = propose(s, sc)
        if not proposal["total"]:
            raise HTTPException(409, proposal["issue"] or "No eligible loads.")
        if c.signature != proposal["signature"]:
            raise HTTPException(409, "Plan changed. Run it again and review the stops.")
        s.update(
            active=copy.deepcopy(proposal),
            stock=before - proposal["total"],
            scenario=sc,
        )
        msg = "Dispatch approved"
    elif c.action == "request":
        if (
            not c.receipt.strip()
            or c.amount > 10000
            or "amount" not in c.model_fields_set
        ):
            raise HTTPException(
                422, "Provide a reference and remaining quantity (0–10000)."
            )
        i = c.shelter
        code = s["batch"][i]["code"]
        req = dict(
            target=c.amount + s["delivered"][i],
            reference=c.receipt.strip(),
            time=datetime.now(timezone.utc).isoformat(),
            operator=operator,
        )
        s.setdefault("requests", {})[str(code)] = req
        msg = f"NS {code} requested {c.amount} more blankets · {req['reference']}"
        if active:
            site = active["sites"][i]
            pending = sum(
                r["loads"][i] for r in active["routes"] if i not in r["completed"]
            )
            held = c.amount < pending
            active["need"] += req["target"] - site["demand"]
            site.update(
                request=req,
                demand=req["target"],
                need=c.amount + site["allocated"] - pending,
                held=held,
            )
            if held:
                msg += " · Stop on hold"
    elif c.action in ("claim", "unclaim"):
        if not active or c.vehicle >= len(active["routes"]) or not operator:
            raise HTTPException(409, "Choose an active route.")
        r = active["routes"][c.vehicle]
        if not r["total"] or r["done"]:
            raise HTTPException(409, "This route has no outstanding load.")
        if c.action == "claim":
            if r.get("owner"):
                raise HTTPException(409, "Pickup already claimed.")
            r.update(owner=operator, claimedAt=datetime.now(timezone.utc).isoformat())
            msg = f"{r['name']} pickup claimed by {operator}"
        else:
            if not r.get("owner") or (role != "Coordinator" and r["owner"] != operator):
                raise HTTPException(
                    403, "Only the claimant or a coordinator can release a pickup."
                )
            msg = f"{r['name']} pickup released by {operator} · previously {r['owner']}"
            r.update(owner=None, claimedAt=None)
    elif c.action == "deliver":
        if not active or c.vehicle >= len(active["routes"]):
            raise HTTPException(409, "No active vehicle.")
        r = active["routes"][c.vehicle]
        if not operator or r.get("owner") != operator:
            raise HTTPException(
                403, "Only the current pickup claimant can record this handover."
            )
        pending = [i for i in r["order"] if i not in r["completed"]]
        if not pending or (c.stop is not None and c.stop not in pending):
            raise HTTPException(409, "No pending load.")
        stops = pending if c.stop is None else [c.stop]
        if any(active["sites"][i].get("held") for i in stops):
            raise HTTPException(
                409,
                "Demand changed. Skip held stops and reconcile the remaining goods at the depot.",
            )
        for i in stops:
            s["delivered"][i] += r["loads"][i]
            r["completed"].append(i)
        r["done"] = len(r["completed"]) == len(r["order"])
        ns = f" · NS {s['batch'][c.stop]['code']}" if c.stop is not None else ""
        msg = f"{r['name']} delivered {sum(r['loads'][i] for i in stops)}{ns} · {c.receipt.strip()}"
        if all(v["done"] or not v["total"] for v in active["routes"]):
            s["active"] = None
    elif c.action == "cancel":
        if not active:
            raise HTTPException(409, "No active dispatch.")
        s["stock"] += sum(
            r["loads"][i]
            for r in active["routes"]
            for i in r["order"]
            if i not in r["completed"]
        )
        s["active"] = None
        msg = "Pending loads released"
    elif c.action == "report":
        if c.vulnerable > c.people:
            raise HTTPException(422, "Vulnerable residents cannot exceed total.")
        s["reports"][str(c.shelter)] = dict(
            people=c.people,
            vulnerable=c.vulnerable,
            time=datetime.now(timezone.utc).isoformat(),
        )
        if s["scenario"]["site"] == c.shelter:
            s["scenario"]["extra"] = 0
        msg = f"NS {s['batch'][c.shelter]['code']} census · {c.people} residents · {c.vulnerable} vulnerable"
    elif c.action == "importCensus":
        index = {r["code"]: i for i, r in enumerate(s["batch"])}
        if (
            not c.census
            or any(
                row.code not in index or row.vulnerable > row.people for row in c.census
            )
            or len({r.code for r in c.census}) != len(c.census)
        ):
            raise HTTPException(422, "Check shelter codes and resident totals.")
        at = datetime.now(timezone.utc).isoformat()
        for row in c.census:
            i = index[row.code]
            s["reports"][str(i)] = dict(
                people=row.people, vulnerable=row.vulnerable, time=at
            )
            if s["scenario"]["site"] == i:
                s["scenario"]["extra"] = 0
        msg = f"Updated census for {len(c.census)} shelters"
    elif c.action == "importPins":
        codes = {site["code"] for site in s["batch"]}
        if (
            not c.pins
            or any(pin.code not in codes for pin in c.pins)
            or len({pin.code for pin in c.pins}) != len(c.pins)
        ):
            raise HTTPException(422, "Provide a distinct, valid NS code for each pin.")
        for pin in c.pins:
            s["pins"][str(pin.code)] = [pin.lat, pin.lng]
        msg = f"Imported {len(c.pins)} shelter locations"
    elif c.action in {"depot", "pin"}:
        if c.lat is None or c.lng is None:
            raise HTTPException(422, "Enter both coordinates.")
        if c.action == "pin":
            code = s["batch"][c.shelter]["code"]
            s["pins"][str(code)] = [c.lat, c.lng]
            msg = f"NS {code} location updated"
        else:
            if not c.name.strip():
                raise HTTPException(422, "Provide a depot name.")
            s.update(depot=[c.lat, c.lng], depotName=c.name.strip(), confirmed=True)
            msg = "Depot updated · " + s["depotName"]
    elif c.action == "fleet":
        if c.vehicles is None or len(
            set(v.name.strip().lower() for v in c.vehicles)
        ) != len(c.vehicles):
            raise HTTPException(422, "Use unique vehicle names.")
        s["vehicles"] = [v.model_dump() for v in c.vehicles]
        s["scenario"]["down"] = -1
        msg = f"Fleet updated · {len(c.vehicles)} vehicles"
    else:
        if c.action != "count" and not c.amount:
            raise HTTPException(422, "Enter a positive quantity.")
        stock = (
            c.amount
            if c.action == "count"
            else before + (c.amount if c.action == "receive" else -c.amount)
        )
        if stock < 0:
            raise HTTPException(409, "Cannot withdraw more than the unreserved stock.")
        s["stock"] = stock
        msg = (
            {
                "receive": "Donation received",
                "remove": "Stock withdrawn",
                "count": "Available stock counted",
            }[c.action]
            + " · "
            + c.receipt.strip()
        )
    s["version"] += 1
    s["log"].insert(
        0,
        dict(
            time=datetime.now(timezone.utc).isoformat(),
            role=role,
            msg=msg,
            delta=s["stock"] - before,
            stock=s["stock"],
        ),
    )
    s["log"] = s["log"][:150]
    return s


def persist(s, version, event=None):
    snapshot = item(s)
    event = event or {
        "source": "DUSIB",
        "batch": s["batch"],
        "at": datetime.now(timezone.utc).isoformat(),
    }
    audit = dict(
        pk=f"Delhi#event#{s['version']:012d}", revision=s["version"], body=pack(event)
    )
    if max(len(snapshot["body"]), len(audit["body"])) > 395000:
        raise HTTPException(
            409,
            "Dispatch too large for one transaction. Reduce the active fleet or stock and replan.",
        )

    def append(record):
        return {
            "Put": dict(
                TableName=table.name,
                Item=record,
                ConditionExpression="attribute_not_exists(pk)",
            )
        }

    actions = [
        {
            "Put": dict(
                TableName=table.name,
                Item=snapshot,
                ConditionExpression="revision = :v",
                ExpressionAttributeValues={":v": version},
            )
        },
        append(audit),
    ]
    if "reference" in event:
        token = hashlib.sha256(event["reference"].casefold().encode()).hexdigest()
        actions.append(append(dict(pk="Delhi#receipt#" + token, revision=s["version"])))
    try:
        table.meta.client.transact_write_items(TransactItems=actions)
        cluster.notify(s["version"])
    except db.meta.client.exceptions.TransactionCanceledException as e:
        reasons = e.response.get("CancellationReasons", [])
        if len(reasons) > 2 and reasons[2].get("Code") == "ConditionalCheckFailed":
            raise HTTPException(409, "This reference was already recorded.")
        if not any(
            r.get("Code") in {"ConditionalCheckFailed", "TransactionConflict"}
            for r in reasons
        ):
            raise
        raise HTTPException(409, "Another operator updated inventory. Review again.")


def reconcile(data):
    current = city_batch(data)
    s = read()
    if s["active"] or current == s["batch"]:
        return
    new = dict(s, batch=current, reports={}, delivered=[0] * len(current))
    remap(s, new)
    code = s["batch"][s["scenario"]["site"]]["code"]
    idx = next((i for i, r in enumerate(current) if r["code"] == code), None)
    if idx is None:
        new["scenario"]["extra"] = 0
    new["scenario"]["site"] = idx or 0
    for key, r in list(new["reports"].items()):
        date = current[int(key)]["date"]
        if (
            date
            and date
            > datetime.fromisoformat(r["time"])
            .astimezone(directory.IST)
            .date()
            .isoformat()
        ):
            del new["reports"][key]
    new["version"] += 1
    persist(new, s["version"])


@app.post("/api/change")
async def update(c: Change, request: Request):
    op = request.state.operator
    return await run_in_threadpool(commit, c, op["role"], op["name"])


def commit(c, role, operator):
    s = change(read(), c, role, operator)
    s["log"][0]["operator"] = operator
    event = dict(**s["log"][0], action=c.action, delivered=s["delivered"])
    if c.action == "approve":
        event["plan"] = s["active"]
    if c.action == "report":
        event["report"] = s["reports"][str(c.shelter)]
    if c.action in {"receive", "remove", "count", "deliver"}:
        event["reference"] = c.receipt.strip()
    if c.action in {
        "depot",
        "pin",
        "fleet",
        "deliver",
        "report",
        "importPins",
        "importCensus",
        "claim",
        "unclaim",
        "request",
    }:
        event["details"] = c.model_dump(exclude_defaults=True)
    persist(s, c.version, event)
    if c.action in ("cancel", "deliver") and not s["active"]:
        try:
            reconcile(directory.load())
        except Exception:
            logging.exception("Refresh deferred")
    return state()


@app.get("/api/conditions")
def feeds():
    return conditions()


@app.get("/api/weather")
def weather():
    w = conditions()["weather"]
    if not w or w["stale"]:
        raise HTTPException(503, "Fresh weather unavailable.")
    return dict(low=w["low"], day=w["day"])


@app.post("/api/ask")
def ask(body: Ask, request: Request):
    cluster.rate_limit("ask", request.state.operator["name"], 12)
    with cluster.inference_slot() as acquired:
        if not acquired:
            raise HTTPException(429, "The local model is busy. Retry shortly.")
        return analyze(body, read(), propose)


def briefing_data(plan):
    # Exclude request references, depot coordinates, operators and receipt data.
    return [
        {k: site[k] for k in ("code", "need", "allocated", "vulnerable", "blocked")}
        for site in sorted(
            plan["sites"], key=lambda x: x["need"] - x["allocated"], reverse=True
        )[:15]
    ]


@app.post("/api/brief")
def brief(request: Request):
    cluster.rate_limit("brief", request.state.operator["name"], 4)
    model = os.getenv("BEDROCK_MODEL")
    if not model:
        raise HTTPException(503, "Bedrock is disabled.")
    from strands import Agent
    from strands.models import BedrockModel

    p = state()["plan"]
    from strands.multiagent import GraphBuilder

    graph = GraphBuilder()

    def advisor(prompt):
        return Agent(
            model=BedrockModel(model_id=model),
            callback_handler=None,
            system_prompt=prompt,
        )

    graph.add_node(
        advisor(
            "Audit this Delhi allocation. List unmet amounts per shelter and vulnerable counts. Use supplied data only."
        ),
        "auditor",
    )
    graph.add_node(
        advisor(
            "Summarize the audit for a coordinator. In 80 words describe the largest blanket gaps and suggested next actions. Never claim deliveries."
        ),
        "briefing",
    )
    graph.set_entry_point("auditor")
    graph.add_edge("auditor", "briefing")
    try:
        result = graph.build()(json.dumps(briefing_data(p)))
        return dict(text=str(result.results["briefing"].result))
    except Exception:
        raise HTTPException(
            503, "Unable to generate a briefing. Check Bedrock model access and region."
        )


app.mount("/", StaticFiles(directory="out", html=True, check_dir=False))
