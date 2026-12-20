"use client";
import { useState } from "react";
import dynamic from "next/dynamic";
import {
  Warehouse,
  Truck,
  Trash2,
  Plus,
  MapPin,
  Search,
  Download,
  Upload,
  ClipboardCheck,
} from "lucide-react";
import type { Snapshot, Scenario, Site, Plan } from "./types";
const PinMap = dynamic(() => import("./pinmap"), { ssr: false });
type Save = (input: Record<string, unknown>) => void;
export function Coordinates({
  point,
  name,
  save,
  disabled,
  site,
}: {
  point: [number, number] | null;
  name: string;
  save: Save;
  disabled: boolean;
  site?: number;
}) {
  const [label, set] = useState(name),
    [lat, north] = useState(point?.[0]?.toString() || ""),
    [lng, east] = useState(point?.[1]?.toString() || "");
  const ok = +lat >= 28.38 && +lat <= 28.92 && +lng >= 76.8 && +lng <= 77.4;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (ok)
          save({
            action: site == null ? "depot" : "pin",
            name: label,
            lat: +lat,
            lng: +lng,
            shelter: site ?? 0,
          });
      }}
    >
      {site == null ? (
        <label>
          Depot name
          <input
            value={label}
            onChange={(e) => set(e.target.value)}
            maxLength={80}
            required
            placeholder="Collection centre name"
          />
        </label>
      ) : (
        <h3>{name}</h3>
      )}
      <p>
        Place the pin at the vehicle entrance or enter verified coordinates.
      </p>
      <PinMap
        lat={ok ? +lat : null}
        lng={ok ? +lng : null}
        onPick={(x, y) => {
          north(x.toFixed(6));
          east(y.toFixed(6));
        }}
      />
      <div className="row">
        <label>
          Latitude
          <input
            type="number"
            step="any"
            min="28.38"
            max="28.92"
            value={lat}
            onChange={(e) => north(e.target.value)}
            required
          />
        </label>
        <label>
          Longitude
          <input
            type="number"
            min="76.8"
            max="77.4"
            step="any"
            value={lng}
            onChange={(e) => east(e.target.value)}
            required
          />
        </label>
      </div>
      <button
        className="primary"
        disabled={disabled || !ok || (site == null && !label.trim())}
      >
        <MapPin />
        {site == null ? "Save depot" : "Save location"}
      </button>
    </form>
  );
}
export function FleetForm({
  state,
  save,
  busy,
}: {
  state: Snapshot;
  save: Save;
  busy: boolean;
}) {
  const [fleet, set] = useState(state.vehicles);
  function edit(i: number, changes: Partial<(typeof fleet)[number]>) {
    set(fleet.map((v, j) => (j === i ? { ...v, ...changes } : v)));
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save({ action: "fleet", vehicles: fleet });
      }}
    >
      <p>
        Enter each vehicle’s blanket capacity for one trip. Mark unavailable
        vehicles offline.
      </p>
      {fleet.map((v, i) => (
        <div key={i} className="vehicleEdit">
          <label>
            Name or registration
            <input
              required
              maxLength={48}
              value={v.name}
              onChange={(e) => edit(i, { name: e.target.value })}
            />
          </label>
          <label>
            Capacity
            <input
              required
              min={1}
              max={10000}
              type="number"
              value={v.capacity || ""}
              onChange={(e) => edit(i, { capacity: +e.target.value })}
            />
          </label>
          <label>
            Status
            <select
              value={v.available ? "Ready" : "Offline"}
              onChange={(e) =>
                edit(i, { available: e.target.value === "Ready" })
              }
            >
              <option>Ready</option>
              <option>Offline</option>
            </select>
          </label>
          <button
            type="button"
            className="square"
            aria-label={"Remove vehicle " + (i + 1)}
            onClick={() => set(fleet.filter((_, j) => j !== i))}
          >
            <Trash2 />
          </button>
        </div>
      ))}
      <div className="choices">
        <button
          disabled={fleet.length >= 100}
          type="button"
          onClick={() =>
            set([...fleet, { name: "", capacity: 0, available: true }])
          }
        >
          <Plus />
          Add vehicle
        </button>
        <button disabled={busy} className="primary">
          Save fleet
        </button>
      </div>
    </form>
  );
}
export function StockForm({
  state,
  save,
  busy,
  admin,
}: {
  state: Snapshot;
  save: Save;
  busy: boolean;
  admin: boolean;
}) {
  const [action, choose] = useState("receive"),
    [amount, set] = useState(""),
    [receipt, ref] = useState("");
  const after =
    action === "count"
      ? +amount
      : state.stock + (action === "receive" ? +amount : -amount);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save({ action, amount: +amount, receipt });
      }}
    >
      <label>
        Movement
        <select value={action} onChange={(e) => choose(e.target.value)}>
          <option value="receive">Receive blankets</option>
          {admin && (
            <>
              <option value="remove">Withdraw or write off</option>
              <option value="count">Reconcile physical count</option>
            </>
          )}
        </select>
      </label>
      <label>
        {action === "count"
          ? "Count of unreserved blankets"
          : "Blanket quantity"}
        <input
          type="number"
          required
          min={action === "count" ? 0 : 1}
          max={action === "remove" ? state.stock : 1000000}
          value={amount}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <label>
        Unique reference
        <input
          required
          placeholder="Receipt, count sheet or adjustment ID"
          minLength={3}
          maxLength={80}
          value={receipt}
          onChange={(e) => ref(e.target.value)}
        />
      </label>
      <p>
        Available stock · {state.stock} → {after}. Reserved loads stay
        unchanged.
      </p>
      <button
        className="primary"
        disabled={busy || after < 0 || receipt.trim().length < 3}
      >
        Confirm movement
      </button>
    </form>
  );
}
export function Resources({
  s,
  admin,
  open,
}: {
  s: Snapshot;
  admin: boolean;
  open: (a: string) => void;
}) {
  const locked = !admin || !!s.active;
  return (
    <div className="resources">
      <section className="panel pad">
        <div className="spread">
          <h3 className="row">
            <Warehouse />
            Depot
          </h3>
          <button disabled={locked} onClick={() => open("Depot location")}>
            {s.confirmed ? "Edit depot" : "Set depot"}
          </button>
        </div>
        <p>{s.depotName || "No depot configured"}</p>
        <small>
          {s.depot
            ? s.depot.join(", ")
            : "Choose the starting point for deliveries."}
        </small>
      </section>
      <section className="panel pad">
        <div className="spread">
          <h3 className="row">
            <Truck />
            Vehicles
          </h3>
          <button disabled={locked} onClick={() => open("Manage fleet")}>
            Manage fleet
          </button>
        </div>
        <p>
          {s.vehicles.filter((v) => v.available).length} of {s.vehicles.length}{" "}
          ready
        </p>
        <small>
          {s.vehicles.reduce((n, v) => n + (v.available ? v.capacity : 0), 0)}{" "}
          blankets per trip across the fleet
        </small>
      </section>
    </div>
  );
}
export function Queue({
  p,
  detail,
  bulk,
}: {
  p: Plan;
  detail: (i: number) => void;
  bulk?: () => void;
}) {
  const [query, set] = useState(""),
    [filter, show] = useState("");
  const matches = p.sites
    .map((s, i) => ({ ...s, i }))
    .filter(
      (s) =>
        (!filter ||
          (filter === "requested"
            ? !!s.request
            : filter === "held"
              ? !!s.held
              : filter === "assigned"
                ? s.allocated > 0
                : filter === "location"
                  ? s.lat == null || s.blocked === "Check road access"
                  : filter === "ready"
                    ? !s.blocked
                    : !!s.blocked)) &&
        (
          "NS " +
          String(s.code).padStart(3, "0") +
          " " +
          s.name +
          " " +
          s.district
        )
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => b.score - a.score || b.need - a.need);
  return (
    <section className="panel priority cityQueue">
      <div className="panelhead">
        <h3>Shelters · {matches.length}</h3>
        {bulk && (
          <button className="link" onClick={bulk}>
            <Upload />
            Import CSV
          </button>
        )}
      </div>
      <div className="queueFilter">
        <input
          type="search"
          placeholder="Name, district or NS code"
          aria-label="Find shelter"
          value={query}
          onChange={(e) => set(e.target.value)}
        />
        <select
          aria-label="Filter shelters"
          value={filter}
          onChange={(e) => show(e.target.value)}
        >
          <option value="">All sites</option>
          <option value="requested">Requests</option>
          <option value="held">On hold</option>
          <option value="assigned">Assigned</option>
          <option value="ready">Eligible</option>
          <option value="blocked">Review</option>
          <option value="location">Check pin</option>
        </select>
      </div>
      <div className="queueRows">
        {matches.map((s) => (
          <button key={s.code} className="shelter" onClick={() => detail(s.i)}>
            <div className="spread">
              <strong>{s.name}</strong>
              <span
                className={
                  "pill " +
                  (s.blocked ? "High" : s.allocated ? "met" : "Moderate")
                }
              >
                {s.held ? "On hold" : s.blocked || s.allocated + " / " + s.need}
              </span>
            </div>
            <small>
              {s.request && "Requested · "}NS {s.code} · {s.district} ·{" "}
              {s.reported || "No report"}
            </small>
          </button>
        ))}
        {!matches.length && <p className="pad">No matching shelters</p>}
      </div>
      <div className="foot">
        {p.sites.filter((s) => s.blocked).length} need review · Assigned /
        estimated need
      </div>
    </section>
  );
}
export function PinImport({
  save,
  busy,
  sites,
}: {
  save: Save;
  busy: boolean;
  sites: Site[];
}) {
  const [rows, set] = useState(""),
    [error, fail] = useState(""),
    [kind, mode] = useState("pins");
  const pins = kind === "pins",
    header = pins ? "code,lat,lng" : "code,people,vulnerable";
  const missing = sites.filter((s) =>
    pins
      ? s.lat == null
      : s.blocked === "Missing census" || s.blocked === "Stale census",
  );
  const lines = rows
    .trim()
    .split(/\r?\n/)
    .filter((line) => line.trim() && line.trim().toLowerCase() !== header);
  function submit() {
    try {
      const seen = new Set<number>();
      const values = lines.map((line, i) => {
        const cells = line.split(",");
        const [code, x, y] = cells.map(Number);
        if (
          cells.length !== 3 ||
          cells.some((c) => !c.trim() || !Number.isFinite(+c)) ||
          !sites.some((s) => s.code === code) ||
          seen.has(code) ||
          (pins
            ? x < 28.38 || x > 28.92 || y < 76.8 || y > 77.4
            : !Number.isInteger(x) ||
              !Number.isInteger(y) ||
              y > x ||
              y < 0 ||
              x > 10000)
        )
          throw Error(
            "Check data row " +
              (i + 1) +
              " for duplicate codes, missing or invalid values.",
          );
        seen.add(code);
        return pins
          ? { code, lat: x, lng: y }
          : { code, people: x, vulnerable: y };
      });
      if (!values.length) throw Error("Include at least one data row.");
      fail("");
      save(
        pins
          ? { action: "importPins", pins: values }
          : { action: "importCensus", census: values },
      );
    } catch (e) {
      fail((e as Error).message);
    }
  }
  return (
    <>
      <label>
        Import type
        <select
          value={kind}
          onChange={(e) => {
            mode(e.target.value);
            set("");
            fail("");
          }}
        >
          <option value="pins">Verified entrance coordinates</option>
          <option value="census">Current shelter census</option>
        </select>
      </label>
      <p>
        {pins
          ? "Use verified coordinates for the delivery entrance."
          : "Report current resident totals and the number of vulnerable residents. Counts will be timestamped now."}{" "}
        Only included NS codes are replaced.
      </p>
      <a
        download={kind + "-template.csv"}
        href={
          "data:text/csv;charset=utf-8," +
          encodeURIComponent(
            header + "\n" + missing.map((s) => s.code + ",,").join("\n"),
          )
        }
      >
        Download template · {missing.length} unresolved sites
      </a>
      <input
        key={kind}
        type="file"
        accept=".csv"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f && f.size < 65536) set(await f.text());
          else fail("Choose a CSV smaller than 64 KB.");
        }}
      />
      <textarea
        aria-label="CSV data"
        value={rows}
        placeholder={header}
        rows={7}
        onChange={(e) => set(e.target.value)}
      />
      <small>Columns · {header}</small>
      {error && <p className="error">{error}</p>}
      <button
        className="primary"
        disabled={busy || !lines.length}
        onClick={submit}
      >
        Confirm {lines.length} updates
      </button>
    </>
  );
}
