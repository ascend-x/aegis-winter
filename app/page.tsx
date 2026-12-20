"use client";
import { Directory } from "./directory";
import {
  Coordinates,
  FleetForm,
  Resources,
  StockForm,
  Queue,
  PinImport,
} from "./resources";
import { exportManifest } from "./dispatchCsv";
import dynamic from "next/dynamic";
import { useState, useEffect, useRef } from "react";
import {
  Download,
  Building2,
  LogIn,
  LogOut,
  LockKeyhole,
  LayoutDashboard,
  Route as RouteIcon,
  BrainCircuit,
  Boxes,
  ChartNoAxesCombined,
  Shield,
  Snowflake,
  MapPin,
  ChevronDown,
  Bell,
  PanelLeft,
  ChevronRight,
  CloudSnow,
  Truck,
  House,
  Package,
  TriangleAlert,
  ArrowRight,
  Plus,
  Check,
  X,
  Workflow,
  Settings2,
  ShieldCheck,
  Users,
  CheckCircle2,
  RotateCcw,
  Sparkles,
  CloudDownload,
} from "lucide-react";
import type { Plan, Scenario, Snapshot } from "./types";
import { Agents, WeatherPanel } from "./intelligence";
const Network = dynamic(() => import("./map"), { ssr: false });
const pages = ["Dispatch", "Ask Aegis", "Simulation", "Inventory", "Impact"];
const icons = [
  LayoutDashboard,
  BrainCircuit,
  Boxes,
  Package,
  ChartNoAxesCombined,
];
const subtitles = [
  "Citywide allocation and delivery routes",
  "Explore the forecast, test disruptions and audit allocations.",
  "Test a crisis without changing inventory.",
  "Manage your depot, vehicles and blanket stock.",
  "Track delivery progress across Delhi.",
];
const baseline = { temp: 6, down: -1, hold: 0, extra: 0, site: 0 };
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
async function api(
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const res = await fetch(
    "/api/" + path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify(body),
        }
      : {},
  );
  if (!res.ok) {
    if (res.status === 401 && path !== "login") window.location.reload();
    let msg = (await res.json()).detail;
    throw Error(typeof msg === "string" ? msg : "Check the entered values.");
  }
  return res.json();
}
type Operator = { role: string; name: string };
function Navigation({
  page,
  nav,
  operator,
}: {
  page: number;
  nav: (i: number) => void;
  operator?: Operator;
}) {
  return (
    <aside>
      <div className="brand">
        <span>
          <Shield />
          <Snowflake />
        </span>
        Aegis <b>Winter</b>
      </div>
      <label>Overview</label>
      <button className={page === 5 ? "active" : ""} onClick={() => nav(5)}>
        <Building2 />
        Night shelters
      </button>
      <label>Operations</label>
      {pages.map((name, i) => {
        const I = icons[i];
        return (
          <button
            key={i}
            className={page === i ? "active" : ""}
            onClick={() => nav(i)}
          >
            <I />
            {name}
          </button>
        );
      })}
      <div className="sidebottom">
        {operator ? (
          <button
            className="profile"
            onClick={async () => {
              await api("logout", {});
              location.reload();
            }}
          >
            <span className="avatar">{operator.name[0].toUpperCase()}</span>
            <div>
              {operator.name}
              <small>{operator.role} · Sign out</small>
            </div>
            <LogOut />
          </button>
        ) : (
          <button className="profile" onClick={() => nav(0)}>
            <LogIn />
            Operator sign in
          </button>
        )}
      </div>
    </aside>
  );
}
export default function App() {
  const [operator, identify] = useState<Operator>(),
    [target, show] = useState(5),
    [next, choose] = useState(0),
    [mobile, menu] = useState(false),
    [collapsed, toggle] = useState(false),
    [key, enter] = useState(""),
    [error, fail] = useState("");
  const login = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    api("session")
      .then((op) => {
        if (op.name) identify(op);
      })
      .catch(() => {});
  }, []);
  function nav(i: number) {
    menu(false);
    if (i === 5 || operator) {
      show(i);
      window.scrollTo(0, 0);
    } else {
      choose(i);
      fail("");
      login.current?.showModal();
    }
  }
  if (operator && target !== 5)
    return (
      <Operations operator={operator} initial={target} home={() => nav(5)} />
    );
  return (
    <>
      {mobile && <div className="scrim" onClick={() => menu(false)} />}
      <div
        className={(mobile ? "mobile " : "") + (collapsed ? "collapsed" : "")}
      >
        <Navigation page={5} nav={nav} operator={operator} />
        <main>
          <header>
            <div className="row">
              <button
                className="plain"
                aria-label="Toggle sidebar"
                onClick={() =>
                  window.innerWidth <= 900 ? menu(!mobile) : toggle(!collapsed)
                }
              >
                <PanelLeft />
              </button>
              <span className="divider" />
              <span className="row">
                <MapPin />
                Delhi, India
              </span>
            </div>
            {operator ? (
              <button className="primary" onClick={() => nav(0)}>
                Open dispatch <ArrowRight />
              </button>
            ) : (
              <button className="primary" onClick={() => nav(0)}>
                <LogIn />
                Sign in
              </button>
            )}
          </header>
          <article>
            <Directory />
          </article>
        </main>
      </div>
      <dialog ref={login} onClose={() => enter("")}>
        <div className="spread">
          <h2>Operator sign in</h2>
          <button
            className="plain"
            aria-label="Close"
            onClick={() => login.current?.close()}
          >
            <X />
          </button>
        </div>
        <p>
          Use your operator access key to open {pages[next]}. Shelter reports
          are public.
        </p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const op = await api("login", { key });
              enter("");
              identify(op);
              show(next);
              window.scrollTo(0, 0);
            } catch (err) {
              fail((err as Error).message);
            }
          }}
        >
          <label>
            Access key
            <input
              type="password"
              autoComplete="current-password"
              value={key}
              onChange={(e) => enter(e.target.value)}
              required
            />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="primary" style={{ marginTop: 18 }}>
            <LockKeyhole />
            Continue
          </button>
        </form>
      </dialog>
    </>
  );
}
function Operations({
  operator,
  initial,
  home,
}: {
  operator: Operator;
  initial: number;
  home: () => void;
}) {
  const [d, set] = useState<Snapshot>(),
    [page, go] = useState(initial),
    [modal, open] = useState(""),
    [collapsed, toggle] = useState(false),
    [mobile, menu] = useState(false);
  const [sc, adjust] = useState<Scenario>(baseline),
    [preview, simulate] = useState<Plan>(),
    [selected, select] = useState(0),
    [vehicle, choose] = useState(0);
  const [stop, setStop] = useState<number | null>(null),
    [receipt, reference] = useState(""),
    role = operator.role;
  const [error, fail] = useState(""),
    [notice, tell] = useState(""),
    [busy, wait] = useState(false),
    [offline, lost] = useState(false),
    [forecast, weather] = useState(""),
    [brief, report] = useState("");
  const [people, count] = useState(1),
    [vulnerable, priorityCount] = useState(0);
  const [permissions, setPermissions] = useState<Record<string, boolean>>({});
  useEffect(() => {
    api("permissions")
      .then(setPermissions)
      .catch(() => setPermissions({}));
  }, []);
  const ref = useRef<HTMLDialogElement>(null);
  function accept(next: Snapshot) {
    set((old) =>
      !old ||
      next.version > old.version ||
      (next.version === old.version &&
        (next.plan.signature !== old.plan.signature ||
          next.plan.issue !== old.plan.issue ||
          next.plan.sites.some(
            (a, i) => a.blocked !== old.plan.sites[i]?.blocked,
          )))
        ? next
        : old,
    );
    lost(false);
  }
  useEffect(() => {
    let tag = "",
      running = false,
      pending = false;
    async function refresh() {
      if (running) {
        pending = true;
        return;
      }
      running = true;
      try {
        const response = await fetch("/api/state", {
          headers: tag ? { "If-None-Match": tag } : {},
        });
        if (response.status === 401) {
          window.location.reload();
          return;
        }
        if (response.status === 304) {
          lost(false);
          return;
        }
        if (!response.ok) throw Error("Refresh failed");
        const next = await response.json();
        tag = response.headers.get("ETag") || "";
        accept(next);
      } catch {
        lost(true);
      } finally {
        running = false;
        if (pending && !stopped) {
          pending = false;
          void refresh();
        }
      }
    }
    refresh();
    let socket: WebSocket,
      retry: number,
      stopped = false;
    function connect() {
      socket = new WebSocket(
        (location.protocol === "https:" ? "wss://" : "ws://") +
          location.host +
          "/api/events",
      );
      socket.onopen = refresh;
      socket.onmessage = refresh;
      socket.onclose = () => {
        if (!stopped)
          retry = window.setTimeout(connect, 2000 + Math.random() * 3000);
      };
    }
    connect();
    let id = setInterval(refresh, 15000);
    return () => {
      stopped = true;
      clearInterval(id);
      clearTimeout(retry);
      socket.close();
    };
  }, []);
  useEffect(() => {
    if (modal) ref.current?.showModal();
    else ref.current?.close();
    fail("");
  }, [modal]);
  useEffect(() => {
    const id = setTimeout(() => tell(""), 4500);
    return () => clearTimeout(id);
  }, [notice]);
  useEffect(() => {
    simulate(undefined);
    report("");
    open("");
  }, [d?.version]);
  function nav(i: number) {
    go(i);
    open("");
    menu(false);
    fail("");
    window.scrollTo(0, 0);
    if (i === 2) {
      adjust(d?.scenario || baseline);
      simulate(undefined);
      weather("");
    }
  }
  async function run(fn: () => Promise<void>) {
    wait(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  if (!d)
    return (
      <div className="loading">
        <Snowflake />
        {offline
          ? "Waiting for the relief server. Retrying…"
          : "Loading Delhi operations…"}
      </div>
    );
  const s = d,
    p = page === 2 && preview ? preview : s.plan,
    sites = p.sites,
    routes = p.routes;
  const reserved = s.active
      ? sum(
          routes.map((r) => r.total - sum(r.completed.map((i) => r.loads[i]))),
        )
      : 0,
    delivered = sum(s.delivered);
  const remaining = sites.map((site, i) =>
    Math.max(0, site.demand - s.delivered[i]),
  );
  const demand = sum(remaining),
    held = sites.filter((a) => a.held),
    gap = s.active
      ? sum(
          remaining.map((n, i) =>
            sites[i].held
              ? n
              : Math.max(
                  0,
                  n -
                    sum(
                      routes.map((r) =>
                        r.completed.includes(i) ? 0 : r.loads[i],
                      ),
                    ),
                ),
          ),
        )
      : demand - p.total;
  const route = routes[vehicle];
  const blockedDelivery = route?.order.some(
    (i) =>
      !route.completed.includes(i) &&
      sites[i].held &&
      (stop === null || stop === i),
  );
  const ready = routes.filter((r) => r.capacity).length;
  const current = sites[selected];
  function save(input: Record<string, unknown>) {
    run(async () => {
      const result = await api("change", { version: s.version, ...input });
      accept(result);
      open("");
      tell(result.log[0].msg);
    });
  }
  function action(action: string) {
    run(async () => {
      const next = await api("change", {
        version: preview && page === 2 ? preview.version : s.version,
        action,
        ...(action === "report"
          ? { people, vulnerable, shelter: selected }
          : {}),
        signature: p.signature,
        stop: action === "deliver" ? stop : null,
        vehicle,
        receipt,
        scenario: p.scenario,
      });
      accept(next);
      open("");
      tell(next.log[0].msg);
      if (action === "approve") nav(0);
    });
  }
  function detail(i: number) {
    if (i < 0) {
      open("Central depot");
      return;
    }
    count(sites[i].people);
    priorityCount(sites[i].vulnerable);
    select(i);
    open("Shelter details");
  }
  function edit(update: Partial<Scenario>) {
    fail("");
    adjust({ ...sc, ...update });
    simulate(undefined);
    if (update.temp !== undefined) weather("");
  }
  function simulateNow() {
    run(async () => {
      const result = await api("simulate", sc);
      if (result.version !== s.version)
        throw Error("Inventory changed. Run again.");
      simulate(result);
    });
  }
  function tryScenario(params: Scenario) {
    if (s.active) {
      open("Active dispatch");
      return;
    }
    nav(2);
    adjust(params);
    run(async () => {
      const outcome = await api("simulate", params);
      if (outcome.version !== s.version)
        throw Error("Inventory changed. Run again.");
      simulate(outcome);
    });
  }
  const review = () =>
    open(s.active ? "Active dispatch" : "Review dispatch plan");
  const log = (
    <section className="panel pad">
      <h3>Activity log</h3>
      {s.log.length === 0 && <p>No inventory movements recorded.</p>}
      {s.log.map((l, i) => (
        <div className="line" key={i}>
          <div>
            <strong>{l.msg}</strong>
            <small>
              {l.operator} · {l.role} ·{" "}
              {new Date(l.time).toLocaleString("en-IN", {
                timeZone: "Asia/Kolkata",
              })}{" "}
              IST
            </small>
          </div>
          <b>
            {l.delta > 0 ? "+" : ""}
            {l.delta || "—"}
          </b>
        </div>
      ))}
    </section>
  );
  const fleet = (
    <section className="panel fleet">
      <div className="panelhead">
        <h3>{s.active ? "Active dispatch" : "Vehicle routes"}</h3>
        <button className="link" onClick={review}>
          {s.active ? "Manage dispatch" : "View plan"} <ArrowRight />
        </button>
      </div>
      {!routes.length && (
        <p className="pad">Add vehicles in Inventory to plan routes.</p>
      )}
      {routes.map((r, i) => (
        <button
          className="trip"
          key={i}
          onClick={() => {
            choose(i);
            setStop(null);
            reference("");
            open("Route details");
          }}
        >
          <div className="row">
            <span className="ico blue">
              <Truck />
            </span>
            <strong>{r.name}</strong>
          </div>
          <span>
            {r.order.length
              ? r.completed.length + " / " + r.order.length + " stops completed"
              : "No stops"}
          </span>
          <span>
            {r.total} / {r.capacity} blankets
          </span>
          <span>
            {r.km.toFixed(1)} km · {r.minutes} min
          </span>
          <span className="pill blue">
            {r.done
              ? "Delivered"
              : !r.capacity
                ? "Offline"
                : !r.total
                  ? "Idle"
                  : s.active
                    ? r.owner
                      ? "Claimed"
                      : "Open pickup"
                    : "Planned"}
          </span>
          <ChevronRight />
        </button>
      ))}
    </section>
  );
  const priority = (
    <Queue
      p={p}
      detail={detail}
      bulk={
        !s.active && role === "Coordinator" && page !== 2
          ? () => open("Import shelter data")
          : undefined
      }
    />
  );
  function metric(
    title: string,
    n: number,
    sub: string,
    I: typeof Package,
    c: string,
    target: number,
    suffix = "",
  ) {
    return (
      <button
        className="panel metric"
        onClick={() => (target < 0 ? review() : nav(target))}
      >
        <div className={"ico " + c}>
          <I />
        </div>
        <div>
          {title}
          <div className="num">
            {n}
            <em>{suffix}</em>
          </div>
          <small>{sub}</small>
        </div>
      </button>
    );
  }
  const breakdown = (
    <section className="panel pad">
      <h3>Shelter coverage</h3>
      {sites.map((a, i) => (
        <div className="line" key={i}>
          <div>
            <strong>{a.name}</strong>
            <small>
              {s.delivered[i]} delivered · {remaining[i]} outstanding
            </small>
          </div>
          <b>
            {a.known && a.demand
              ? Math.round(Math.min(1, s.delivered[i] / a.demand) * 100) + "%"
              : "—"}
          </b>
        </div>
      ))}
    </section>
  );
  function stopList(i: number) {
    let r = routes[i];
    return (
      <div key={i} className="stop">
        <div className="spread">
          <strong>
            {r.name} · {r.total} blankets
          </strong>
          <span>
            {r.done ? "Delivered" : r.capacity ? r.km + " km" : "Offline"}
          </span>
        </div>
        {s.active && r.total > 0 && (
          <small className="arrival">
            {r.owner ? "Claimed by " + r.owner : "Pickup available"}
          </small>
        )}
        <div className="stopRows">
          {r.order.map((j, index) => (
            <div key={j} className="spread">
              <span>
                {r.completed.includes(j) ? "✓" : "→"} NS {sites[j].code} ·{" "}
                {sites[j].name}{" "}
                {sites[j].held && !r.completed.includes(j) && (
                  <strong className="error"> · HOLD</strong>
                )}
                {r.arrivals && (
                  <small className="arrival">
                    Stop {index + 1} · +{r.arrivals[index]} min from departure
                  </small>
                )}
              </span>
              <b>{r.loads[j]}</b>
            </div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <>
      {mobile && <div className="scrim" onClick={() => menu(false)} />}
      <div
        className={(collapsed ? "collapsed " : "") + (mobile ? "mobile" : "")}
      >
        <Navigation
          page={page}
          nav={(i) => (i === 5 ? home() : nav(i))}
          operator={operator}
        />
        <main>
          <header>
            <div className="row">
              <button
                className="plain"
                aria-label="Toggle sidebar"
                onClick={() =>
                  window.innerWidth <= 900 ? menu(!mobile) : toggle(!collapsed)
                }
              >
                <PanelLeft />
              </button>
              <span className="divider" />
              <span className="row">
                <MapPin />
                Delhi, India
              </span>
            </div>
            <div className="row">
              <span className={"online " + (offline ? "off" : "")}>
                <i />
                {offline ? "Reconnecting" : "System online"}
              </span>
              <span className="divider" />
              <button
                className="plain bell"
                aria-label="Notifications"
                onClick={() => open("Notifications")}
              >
                <Bell />
                {gap > 0 && <i />}
              </button>
              <button
                className="plain"
                aria-label="Settings"
                onClick={() => open("Operator profile")}
              >
                <Settings2 />
              </button>
            </div>
          </header>
          <article>
            <div className="heading">
              <div>
                <h1>{pages[page]}</h1>
                <p>{subtitles[page]}</p>
              </div>
              <div className="row">
                {page === 0 && (
                  <>
                    <button className="askTop" onClick={() => nav(1)}>
                      <Sparkles />
                      Ask Aegis
                    </button>
                    <button onClick={() => nav(2)}>
                      <Boxes />
                      Simulate
                    </button>
                  </>
                )}
                {page === 3 ? (
                  <button
                    className="primary"
                    onClick={() => open("Stock movement")}
                  >
                    <Plus />
                    Record stock
                  </button>
                ) : (
                  page !== 2 && (
                    <button className="primary" onClick={review}>
                      <RouteIcon />
                      {s.active ? "Manage dispatch" : "Review plan"}
                    </button>
                  )
                )}
              </div>
            </div>
            {error && !modal && <p className="error">{error}</p>}
            {s.active && held.length > 0 && (
              <div className="advisory">
                <ShieldCheck />
                {held.length} shelter request(s) reduced. Skip held stops.
                Return unused stock before releasing reservations.
                <button
                  className="link"
                  onClick={() => detail(sites.findIndex((a) => !!a.held))}
                >
                  Review hold
                </button>
              </div>
            )}
            {p.issue && [0, 2].includes(page) && (
              <div className="advisory">
                <ShieldCheck />
                {p.issue}
                <button className="link" onClick={() => nav(3)}>
                  Inventory <ArrowRight />
                </button>
              </div>
            )}
            {page === 0 && (
              <>
                <WeatherPanel
                  test={(temp) => tryScenario({ ...s.scenario, temp })}
                />
                <div className="metrics">
                  {metric(
                    "Available stock",
                    s.stock,
                    "Blankets in depot",
                    Package,
                    "blue",
                    3,
                  )}
                  {metric(
                    "Estimated need",
                    demand,
                    "Across " + sites.length + " shelters",
                    House,
                    "violet",
                    4,
                  )}
                  {metric(
                    "Supply gap",
                    gap,
                    "Blankets short",
                    TriangleAlert,
                    "orange",
                    -1,
                  )}
                  {metric(
                    "Fleet ready",
                    ready,
                    "Available vehicles",
                    Truck,
                    "green",
                    -1,
                    " / " + routes.length,
                  )}
                </div>
                <div className="grid">
                  <Network depot={s.depot} p={p} select={detail} />
                  {priority}
                </div>
                {fleet}
              </>
            )}
            {page === 1 && (
              <>
                <Agents key={s.version} state={s} test={tryScenario} />
                <section className="panel pad">
                  <div className="spread">
                    <h3>Planning pipeline</h3>
                    <span className="pill met">Computed</span>
                  </div>
                  {[
                    [
                      "Demand forecast",
                      p.scenario.temp +
                        "°C scenario · " +
                        sum(sites.map((a) => a.people)) +
                        " residents. One blanket per person plus 5% per degree below 6°C, rounded up per shelter.",
                    ],
                    [
                      "Priority scoring",
                      "20 base points + up to 80 for the reported vulnerable share, 4 per degree below 6°C and up to 10 for unmet volume. Capped at 100.",
                    ],
                    [
                      "Fair allocation",
                      p.total +
                        " blankets assigned. Each eligible site gets one unit where possible. A weighted allocation then balances fill rates using urgency. Missing locations and old or absent counts are held for review.",
                    ],
                    [
                      "Route optimization",
                      sum(routes.map((r) => r.km)).toFixed(1) +
                        " km across " +
                        routes.filter((r) => r.total).length +
                        " vehicles. OR-Tools sequences each zone using OSRM road times. Estimates include 5 minutes per stop and exclude traffic and returns.",
                    ],
                    [
                      "Authorization",
                      "AWS Cedar checks each inventory change. DynamoDB revision " +
                        s.version +
                        " prevents conflicting reservations.",
                    ],
                  ].map(([title, text], i) => (
                    <div key={i} className="line">
                      <div className="row">
                        <CheckCircle2 />
                        <div>
                          <strong>{title}</strong>
                          <p>{text}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </section>
                {s.ai && (
                  <section className="panel pad">
                    <h3>Bedrock audit</h3>
                    <p>{brief}</p>
                    <button
                      disabled={busy}
                      onClick={() =>
                        run(async () => report((await api("brief", {})).text))
                      }
                    >
                      <Sparkles />
                      Generate with Strands
                    </button>
                  </section>
                )}
                {priority}
              </>
            )}
            {page === 2 &&
              (s.active ? (
                <section className="panel pad">
                  <p>
                    Complete the active dispatch or release its pending loads
                    before replanning.
                  </p>
                  <button onClick={review}>Manage dispatch</button>
                </section>
              ) : (
                <>
                  <section className="panel pad">
                    <div className="spread">
                      <h3>Scenario controls</h3>
                      <button className="link" onClick={() => edit(baseline)}>
                        <RotateCcw />
                        Reset inputs
                      </button>
                    </div>
                    <fieldset disabled={busy}>
                      <div className="choices">
                        <button
                          className={sc.temp <= 0 ? "chosen" : ""}
                          onClick={() => edit({ temp: sc.temp <= 0 ? 6 : -2 })}
                        >
                          <Snowflake />
                          Cold wave
                        </button>
                        <button
                          disabled={!s.vehicles.length}
                          className={sc.down >= 0 ? "chosen" : ""}
                          onClick={() => edit({ down: sc.down >= 0 ? -1 : 0 })}
                        >
                          <Truck />
                          Vehicle breakdown
                        </button>
                        <button
                          className={sc.extra ? "chosen" : ""}
                          onClick={() => edit({ extra: sc.extra ? 0 : 40 })}
                        >
                          <Users />
                          Arrival surge
                        </button>
                        <button
                          className={sc.hold ? "chosen" : ""}
                          onClick={() => edit({ hold: sc.hold ? 0 : 50 })}
                        >
                          <Package />
                          Stock shortage
                        </button>
                      </div>
                      <div className="inputs">
                        <label>
                          Low · {sc.temp}°C
                          <input
                            type="range"
                            min="-10"
                            max="45"
                            value={sc.temp}
                            onChange={(e) => edit({ temp: +e.target.value })}
                          />
                        </label>
                        <label>
                          Vehicle offline
                          <select
                            value={sc.down}
                            onChange={(e) => edit({ down: +e.target.value })}
                          >
                            {["None", ...s.vehicles.map((v) => v.name)].map(
                              (a, i) => (
                                <option value={i - 1} key={a}>
                                  {a}
                                </option>
                              ),
                            )}
                          </select>
                        </label>
                        <label>
                          Arrival site
                          <select
                            value={sc.site}
                            onChange={(e) => edit({ site: +e.target.value })}
                          >
                            {sites.map((a, i) => (
                              <option value={i} key={i}>
                                NS {a.code} · {a.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          New arrivals
                          <input
                            type="number"
                            value={sc.extra}
                            onChange={(e) => edit({ extra: +e.target.value })}
                          />
                        </label>
                        <label>
                          Stock on hold
                          <input
                            type="number"
                            value={sc.hold}
                            onChange={(e) => edit({ hold: +e.target.value })}
                          />
                        </label>
                      </div>
                      <div className="choices">
                        <button
                          onClick={() =>
                            run(async () => {
                              let f = await api("weather");
                              edit({ temp: f.low });
                              weather(
                                "Open-Meteo · " +
                                  f.day +
                                  " low of " +
                                  f.low +
                                  "°C",
                              );
                            })
                          }
                        >
                          <CloudDownload />
                          Use Delhi forecast
                        </button>
                        <button className="primary" onClick={simulateNow}>
                          <Workflow />
                          {busy ? "Working…" : "Run simulation"}
                        </button>
                      </div>
                      {forecast && <p>{forecast}</p>}
                    </fieldset>
                  </section>
                  {preview && (
                    <>
                      <section className="panel pad">
                        <div className="spread">
                          <div>
                            <h3>Scenario result · {p.total} allocated</h3>
                            <p>
                              Demand {s.plan.need} → {p.need} · Supply gap{" "}
                              {s.plan.need - s.plan.total} → {gap}
                            </p>
                          </div>
                          <button className="primary" onClick={review}>
                            Review plan
                          </button>
                        </div>
                      </section>
                      <div className="grid">
                        <Network depot={s.depot} p={p} select={detail} />
                        {priority}
                      </div>
                      {fleet}
                    </>
                  )}
                </>
              ))}
            {page === 3 && (
              <>
                <Resources s={s} admin={role === "Coordinator"} open={open} />
                {s.active && (
                  <p>
                    Depot, fleet and location edits are locked while loads are
                    reserved.
                  </p>
                )}
                <section className="panel pad">
                  <h3>Blanket inventory</h3>
                  <div className="choices">
                    {["Available", "Reserved", "Delivered"].map((a, i) => (
                      <div className="stat" key={a}>
                        {a}
                        <div className="num">
                          {[s.stock, reserved, delivered][i]}
                        </div>
                      </div>
                    ))}
                  </div>
                  <small>
                    A scenario hold limits planning only. Held stock stays in
                    the depot.
                  </small>
                </section>
                {log}
                {fleet}
              </>
            )}
            {page === 4 && (
              <>
                <section className="panel pad">
                  <h3>Delivery progress</h3>
                  <div className="num">
                    {delivered} <em>blankets delivered</em>
                  </div>
                  <p>
                    {remaining.filter((x, i) => sites[i].known && !x).length} of
                    {sites.filter((_, i) => s.delivered[i] > 0).length} of{" "}
                    {sites.length} shelters served · {demand} blankets
                    outstanding · {reserved} reserved
                  </p>
                  <div className="track">
                    <div
                      className="met"
                      style={{
                        width:
                          100 *
                            (1 -
                              demand /
                                Math.max(1, sum(sites.map((a) => a.demand)))) +
                          "%",
                      }}
                    />
                  </div>
                </section>
                {breakdown}
                {fleet}
              </>
            )}
            <footer>
              Weather & air quality © Open-Meteo · Occupancy via DUSIB ·
              Planning estimates · Road data © OpenStreetMap contributors via
              OSRM
            </footer>
          </article>
        </main>
      </div>
      <dialog ref={ref} onCancel={() => open("")}>
        <div className="spread">
          <h2>{modal}</h2>
          <button aria-label="Close" className="plain" onClick={() => open("")}>
            <X />
          </button>
        </div>
        {modal === "Shelter details" && (
          <>
            <h3>{current.name}</h3>
            <p>
              DUSIB NS {current.code} ·{" "}
              {current.reported || "No occupancy date"} · Capacity{" "}
              {current.capacity}
            </p>
            <p>
              {current.known
                ? current.people + " residents"
                : "No census reported"}{" "}
              ·{" "}
              {current.hasVulnerabilityReport
                ? current.vulnerable + " vulnerable"
                : "Vulnerability unreported"}
            </p>
            <p>
              Priority score {current.score}/100 · {current.priority}
            </p>
            <p>
              {current.allocated} of {current.need} blankets allocated in this
              plan. {s.delivered[selected]} delivered overall.
            </p>
            <p>
              {current.lat == null
                ? "No entrance coordinates"
                : (current.corrected ? "Operator pin · " : "DUSIB pin · ") +
                  current.lat.toFixed(5) +
                  ", " +
                  current.lng?.toFixed(5)}
            </p>
            <section className="pickupBox">
              <strong>
                {current.request
                  ? "Shelter request · " + remaining[selected] + " outstanding"
                  : "Demand estimated from occupancy"}
              </strong>
              {current.request && (
                <small>
                  {current.request.reference} · {current.request.operator} ·{" "}
                  {new Date(current.request.time).toLocaleString("en-IN", {
                    timeZone: "Asia/Kolkata",
                  })}{" "}
                  IST
                </small>
              )}
              {current.held && (
                <p className="error">
                  On hold · Return unused blankets for reconciliation.
                </p>
              )}
              {role === "Coordinator" && page !== 2 && (
                <button
                  className="link"
                  onClick={() => open("Shelter request")}
                >
                  {current.request ? "Revise request" : "Record request"}
                </button>
              )}
            </section>
            {current.blocked && (
              <p className="error">{current.blocked} · Held for review</p>
            )}
            {!s.active && role === "Coordinator" && page !== 2 && (
              <button onClick={() => open("Shelter location")}>
                Edit location
              </button>
            )}
            {routes.map((r, i) => (r.loads[selected] ? stopList(i) : null))}
            {s.reports?.[selected] && (
              <p>
                Operator report ·{" "}
                {new Date(s.reports[selected].time).toLocaleString("en-IN", {
                  timeZone: "Asia/Kolkata",
                })}{" "}
                IST
              </p>
            )}
            <div className="choices">
              <button onClick={review}>View dispatch</button>
              {!s.active && role === "Coordinator" && page !== 2 && (
                <button
                  className="primary"
                  onClick={() => open("Update census")}
                >
                  Update census
                </button>
              )}
            </div>
          </>
        )}
        {modal === "Shelter request" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const values = new FormData(e.currentTarget);
              save({
                action: "request",
                shelter: selected,
                amount: Number(values.get("amount")),
                receipt: values.get("reference"),
              });
            }}
          >
            <strong>
              NS {current.code} · {current.name}
            </strong>
            <p>
              Enter the additional blankets the shelter needs now. This replaces
              the estimate for this campaign. Enter zero if the request is
              fulfilled.
            </p>
            {s.active && (
              <p>
                Reducing demand below pending loads pauses this stop. New demand
                goes into the next plan.
              </p>
            )}
            <label>
              Blankets still needed
              <input name="amount" required type="number" min={0} max={10000} />
            </label>
            <label>
              Request reference
              <input
                name="reference"
                maxLength={80}
                placeholder="Field report ID, no personal details"
                required
              />
            </label>
            <button disabled={busy} className="primary">
              Save request
            </button>
          </form>
        )}
        {modal === "Update census" && (
          <>
            <h3>{current.name}</h3>
            <p>
              DUSIB NS {current.code} ·{" "}
              {current.reported || "No occupancy date"} · Capacity{" "}
              {current.capacity}
            </p>
            <p>
              Replace the current count, including any simulated arrivals at
              this shelter. This updates the shared plan immediately.
            </p>
            <label>
              Residents
              <input
                type="number"
                min="0"
                max="2000"
                value={people}
                onChange={(e) => count(+e.target.value)}
              />
            </label>
            <label>
              Vulnerable residents
              <input
                type="number"
                min="0"
                max={people}
                value={vulnerable}
                onChange={(e) => priorityCount(+e.target.value)}
              />
            </label>
            <button
              className="primary"
              disabled={
                busy || people < 0 || vulnerable > people || vulnerable < 0
              }
              onClick={() => action("report")}
            >
              Update shared plan
            </button>
          </>
        )}
        {modal === "Central depot" && (
          <>
            <p>
              {s.depotName} · {s.stock} blankets in stock · {reserved} reserved
            </p>
            <button onClick={() => nav(3)}>Manage inventory</button>
          </>
        )}
        {modal === "Notifications" && (
          <>
            <p>
              {gap
                ? gap + " blankets still needed after allocation."
                : "All current needs are covered by planned or delivered supplies."}
            </p>
            <button onClick={() => nav(3)}>Open inventory</button>
            {log}
          </>
        )}
        {modal === "Operator profile" && (
          <>
            <p>
              {operator.name} · {role}
            </p>
            <div className="pickupBox">
              <strong>AWS Cedar · Access decisions</strong>
              <small>Delhi depot · evaluated for your signed-in role</small>
              {Object.entries(permissions).map(([key, allowed]) => (
                <div className="spread" key={key}>
                  <span>
                    {
                      (
                        {
                          claim: "Claim a pickup",
                          deliver: "Record a handover",
                          receive: "Receive donations",
                          approve: "Reserve inventory",
                          request: "Change shelter requests",
                          fleet: "Manage vehicles",
                          cancel: "Release reservations",
                        } as Record<string, string>
                      )[key]
                    }
                  </span>
                  <b className={allowed ? "permit" : "deny"}>
                    {allowed ? "Allow" : "Deny"}
                  </b>
                </div>
              ))}
              {!Object.keys(permissions).length && (
                <p>Access decisions unavailable</p>
              )}
            </div>
            <button
              onClick={async () => {
                await api("logout", {});
                location.reload();
              }}
            >
              Sign out
            </button>
          </>
        )}
        {modal === "Depot location" && (
          <Coordinates
            point={s.depot}
            name={s.depotName}
            save={save}
            disabled={busy}
          />
        )}
        {modal === "Shelter location" && (
          <Coordinates
            point={
              current.lat && current.lng ? [current.lat, current.lng] : null
            }
            name={current.name}
            site={selected}
            save={save}
            disabled={busy}
          />
        )}
        {modal === "Import shelter data" && (
          <PinImport sites={sites} save={save} busy={busy} />
        )}
        {modal === "Manage fleet" && (
          <FleetForm state={s} save={save} busy={busy} />
        )}
        {modal === "Stock movement" && (
          <StockForm
            state={s}
            save={save}
            busy={busy}
            admin={role === "Coordinator"}
          />
        )}
        {["Review dispatch plan", "Active dispatch"].includes(modal) && (
          <>
            <p>
              {p.scenario.temp}°C scenario · {p.total} of {p.need} blankets
              assigned · {gap} short · {sites.filter((a) => a.blocked).length}{" "}
              sites held for review
            </p>
            <button
              className="link"
              disabled={!p.total}
              onClick={() => exportManifest(p, s.version, Boolean(s.active))}
            >
              <Download />
              Download manifest
            </button>
            {routes.map((r, i) => (
              <div key={i}>
                {stopList(i)}
                {s.active && !r.done && r.total > 0 && (
                  <button
                    className="link"
                    onClick={() => {
                      choose(i);
                      setStop(null);
                      reference("");
                      open("Route details");
                    }}
                  >
                    {!r.owner
                      ? "Claim pickup"
                      : r.owner === operator.name
                        ? "Record handover"
                        : "View pickup"}{" "}
                    <ArrowRight />
                  </button>
                )}
              </div>
            ))}
            {s.active ? (
              role === "Coordinator" && (
                <button
                  disabled={busy}
                  onClick={() => open("Release reservations")}
                >
                  Release pending loads
                </button>
              )
            ) : (
              <>
                <p>
                  {!s.confirmed
                    ? "Set up the depot and vehicles in Inventory."
                    : role !== "Coordinator"
                      ? "A coordinator must approve this plan."
                      : "Approval reserves stock and applies this scenario to the shared inventory."}
                </p>
                <button
                  className="primary"
                  disabled={
                    busy || !p.total || !s.confirmed || role !== "Coordinator"
                  }
                  onClick={() => action("approve")}
                >
                  <ShieldCheck />
                  Approve & reserve {p.total}
                </button>
              </>
            )}
          </>
        )}
        {modal === "Release reservations" && (
          <>
            <p>
              Return {reserved} undelivered blankets to available inventory?
              Confirm that all undelivered goods are physically back at the
              depot. Recorded deliveries will be preserved.
            </p>
            <button disabled={busy} onClick={() => action("cancel")}>
              Confirm release
            </button>
          </>
        )}
        {modal === "Release pickup" && (
          <>
            <p>
              Confirm {route.name} has returned all remaining blankets to the
              depot. The load stays reserved for another volunteer.
            </p>
            <button disabled={busy} onClick={() => action("unclaim")}>
              Confirm pickup release
            </button>
          </>
        )}
        {modal === "Route details" && (
          <>
            {s.active && !route.done && route.total > 0 && (
              <section className="pickupBox">
                <strong>
                  {route.owner
                    ? "Claimed by " + route.owner
                    : "Available pickup · " + route.name}
                </strong>
                <small>
                  {s.depotName} ·{" "}
                  {route.total -
                    sum(route.completed.map((j) => route.loads[j]))}{" "}
                  blankets remaining ·{" "}
                  {route.order.length - route.completed.length} stops
                </small>
                {!route.owner ? (
                  <button
                    disabled={busy}
                    className="primary"
                    onClick={() => action("claim")}
                  >
                    Confirm pickup claim
                  </button>
                ) : (
                  (role === "Coordinator" || route.owner === operator.name) && (
                    <button
                      className="link"
                      onClick={() => open("Release pickup")}
                    >
                      Release pickup
                    </button>
                  )
                )}
              </section>
            )}
            {stopList(vehicle)}
            <p>
              From {s.depotName} · {routes[vehicle].minutes} min estimated,
              including stops
            </p>
            {!s.active ? (
              <button onClick={review}>Review plan</button>
            ) : (
              route.owner === operator.name &&
              !routes[vehicle].done &&
              routes[vehicle].total > 0 && (
                <>
                  <label>
                    {blockedDelivery && (
                      <p className="error">
                        Select a single stop without a hold.
                      </p>
                    )}
                    Delivery scope
                    <select
                      value={stop ?? ""}
                      onChange={(e) =>
                        setStop(e.target.value === "" ? null : +e.target.value)
                      }
                    >
                      <option value="">All remaining stops</option>
                      {routes[vehicle].order
                        .filter((j) => !routes[vehicle].completed.includes(j))
                        .map((j) => (
                          <option key={j} disabled={sites[j].held} value={j}>
                            NS {sites[j].code} · {sites[j].name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    Handover reference
                    <input
                      placeholder="Receipt or field report ID"
                      value={receipt}
                      onChange={(e) => reference(e.target.value)}
                    />
                  </label>
                  <button
                    disabled={
                      busy || blockedDelivery || receipt.trim().length < 3
                    }
                    className="primary"
                    onClick={() => action("deliver")}
                  >
                    Confirm delivery
                  </button>
                </>
              )
            )}
          </>
        )}
        {error && <p className="error">{error}</p>}
      </dialog>
      {notice && (
        <div className="toast">
          <Check />
          {notice}
        </div>
      )}
    </>
  );
}
