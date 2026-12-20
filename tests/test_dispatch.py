from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from fastapi import HTTPException

from backend import main as service


@pytest.fixture(autouse=True)
def isolated_census(monkeypatch):
    from datetime import datetime

    baseline = service.city_batch()[:5]
    for index, count in enumerate([70, 60, 55, 45, 30]):
        baseline[index].update(
            people=count, date=datetime.now(service.directory.IST).date().isoformat()
        )
    monkeypatch.setattr(service, "city_batch", lambda data=None: baseline)

    actual = service.initial
    monkeypatch.setattr(
        service,
        "initial",
        lambda: dict(
            actual(),
            stock=200,
            confirmed=True,
            depot=[28.644, 77.218],
            vehicles=[
                dict(name=f"Van {i}", capacity=v, available=True)
                for i, v in enumerate([80, 70, 60])
            ],
        ),
    )


@pytest.mark.parametrize(
    "sc,expected",
    [
        ({}, 200),
        ({"temp": -2, "down": 0}, 130),
        ({"hold": 195}, 5),
        ({"temp": -10, "extra": 200, "site": 3}, 200),
        ({"hold": 200}, 0),
    ],
)
def test_planning(sc, expected):
    p = service.plan(service.initial(), service.Scenario(**sc).model_dump())
    assert p["total"] == expected == sum(s["allocated"] for s in p["sites"])
    if not sc:
        assert p["need"] == 260
    for i, s in enumerate(p["sites"]):
        assert int(expected >= 5) <= s["allocated"] <= s["need"]
        assert s["allocated"] == sum(r["loads"][i] for r in p["routes"])
    for r in p["routes"]:
        assert sum(r["loads"]) == r["total"] <= r["capacity"]
        assert sorted(r["order"]) == [i for i, x in enumerate(r["loads"]) if x]


def test_permissions():
    for action in ["reset", "cancel", "approve"]:
        assert not service.allowed("Volunteer", action)
        assert service.allowed("Coordinator", action)
    assert service.allowed("Volunteer", "deliver")
    assert service.allowed("Volunteer", "receive")


def test_concurrent_reservation_and_handover(monkeypatch):
    assert not service.auth.production
    table = service.db.Table("AegisTest" + uuid4().hex)
    monkeypatch.setattr(service, "table", table)
    service.init()

    def submit(action, version, role="Coordinator", **kw):
        return service.commit(
            service.Change(action=action, version=version, **kw), role, "sam"
        )

    def approve(_):
        try:
            submit(
                "approve",
                0,
                signature=service.propose(
                    service.initial(), service.Scenario().model_dump()
                )["signature"],
            )
            return 200
        except HTTPException as e:
            return e.status_code

    try:
        with ThreadPoolExecutor(2) as pool:
            assert sorted(pool.map(approve, range(2))) == [200, 409]
        assert service.read()["stock"] == 0
        submit("claim", 1, "Volunteer")
        s = submit("deliver", 2, "Volunteer", receipt="DEL-01")
        assert sum(s["delivered"]) == s["plan"]["routes"][0]["total"]
        with pytest.raises(HTTPException) as err:
            submit("deliver", 3, "Volunteer", receipt="DEL-01")
        assert err.value.status_code == 409
        s = submit("cancel", 3)
        assert s["stock"] + sum(s["delivered"]) == 200
        assert (
            submit("receive", 4, "Volunteer", amount=10, receipt="test-receipt")[
                "stock"
            ]
            == s["stock"] + 10
        )
    finally:
        table.delete()


def test_census_updates_are_guarded_and_change_the_plan():
    s = service.initial()
    c = service.Change(action="report", shelter=0, people=101, vulnerable=55, version=0)
    with pytest.raises(HTTPException) as denial:
        service.change(s, c, "Volunteer")
    assert denial.value.status_code == 403
    service.change(s, c, "Coordinator")
    assert service.propose(s, s["scenario"])["need"] == 291
    with pytest.raises(HTTPException):
        service.change(
            s,
            service.Change(action="report", people=7, vulnerable=8, version=1),
            "Coordinator",
        )


def test_failed_weather_refresh_is_explicitly_stale(monkeypatch):
    from backend import conditions as feeds

    monkeypatch.setattr(feeds, "CACHE", {"weather": (0, {"low": 9, "stale": False})})

    def fail(*args, **kwargs):
        raise feeds.httpx.ConnectError("offline")

    monkeypatch.setattr(feeds.httpx, "get", fail)
    assert feeds.fetch("weather") == {"low": 9, "stale": True}
    assert feeds.fetch("air") is None


