"""Citywide allocation and directed, road-based open delivery tours."""

import hashlib
import heapq
import json
import math
import os
from datetime import datetime
from functools import lru_cache

import httpx
from ortools.constraint_solver import pywrapcp, routing_enums_pb2

from .directory import IST, latest, load
from .locations import FILE

ROUTER = os.environ.get("AEGIS_ROUTER", "http://127.0.0.1:5011").rstrip("/")


def city_batch(data=None):
    data = data or load()
    coordinates = json.loads(FILE.read_text()) if FILE.exists() else {}
    result = []
    for r in sorted(data["records"], key=lambda r: r["code"]):
        people, day = latest(r, data["dates"])
        lat, lng = coordinates.get(str(r["code"])) or (None, None)
        result.append(
            dict(
                code=r["code"],
                name=r["name"],
                district=r["district"],
                capacity=r["capacity"],
                lat=lat,
                lng=lng,
                date=day,
                people=people,
            )
        )
    return result


def points_text(points):
    return ";".join(f"{lng:.5f},{lat:.5f}" for lat, lng in points)


@lru_cache(maxsize=6)
def road_table(points):
    url = f"{ROUTER}/table/v1/driving/{points_text(points)}"
    data = (
        httpx.get(url, params={"generate_hints": "false"}, timeout=15)
        .raise_for_status()
        .json()
    )
    return data["durations"], [s["distance"] for s in data["sources"]]


@lru_cache(maxsize=256)
def path(points):
    data = (
        httpx.get(
            f"{ROUTER}/route/v1/driving/{points_text(points)}",
            params={
                "overview": "simplified",
                "geometries": "geojson",
                "steps": "false",
                "generate_hints": "false",
                "continue_straight": "false",
            },
            timeout=12,
        )
        .raise_for_status()
        .json()
    )
    route = data["routes"][0]
    elapsed = 0
    arrivals = []
    for leg in route["legs"]:
        elapsed += leg["duration"]
        arrivals.append(math.ceil(elapsed / 60))
        elapsed += 300
    return (
        arrivals,
        round(route["distance"] / 1000, 2),
        math.ceil(route["duration"] / 60) + 5 * (len(points) - 1),
        [[round(y, 5), round(x, 5)] for x, y in route["geometry"]["coordinates"]],
    )


def sequence(stops, matrix, lookup):
    if len(stops) < 2:
        return stops
    # Dummy sink makes this an open tour, with a fixed departure at the depot.
    nodes = [0] + [lookup[i] for i in stops] + [-1]
    manager = pywrapcp.RoutingIndexManager(len(nodes), 1, [0], [len(nodes) - 1])
    model = pywrapcp.RoutingModel(manager)

    def distance(i, j):
        a, b = nodes[manager.IndexToNode(i)], nodes[manager.IndexToNode(j)]
        if b == -1:
            return 0
        t = matrix[a][b]
        return round(t * 10) if t is not None else 10**8

    model.SetArcCostEvaluatorOfAllVehicles(model.RegisterTransitCallback(distance))
    options = pywrapcp.DefaultRoutingSearchParameters()
    options.first_solution_strategy = (
        routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
    )
    options.local_search_metaheuristic = (
        routing_enums_pb2.LocalSearchMetaheuristic.GREEDY_DESCENT
    )
    options.solution_limit = 12
    options.time_limit.FromMilliseconds(750)
    sol = model.SolveWithParameters(options)
    if not sol:
        return stops
    i = model.Start(0)
    result = []
    while True:
        i = sol.Value(model.NextVar(i))
        if model.IsEnd(i):
            return result
        result.append(stops[manager.IndexToNode(i) - 1])


def allocate(sites, budget):
    """First cover one unit per eligible shelter, then weighted max-min filling."""
    ids = [i for i, s in enumerate(sites) if s["need"] and not s["blocked"]]
    queue = []
    for i in ids:
        s = sites[i]
        heapq.heappush(queue, (0, -s["score"], -s["need"], s["code"], i))
    while queue and budget > 0:
        _, score, need, code, i = heapq.heappop(queue)
        s = sites[i]
        s["allocated"] += 1
        budget -= 1
        if s["allocated"] < s["need"]:
            progress = s["allocated"] / (s["need"] * (100 + s["score"]))
            heapq.heappush(queue, (progress, score, need, code, i))


