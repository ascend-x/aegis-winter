"""Read-only local AI. Model chooses an experiment. Only the solver assigns stock."""

import json
import re
from functools import lru_cache
from pathlib import Path
from threading import Lock

from fastapi import HTTPException
from pydantic import BaseModel, Field

from .conditions import conditions

MODEL = Path(__file__).resolve().parents[1] / "models/qwen.gguf"
gate = Lock()


class Ask(BaseModel):
    question: str = Field(min_length=2, max_length=400)
    version: int


@lru_cache(maxsize=1)
def engine():
    from llama_cpp import Llama

    return Llama(
        model_path=str(MODEL),
        n_ctx=3072,
        n_threads=6,
        n_threads_batch=8,
        verbose=False,
        seed=42,
    )


def infer(system, user, choices=None):
    from llama_cpp import LlamaGrammar

    grammar = None
    if choices:
        rules = ["root ::= " + ' " | " '.join(choices)]
        rules += [
            key + " ::= " + " | ".join(json.dumps(str(v)) for v in options)
            for key, options in choices.items()
        ]
        grammar = LlamaGrammar.from_string("\n".join(rules), verbose=False)
    res = engine().create_chat_completion(
        messages=[dict(role="system", content=system), dict(role="user", content=user)],
        grammar=grammar,
        temperature=0,
        max_tokens=128,
    )
    return res["choices"][0]["message"]["content"].strip()


def analyze(request, s, propose):
    if not MODEL.is_file():
        raise HTTPException(503, "Install the local Qwen model first.")
    if s["version"] != request.version:
        raise HTTPException(409, "Inventory changed. Run again.")
    if not gate.acquire(blocking=False):
        raise HTTPException(429, "The local model is busy. Retry shortly.")
    try:
        return investigate(request, s, propose)
    finally:
        gate.release()