def test_ai_advice_cannot_reserve_stock(monkeypatch):
    from backend import advisors

    s = service.initial()
    answers = iter(["coldbreak | 2 | logistics", "There are 9999 blankets."])
    monkeypatch.setattr(advisors, "infer", lambda *args: next(answers))
    monkeypatch.setattr(advisors, "conditions", lambda: {"weather": None})
    advice = advisors.investigate(
        advisors.Ask(
            question="What if vehicle 2 breaks down during a cold wave?", version=0
        ),
        s,
        service.propose,
    )
    assert advice["verifiedFallback"] and "9999" not in advice["summary"]
    assert advice["gap"] == 224 and [x["gain"] for x in advice["options"]] == [60, 0]
    assert s == service.initial()


def test_approval_blocked_without_configuration(monkeypatch):
    original = service.initial()
    monkeypatch.setattr(service, "initial", lambda: dict(original, confirmed=False))
    with pytest.raises(HTTPException) as error:
        service.change(
            service.initial(),
            service.Change(action="approve", version=0),
            "Coordinator",
        )
    assert error.value.status_code == 409


def test_missing_and_stale_reports_cannot_dispatch():
    for when in [None, "2020-03-01"]:
        s = service.initial()
        s["batch"][0]["date"] = when
        proposal = service.propose(s, s["scenario"])
        assert proposal["sites"][0]["allocated"] == 0
        assert proposal["total"] > 0
        assert all(0 not in r["order"] for r in proposal["routes"])


def test_official_data_and_absent_counts():
    data = service.directory.load()
    assert len(data["records"]) >= 100 and len(data["dates"]) == 7
    assert all(
        len(r["nights"]) == 7
        and set(r) == {"code", "capacity", "district", "name", "nights"}
        for r in data["records"]
    )
    assert service.directory.latest(dict(nights=[1, 0, None]), ["a", "b", "c"]) == (
        0,
        "b",
    )
    assert service.directory.latest(dict(nights=[None]), ["a"]) == (None, None)
    with pytest.raises((ValueError, StopIteration)):
        service.directory.parse(b"<p>Not available</p>", b"<p>no records</p>")


def test_private_routes_ignore_role_headers():
    from fastapi.testclient import TestClient

    client = TestClient(service.app)
    assert client.get("/api/shelters").status_code == 200
    assert (
        client.get("/api/state", headers={"X-Role": "Coordinator"}).status_code == 401
    )
    assert (
        client.post(
            "/api/change",
            json={"action": "receive", "version": 0},
            headers={"X-Role": "Volunteer"},
        ).status_code
        == 401
    )
    assert client.post("/api/login", json={"key": "invalid"}).status_code == 401
    assert (
        client.post(
            "/api/login",
            json={"key": "invalid"},
            headers={"Origin": "https://other.example"},
        ).status_code
        == 403
    )


def test_inventory_corrections_and_freeze():
    s = service.initial()
    for action, amount, expected in [
        ("count", 120, 120),
        ("remove", 24, 96),
        ("receive", 10, 106),
    ]:
        service.change(
            s,
            service.Change(
                action=action,
                version=s["version"],
                amount=amount,
                receipt="stock-" + action,
            ),
            "Coordinator",
        )
        assert s["stock"] == expected
    with pytest.raises(HTTPException):
        service.change(
            s,
            service.Change(action="remove", version=3, amount=107, receipt="test-ref"),
            "Coordinator",
        )
    assert s["stock"] == 106
    for action in (
        "count",
        "remove",
        "depot",
        "pin",
        "fleet",
        "importPins",
        "importCensus",
    ):
        with pytest.raises(HTTPException) as denial:
            service.change(s, service.Change(action=action, version=3), "Volunteer")
        assert denial.value.status_code == 403


def test_duplicate_receipts_rejected(monkeypatch):
    assert not service.auth.production
    table = service.db.Table("AegisTest" + uuid4().hex)
    monkeypatch.setattr(service, "table", table)
    service.init()
    try:
        for version in [0, 1]:
            c = service.Change(
                action="receive", amount=4, receipt="IN-001", version=version
            )
            if not version:
                service.commit(c, "Volunteer", "tester")
            else:
                with pytest.raises(HTTPException) as err:
                    service.commit(c, "Volunteer", "tester")
                assert err.value.status_code == 409
        assert service.read()["stock"] == 204
    finally:
        table.delete()


