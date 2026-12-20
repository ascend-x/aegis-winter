"use client";
import { useState, useEffect } from "react";
import {
  Wind,
  Droplets,
  ArrowUpRight,
  BrainCircuit,
  Sparkles,
  Radio,
  ArrowRight,
  Send,
  LoaderCircle,
  CloudSun,
  CloudMoon,
  CloudFog,
  CloudRain,
  Cloud,
  Sun,
  Moon,
} from "lucide-react";
import type { Scenario, Snapshot } from "./types";

type Sample = { time: string; stale: boolean; fetched: string };
type Feeds = {
  weather:
    | (Sample & {
        series: [string, number, number][];
        weather_code: number;
        low: number;
        temperature_2m: number;
        apparent_temperature: number;
        relative_humidity_2m: number;
        wind_speed_10m: number;
      })
    | null;
  air: (Sample & { us_aqi: number; pm2_5: number }) | null;
};
export function WeatherPanel({ test }: { test: (temp: number) => void }) {
  const [feeds, set] = useState<Feeds>(),
    [failed, fail] = useState(false),
    [hover, focus] = useState<number>(),
    [expanded, show] = useState(false);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const res = await fetch("/api/conditions");
        if (!res.ok) throw Error();
        const result = await res.json();
        if (active) {
          set(result);
          fail(false);
        }
      } catch {
        if (active) fail(true);
      }
    }
    load();
    const timer = setInterval(load, 60000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  const w = feeds?.weather,
    a = feeds?.air;
  if (!w)
    return (
      <section className="sky">
        <h3>
          {!feeds && !failed
            ? "Connecting to Open-Meteo…"
            : "Delhi weather unavailable · Retrying automatically"}
        </h3>
      </section>
    );
  const night =
    Number(w.time.slice(11, 13)) < 6 || Number(w.time.slice(11, 13)) >= 18;
  const c = w.weather_code,
    Icon =
      c === 0
        ? night
          ? Moon
          : Sun
        : c <= 2
          ? night
            ? CloudMoon
            : CloudSun
          : c === 3
            ? Cloud
            : c <= 48
              ? CloudFog
              : CloudRain;
  const temperatures = w.series.map((x) => x[1]),
    bottom = Math.min(...temperatures),
    top = Math.max(...temperatures);
  const pts = temperatures.map((v, i) => [
    i * 12,
    46 - (40 * (v - bottom)) / Math.max(top - bottom, 1),
  ]);
  const path = "M" + pts.map((p) => p.join(",")).join(" L");
  const point = hover ?? temperatures.indexOf(bottom);
  const stale = failed || w.stale;
  return (
    <div>
      <section className="sky" onClick={() => show(!expanded)}>
        <div className="now">
          <div className="feedtag">
            <Radio size={15} />
            {stale ? "CACHED" : "LIVE"} · DELHI WEATHER{" "}
            <span>{w.time.slice(11)} IST</span>
          </div>
          <div className="readings">
            <Icon />
            <strong>{w.temperature_2m}°</strong>
            <div>
              {c === 0
                ? "Clear"
                : c <= 2
                  ? "Partly cloudy"
                  : c === 3
                    ? "Overcast"
                    : c <= 48
                      ? "Fog"
                      : "Precipitation"}
              <small>Feels like {w.apparent_temperature}°C</small>
            </div>
          </div>
          <div className="row data">
            <span>
              <Wind />
              {w.wind_speed_10m} km/h
            </span>
            <span>
              <Droplets />
              {w.relative_humidity_2m}%
            </span>
            <span>
              US AQI {a ? a.us_aqi : "—"}
              {a && (a.stale || failed) ? " · cached" : ""}
            </span>
          </div>
        </div>
        <div className="chart">
          <div className="spread">
            <strong>24-hour forecast</strong>
            <span>
              {hover === undefined ? "Low" : w.series[point][0].slice(11)} ·{" "}
              {temperatures[point]}°C
            </span>
          </div>
          <svg
            viewBox="0 0 288 56"
            preserveAspectRatio="none"
            onPointerMove={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              focus(
                Math.max(
                  0,
                  Math.min(
                    24,
                    Math.round(((e.clientX - box.left) * 24) / box.width),
                  ),
                ),
              );
            }}
            onPointerLeave={() => focus(undefined)}
          >
            <defs>
              <linearGradient id="temperature" x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="#7faffc" stopOpacity=".45" />
                <stop offset="1" stopColor="#80c5ff" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={path + " L288 56 H0Z"} fill="url(#temperature)" />
            <path
              d={path}
              stroke="#4580cb"
              strokeWidth="2"
              fill="none"
              strokeLinejoin="round"
            />
            <circle
              cx={pts[point][0]}
              cy={pts[point][1]}
              r="4"
              fill="#fff"
              stroke="#4577da"
              strokeWidth="2"
            />
          </svg>
          <div className="spread">
            {[0, 6, 12, 18, 24].map((i) => (
              <small key={i}>{i ? w.series[i][0].slice(11) : "Now"}</small>
            ))}
          </div>
        </div>
        <button
          className="details"
          aria-expanded={expanded}
          aria-label="Weather details"
        >
          <ArrowUpRight />
        </button>
      </section>
      {expanded && (
        <section className="panel pad conditions">
          <h3>Delhi · Open-Meteo model data</h3>
          <p>
            Weather sample {w.time.replace("T", " ")} IST · Visibility{" "}
            {(w.series[0][2] / 1000).toFixed(1)} km
          </p>
          {a && (
            <p>
              Air quality sample {a.time.replace("T", " ")} IST · PM₂.₅{" "}
              {a.pm2_5} µg/m³ · US AQI {a.us_aqi}
            </p>
          )}
          <small>
            Weather and air quality are modeled estimates. Checked every five
            minutes. Shelter planning stays separate until approval.
          </small>
          <button disabled={stale} onClick={() => test(w.low)}>
            Test {w.low}°C low in Digital Twin <ArrowRight />
          </button>
        </section>
      )}
    </div>
  );
}
type ResponseData = {
  version: number;
  tool: string;
  scenario: Scenario;
  total: number;
  need: number;
  gap: number;
  capacity: number;
  gaps: {
    code: number;
    shelter: string;
    gap: number;
    blocked: string | null;
  }[];
  scope: number;
  held: number;
  issue: string | null;
  vehicleName: string | null;
  target: {
    code: number;
    name: string;
    needed: number;
    assigned: number;
    blocked: string | null;
  } | null;
  model: string;
  summary: string;
  verifiedFallback: boolean;
  focus: string;
  options: { name: string; gain: number; remaining: number }[];
};
const labels: Record<string, string> = {
  baseline: "Current plan",
  forecast: "Delhi forecast",
  coldwave: "Cold wave",
  breakdown: "Vehicle failure",
  coldbreak: "Cold wave + vehicle failure",
  arrivals: "40 arrivals at Katra Maula Bux",
  shortage: "50 blankets on hold",
};
export function Agents({
  state,
  test,
}: {
  state: Snapshot;
  test: (sc: Scenario) => void;
}) {
  const [q, question] = useState("Which shelter has the largest unmet need?"),
    [result, set] = useState<ResponseData>(),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  async function ask(text: string) {
    question(text);
    set(undefined);
    fail("");
    wait(true);
    try {
      let r = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: text, version: state.version }),
      });
      let data = await r.json();
      if (!r.ok)
        throw Error(
          typeof data.detail === "string"
            ? data.detail
            : "Analysis unavailable",
        );
      set(data);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="panel pad agents">
      <div className="spread">
        <h3 className="row">
          <Sparkles />
          Ask Aegis
        </h3>
        <span className="pill blue">Qwen2.5 · On device</span>
      </div>
      <p>
        Ask about the city, an NS code or a scenario. A local agent selects a
        tool, OR-Tools calculates allocations and a second agent interprets the
        result.
      </p>
      {state.local ? (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              ask(q);
            }}
            className="row"
          >
            <input
              aria-label="Ask Aegis"
              disabled={busy}
              maxLength={400}
              value={q}
              onChange={(e) => question(e.target.value)}
            />
            <button disabled={busy || q.trim().length < 2} className="primary">
              {busy ? <LoaderCircle className="spin" /> : <Send />}Ask
            </button>
          </form>
          <div className="choices">
            {(state.active
              ? [
                  "Which shelter has the largest unmet need?",
                  "What is the assigned total?",
                ]
              : [
                  "Test the live Delhi forecast",
                  ...(state.vehicles.length >= 2
                    ? ["What if vehicle 2 breaks down during a cold wave?"]
                    : ["Show the allocation for NS 002"]),
                  "Which shelter has the largest unmet need?",
                  "What if 40 people arrive at Katra Maula Bux?",
                ]
            ).map((t) => (
              <button disabled={busy} key={t} onClick={() => ask(t)}>
                {t}
              </button>
            ))}
          </div>
        </>
      ) : (
        <p>Run setup-model.sh to install the local model.</p>
      )}
      {busy && (
        <p className="row">
          <LoaderCircle className="spin" />
          Running local inference and checking the dispatch…
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {result && result.version === state.version && (
        <div className="answer">
          <h3 className="row">
            <BrainCircuit /> {labels[result.tool]} · {result.scenario.temp}°C{" "}
            {result.scenario.down >= 0 &&
              " · " + result.vehicleName + " offline"}
          </h3>
          <p>{result.summary}</p>
          <small>
            {result.scope} shelters evaluated · {result.held} held for review
          </small>
          {result.issue && <p>{result.issue}</p>}
          {result.target && (
            <p>
              NS {result.target.code} · {result.target.name} ·{" "}
              {result.target.blocked ||
                result.target.assigned +
                  " of " +
                  result.target.needed +
                  " assigned"}
            </p>
          )}
          <small>
            {result.verifiedFallback
              ? "Solver summary · Unsupported AI figures filtered out."
              : "AI interpretation · Verify against the solver output below."}
          </small>
          <div className="choices">
            {["Demand", "Fleet capacity", "Assigned", "Shortfall"].map(
              (label, i) => (
                <div className="stat" key={label}>
                  {label}
                  <div className="num">
                    {
                      [result.need, result.capacity, result.total, result.gap][
                        i
                      ]
                    }
                  </div>
                </div>
              ),
            )}
          </div>
          {result.options.length > 0 && (
            <div className="recover">
              <h3>Recovery options</h3>
              <small>
                Each change is simulated separately against this plan.
              </small>
              {result.options.map((o) => (
                <div className="line" key={o.name}>
                  <strong>{o.name}</strong>
                  <span className="pill met">
                    +{o.gain} assigned · {o.remaining} short
                  </span>
                </div>
              ))}
            </div>
          )}
          <strong>Largest estimated gaps · top 10</strong>
          {result.gaps.map((x) => (
            <div className="line" key={x.code}>
              <span>
                NS {x.code} · {x.shelter}
                {x.blocked && " · " + x.blocked}
              </span>
              <b>{x.gap}</b>
            </div>
          ))}
          {!state.active && (
            <button className="primary" onClick={() => test(result.scenario)}>
              Open in Digital Twin <ArrowRight />
            </button>
          )}
        </div>
      )}
    </section>
  );
}