def investigate(request, s, propose):
    baseline = s["active"] or propose(s, s["scenario"])
    feeds = conditions()
    w = feeds["weather"]
    available = w and not w["stale"]
    config = s["scenario"].copy()
    # Never substitute a stress test for a plain status question.
    text = request.question.lower()
    tools = ["baseline"]
    vehicles = s["vehicles"]
    code = re.search(r"\bns[ #.-]*(\d{1,4})\b", text)
    target = (
        next((i for i, a in enumerate(s["batch"]) if a["code"] == int(code[1])), None)
        if code
        else None
    )
    if code and target is None:
        raise HTTPException(422, "Unknown NS code")
    if target is None:
        target = next((i for i, a in enumerate(s["batch"]) if a["code"] == 2), 0)
    if re.search(r"forecast|weather|real.time|live|actual|open.meteo", text):
        tools.append("forecast")
    cold = re.search(r"cold|freez|chill|snow|-2|temperature drop", text)
    outage = re.search(r"van|truck|fleet|vehicle|breakdown", text)
    if cold:
        tools.append("coldwave")
    if outage:
        tools.append("breakdown")
    if cold and outage:
        tools.append("coldbreak")
    if re.search(r"arriv|surge|extra resident|more people", text):
        tools.append("arrivals")
    if re.search(r"shortage|hold|withhold|blankets? lost|lose .*blankets", text):
        tools.append("shortage")
    # A specific requested experiment takes precedence over a status check.
    if len(tools) > 1 and (
        re.search(
            r"what if|test|simulate|use |try |breaks down|arriv|lose |offline", text
        )
        or cold
    ):
        tools.remove("baseline")
    if "coldbreak" in tools and re.search(
        r"break|lose|fail|offline|unavailable|out of service", text
    ):
        tools = ["coldbreak"]
    specific = re.search(r"(?:van|vehicle|truck)\s*#?0?(\d{1,3})\b", text)
    if outage and specific and int(specific[1]) > len(vehicles):
        raise HTTPException(422, "Choose a vehicle from your fleet first.")
    route = infer(
        """You dispatch Delhi relief analysis tools. Choose ONE matching tool and a vehicle. Output tool | vehicle number | focus. Choose focus shelters for unmet shelter questions, logistics for routing or breakdowns, stock for donations, weather for forecasts. Use baseline for status, fairness, stock gap or route questions. Use forecast to test actual weather, coldwave for sudden cold at -2 C, breakdown for a disabled van, coldbreak for both cold and breakdown, arrivals for 40 additional residents at Katra Maula Bux, shortage for holding 50 blankets back. If no vehicle specified use 1. Examples: 'How much more stock?' baseline | 1. 'Lose van 2 in a cold wave' coldbreak | 2. 'Use real temperatures' forecast | 1.""",
        request.question,
        dict(
            tool=tools,
            vehicle=[int(specific[1])]
            if specific
            else list(range(1, len(vehicles) + 1)) or [1],
            focus=["shelters", "logistics", "stock", "weather"],
        ),
    )
    tool, vehicle, focus = route.split(" | ")
    if s["active"] and tool != "baseline":
        raise HTTPException(
            409,
            "Finish or release the active dispatch before testing another scenario.",
        )
    if tool == "forecast":
        if not available:
            raise HTTPException(503, "No fresh forecast available.")
        config["temp"] = max(-10, min(45, w["low"]))
    if tool in ("coldwave", "coldbreak"):
        config["temp"] = -2
    if tool in ("breakdown", "coldbreak"):
        if not vehicles:
            raise HTTPException(409, "Add vehicles under Inventory first.")
        config["down"] = int(vehicle) - 1
    if tool == "arrivals":
        config.update(extra=40, site=target)
    if tool == "shortage":
        config["hold"] = 50
    p = baseline if tool == "baseline" else propose(s, config)
    gaps = sorted(
        [
            dict(
                code=a["code"],
                shelter=a["name"],
                gap=a["need"] - a["allocated"],
                blocked=a["blocked"],
            )
            for a in p["sites"]
        ],
        key=lambda x: -x["gap"],
    )
    load = sum(r["capacity"] for r in p["routes"])
    gap = p["need"] - p["total"]
    data = dict(
        tool=tool,
        scenarioC=config["temp"],
        forecastLowC=w["low"] if available else None,
        required=p["need"],
        assigned=p["total"],
        shortfall=gap,
        fleetCapacity=load,
        scope=len(gaps),
        gaps=gaps[:6],
        heldForReview=sum(bool(x["blocked"]) for x in gaps),
        issue=p["issue"],
        approved=bool(s["active"]),
    )
    if code:
        site = p["sites"][target]
        data["requestedShelter"] = dict(
            name=site["name"],
            code=site["code"],
            blocked=site["blocked"],
            needed=site["need"],
            assigned=site["allocated"],
            vehicles=[r["name"] for r in p["routes"] if r["loads"][target]],
        )
    options = []
    if not s["active"] and gap:
        # Evaluate independent counterfactuals without committing a donation or repair.
        variants = [
            ("Receive 50 more blankets", dict(s, stock=s["stock"] + 50), config)
        ]
        if config["down"] >= 0:
            variants.append(
                (
                    f"Restore {vehicles[config['down']]['name']}",
                    s,
                    dict(config, down=-1),
                )
            )
        if config["hold"]:
            variants.append(("Release held inventory", s, dict(config, hold=0)))
        for name, snapshot, params in variants:
            alt = propose(snapshot, params)
            options.append(
                dict(
                    name=name,
                    gain=alt["total"] - p["total"],
                    remaining=alt["need"] - alt["total"],
                )
            )
        options.sort(key=lambda o: -o["gain"])
    if not s["active"]:
        data.update(
            stockAvailable=max(0, s["stock"] - config["hold"]),
            extraCapacityNeeded=max(0, p["need"] - load),
            extraStockNeeded=max(0, p["need"] - max(0, s["stock"] - config["hold"])),
        )
    data["focus"] = focus
    if focus == "shelters":
        data["largestGap"] = gaps[0]
    if focus == "logistics":
        data["routes"] = [
            dict(name=r["name"], stops=len(r["order"]), assigned=r["total"], km=r["km"])
            for r in p["routes"][:6]
        ]
    if focus == "weather" and available:
        data["currentC"] = w["temperature_2m"]
    answer = infer(
        """You are the logistics analyst for a winter relief planning scenario. Answer the question using ONLY the solver evidence below. Give two short sentences in plain English with an action. Name the largest unmet shelter when relevant. Quantities are blankets. Forecast and scenario are separate. Do not invent facts, claim deliveries, make medical recommendations or authorize changes. If the question is outside this evidence state the limit. No markdown.\n"""
        + json.dumps(data),
        request.question,
    )
    # Reject unsupported quantities and inconsistent named shortfalls.
    numbers = set(re.findall(r"-?\d+(?:\.\d+)?", answer))
    allowed = set(re.findall(r"-?\d+(?:\.\d+)?", json.dumps(data)))
    unsupported = not numbers.issubset(allowed)
    for site in gaps:
        for sentence in re.split(r"[.!?]", answer):
            if site["shelter"].lower() in sentence.lower() and (
                "gap" in sentence or "short" in sentence or "unmet" in sentence
            ):
                values = re.findall(r"\d+", sentence)
                if values and str(site["gap"]) not in values:
                    unsupported = True
                if "largest" in sentence and site["gap"] != gaps[0]["gap"]:
                    unsupported = True
    if unsupported:
        answer = f"The solver assigns {p['total']} of {p['need']} blankets. " + (
            f"{gaps[0]['shelter']} has the largest remaining gap at {gaps[0]['gap']}."
            if gap
            else "Demand is covered."
        )
    return dict(
        options=options,
        focus=focus,
        verifiedFallback=unsupported,
        version=s["version"],
        tool=tool,
        summary=answer,
        scenario=config,
        total=p["total"],
        need=p["need"],
        gap=gap,
        delta=p["total"] - baseline["total"],
        gaps=gaps[:10],
        scope=len(gaps),
        held=data["heldForReview"],
        issue=p["issue"],
        target=data.get("requestedShelter"),
        vehicleName=vehicles[config["down"]]["name"] if config["down"] >= 0 else None,
        forecast=data["forecastLowC"],
        capacity=load,
        model="Qwen2.5 1.5B · local",
    )