def test_full_city_road_routes_and_partial_handover(monkeypatch):
    from backend import planner
    from datetime import datetime

    data = service.directory.load()
    batch = planner.city_batch(data)
    # Full-scale load test. Use known road points as stand-ins only in this isolated fixture.
    points = [(r["lat"], r["lng"]) for r in batch if r["lat"]]
    for i, r in enumerate(batch):
        r.update(people=15, date=datetime.now(service.directory.IST).date().isoformat())
        if r["lat"] is None:
            r["lat"], r["lng"] = points[i % len(points)]
    monkeypatch.setattr(service, "city_batch", lambda data=None: batch)
    s = service.initial()
    s.update(
        stock=100000,
        vehicles=[
            dict(name=f"Van {i}", capacity=5000, available=i != 2) for i in range(8)
        ],
    )
    p = service.propose(s, s["scenario"])
    assert len(p["sites"]) == len(data["records"])
    assert p["total"] == 15 * len(batch)
    assert {i for r in p["routes"] for i in r["order"]} == set(range(len(batch)))
    assert not p["routes"][2]["order"]
    for r in p["routes"]:
        assert sum(r["loads"]) == r["total"] <= r["capacity"]
        if r["total"]:
            assert len(r["arrivals"]) == len(r["order"])
            assert r["arrivals"] == sorted(r["arrivals"])
            assert r["line"] and r["minutes"] >= 5 * len(r["order"])
    with pytest.raises(HTTPException):
        service.change(
            s,
            service.Change(action="approve", version=0, signature="wrong"),
            "Coordinator",
        )
    service.change(
        s,
        service.Change(action="approve", version=0, signature=p["signature"]),
        "Coordinator",
    )
    assert len(service.pack(s)) < 395000
    stop = p["routes"][0]["order"][0]
    for action in ("fleet", "depot", "report", "pin"):
        with pytest.raises(HTTPException):
            service.change(s, service.Change(action=action, version=1), "Coordinator")
    service.change(s, service.Change(action="claim", version=1), "Volunteer", "alex")
    service.change(
        s,
        service.Change(
            action="deliver", version=2, vehicle=0, stop=stop, receipt="T01"
        ),
        "Volunteer",
        "alex",
    )
    with pytest.raises(HTTPException):
        service.change(
            s,
            service.Change(
                action="deliver", version=3, vehicle=0, stop=stop, receipt="T02"
            ),
            "Volunteer",
            "alex",
        )
    service.change(s, service.Change(action="cancel", version=3), "Coordinator")
    assert s["stock"] + sum(s["delivered"]) == 100000 and sum(s["delivered"]) > 0


def test_missing_pin_and_route_outage(monkeypatch):
    from backend import planner

    s = service.initial()
    s["batch"][2]["lat"] = None
    p = service.plan(s, s["scenario"])
    assert (
        p["sites"][2]["blocked"] == "Missing location"
        and not p["sites"][2]["allocated"]
    )

    def outage(*a):
        raise planner.httpx.ConnectError("offline")

    monkeypatch.setattr(planner, "road_table", outage)
    p = service.plan(s, s["scenario"])
    assert not p["total"] and "unavailable" in p["issue"]


def test_pickup_race_and_midroute_hold(monkeypatch):
    assert not service.auth.production
    table = service.db.Table("AegisTest" + uuid4().hex)
    monkeypatch.setattr(service, "table", table)
    service.init()

    def act(action, version, name="dispatch", **options):
        return service.commit(
            service.Change(action=action, version=version, **options),
            "Coordinator" if name == "dispatch" else "Volunteer",
            name,
        )

    try:
        a = act("approve", 0, signature=service.state()["plan"]["signature"])

        def claim(name):
            try:
                act("claim", 1, name)
                return 200
            except HTTPException as e:
                return e.status_code

        with ThreadPoolExecutor(2) as pool:
            assert sorted(pool.map(claim, ["sam", "lee"])) == [200, 409]
        r = service.state()["plan"]["routes"][0]
        owner = r["owner"]
        other = "lee" if owner == "sam" else "sam"
        for action, status in [
            ("claim", 409),
            ("deliver", 403),
            ("unclaim", 403),
            ("request", 403),
        ]:
            with pytest.raises(HTTPException) as err:
                act(action, 2, other, receipt="abc")
            assert err.value.status_code == status
        stop = r["order"][0]
        b = act("request", 2, shelter=stop, amount=0, receipt="FIELD-1")
        assert b["plan"]["sites"][stop]["held"] and b["stock"] == a["stock"]
        for i in (stop, None):
            with pytest.raises(HTTPException) as err:
                act("deliver", 3, owner, stop=i, receipt="del-1")
            assert err.value.status_code == 409
        act("unclaim", 3, owner)
        act("claim", 4, other)
        s = act("cancel", 5)
        assert s["stock"] == 200 and s["plan"]["sites"][stop]["allocated"] == 0
        s = act("request", 6, shelter=stop, amount=7, receipt="FIELD-2")
        assert s["plan"]["sites"][stop]["need"] == 7
    finally:
        table.delete()