def plan(state, scenario):
    today = datetime.now(IST).date()
    depot = state["depot"]
    temp = scenario["temp"]
    sites = []
    for i, public in enumerate(state["batch"]):
        report = state["reports"].get(str(i))
        loc = state["pins"].get(str(public["code"]))
        lat, lng = loc or (public["lat"], public["lng"])
        people = report["people"] if report else public["people"]
        when = (
            datetime.fromisoformat(report["time"]).astimezone(IST).date().isoformat()
            if report
            else public["date"]
        )
        urgent = report["vulnerable"] if report else 0
        known = people is not None
        people = (people or 0) + (scenario["extra"] if i == scenario["site"] else 0)
        demand = people + math.ceil(max(0, 6 - temp) * people / 20)
        request = state.get("requests", {}).get(str(public["code"]))
        if request:
            demand = request["target"]
        need = max(0, demand - state["delivered"][i])
        score = min(
            100,
            round(
                20
                + 80 * urgent / max(1, people)
                + max(0, 6 - temp) * 4
                + min(10, need / 7)
            ),
        )
        blocked = None
        if not known:
            blocked = "Missing census"
        elif not when or (today - datetime.fromisoformat(when).date()).days > 2:
            blocked = "Stale census"
        elif lat is None:
            blocked = "Missing location"
        sites.append(
            dict(
                code=public["code"],
                name=public["name"],
                district=public["district"],
                capacity=public["capacity"],
                reported=when,
                known=known,
                hasVulnerabilityReport=bool(report),
                people=people,
                vulnerable=urgent,
                lat=lat,
                lng=lng,
                corrected=bool(loc),
                blocked=blocked,
                score=score,
                need=need,
                demand=demand,
                request=request,
                held=False,
                allocated=0,
                priority="Critical"
                if score >= 75
                else "High"
                if score >= 50
                else "Moderate",
            )
        )
    routes = [
        dict(
            name=v["name"],
            capacity=v["capacity"] if v["available"] and i != scenario["down"] else 0,
            total=0,
            loads=[0] * len(sites),
            order=[],
            line=[],
            km=0,
            minutes=0,
            done=False,
            completed=[],
            arrivals=[],
        )
        for i, v in enumerate(state["vehicles"])
    ]
    budget = min(
        max(0, state["stock"] - scenario["hold"]), sum(r["capacity"] for r in routes)
    )
    issue = None
    if not state["confirmed"]:
        issue = "Set the depot location to calculate road routes."
    elif not any(r["capacity"] for r in routes):
        issue = "No vehicles available."
    elif not budget:
        issue = "No free stock available for dispatch."
    ids = [i for i, s in enumerate(sites) if not s["blocked"] and s["need"]]
    if not issue and not ids:
        issue = "No eligible demand. Review census and location exceptions."
    if issue is None:
        points = [tuple(depot)] + [(sites[i]["lat"], sites[i]["lng"]) for i in ids]
        lookup = {i: n + 1 for n, i in enumerate(ids)}
        try:
            matrix, snaps = road_table(tuple(points))
            if snaps[0] > 500:
                issue = "Depot is over 500 m from a routable road. Check its pin."
            for i, j in lookup.items():
                if snaps[j] > 500 or matrix[0][j] is None:
                    sites[i]["blocked"] = "Check road access"
            if issue is None:
                allocate(sites, budget)

                # Partition by radial sweep to keep neighboring stops together, splitting loads only at capacity boundaries.
                def bearing(i):
                    return math.atan2(
                        sites[i]["lat"] - depot[0], 0.878 * (sites[i]["lng"] - depot[1])
                    )

                pending = sorted((i for i in ids if sites[i]["allocated"]), key=bearing)
                # Balance over all available vehicles by capacity. Use largest remainders for whole units.
                total = sum(s["allocated"] for s in sites)
                capacity = sum(r["capacity"] for r in routes)
                limits = [total * r["capacity"] // capacity for r in routes]
                for j in sorted(
                    range(len(routes)),
                    key=lambda i: -(total * routes[i]["capacity"] % capacity),
                )[: total - sum(limits)]:
                    limits[j] += 1
                trucks = iter((r, limit) for r, limit in zip(routes, limits) if limit)
                if not total:
                    issue = "No eligible shelters have road access."
                truck, limit = next(trucks, (None, 0))
                for i in pending:
                    left = sites[i]["allocated"]
                    while left:
                        if truck["total"] == limit:
                            truck, limit = next(trucks)
                        part = min(left, limit - truck["total"])
                        truck["loads"][i] = part
                        truck["order"].append(i)
                        truck["total"] += part
                        left -= part
                for r in routes:
                    if not r["total"]:
                        continue
                    order = r["order"] = sequence(r["order"], matrix, lookup)
                    r["arrivals"], r["km"], r["minutes"], r["line"] = path(
                        tuple([points[0]] + [points[lookup[i]] for i in order])
                    )
        except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError):
            issue = "Road routing unavailable. Verify OSRM and the selected locations before dispatch."
    if issue:
        for r in routes:
            r.update(
                total=0,
                arrivals=[],
                order=[],
                line=[],
                km=0,
                minutes=0,
                loads=[0] * len(sites),
            )
        for s in sites:
            s["allocated"] = 0
    fingerprint = json.dumps(
        [
            state["version"],
            scenario,
            [
                (r["name"], r["loads"], r["order"], r["line"], r["arrivals"])
                for r in routes
            ],
        ],
        sort_keys=True,
    )
    return dict(
        sites=sites,
        routes=routes,
        need=sum(s["need"] for s in sites),
        total=sum(r["total"] for r in routes),
        scenario=scenario,
        issue=issue,
        signature=hashlib.sha256(fingerprint.encode()).hexdigest(),
    )
