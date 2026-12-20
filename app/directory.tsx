"use client";
import { useState, useEffect, useRef } from "react";
import {
  House,
  Users,
  BedDouble,
  Search,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  X,
  Download,
  ArrowDownUp,
  MapPin,
  CalendarDays,
  ShieldCheck,
  ExternalLink,
} from "lucide-react";
type Shelter = {
  code: number;
  name: string;
  capacity: number;
  district: string;
  nights: (number | null)[];
};
type Report = {
  dates: string[];
  last: number;
  records: Shelter[];
  source: string;
  fetched: string;
  refreshFailed: boolean;
};
function date(day: string, long = false) {
  return new Date(day + "T00:00:00+05:30").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: long ? "numeric" : undefined,
    timeZone: "Asia/Kolkata",
  });
}
function lastReading(s: Shelter) {
  return s.nights.reduce((idx: number, n, i) => (n === null ? idx : i), -1);
}
function ns(code: number) {
  return "NS " + String(code).padStart(3, "0");
}
const fmt = (n: number) => n.toLocaleString("en-IN");
const columns = [
  "Shelter",
  "District",
  "Capacity",
  "Night occupancy",
  "Last report",
];
export function Directory() {
  const [d, set] = useState<Report>(),
    [error, fail] = useState(false),
    [q, search] = useState(""),
    [district, filter] = useState(""),
    [sort, order] = useState(-1),
    [reverse, flip] = useState(false),
    [page, go] = useState(0),
    [selected, select] = useState<Shelter>(),
    [status, byStatus] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        let res = await fetch("/api/shelters");
        if (!res.ok) throw Error();
        let result = await res.json();
        if (active) {
          set(result);
          fail(false);
        }
      } catch {
        if (active) fail(true);
      }
    }
    load();
    const t = setInterval(load, 300000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, []);
  if (!d)
    return (
      <section className="pad panel">
        {error
          ? "Shelter report unavailable. Please retry later."
          : "Loading DUSIB shelter report…"}
      </section>
    );
  const all = d.records,
    day = d.dates[d.last],
    reported = all.filter((r) => r.nights[d.last] != null);
  const list = all.filter(
    (r) =>
      (!district || r.district === district) &&
      (!status ||
        (status === "missing"
          ? lastReading(r) < 0
          : status === "current"
            ? lastReading(r) === d.last
            : lastReading(r) >= 0 && lastReading(r) < d.last)) &&
      [r.name, r.district, ns(r.code)]
        .join(" ")
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
  const value = (r: Shelter) =>
    [
      r.name,
      r.district,
      r.capacity,
      r.nights[lastReading(r)] ?? -1,
      lastReading(r),
    ][sort];
  if (sort >= 0)
    list.sort((a, b) => {
      const x = value(a),
        y = value(b);
      return (
        (reverse ? -1 : 1) *
        (typeof x === "number" ? x - Number(y) : x.localeCompare(String(y)))
      );
    });
  const maxPage = Math.max(0, Math.ceil(list.length / 12) - 1),
    current = Math.min(page, maxPage),
    offset = 12 * current;
  const stats = [
    {
      title: "Listed shelters",
      n: all.length,
      sub: "Across Delhi",
      Icon: House,
      c: "blue",
    },
    {
      title: "Listed capacity",
      n: all.reduce((a, r) => a + r.capacity, 0),
      sub: "DUSIB occupancy report",
      Icon: BedDouble,
      c: "violet",
    },
    {
      title:
        reported.length < all.length
          ? "Partial night count"
          : "Reported residents",
      n: reported.reduce((a, r) => a + Number(r.nights[d.last]), 0),
      sub: reported.length + " of " + all.length + " shelters · " + date(day),
      Icon: Users,
      c: "green",
    },
  ];
  function download() {
    const rows = [
      ["NS code", "Shelter", "District", "Listed capacity", ...d!.dates],
      ...list.map((r) => [r.code, r.name, r.district, r.capacity, ...r.nights]),
    ];
    const csv = rows
      .map((row) =>
        row
          .map(
            (v) =>
              '"' +
              String(v ?? "")
                .replace(/^[=+@-]/, "'$&")
                .replaceAll('"', '""') +
              '"',
          )
          .join(","),
      )
      .join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "Delhi-night-shelters-" + day + ".csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  return (
    <>
      <div className="heading">
        <div>
          <h1>Night shelters</h1>
          <p>
            Delhi Urban Shelter Improvement Board ·{" "}
            <a href={d.source} target="_blank" rel="noreferrer">
              View report <ExternalLink size={12} />
            </a>
          </p>
        </div>
        <button onClick={download} disabled={!list.length}>
          <Download />
          Export CSV
        </button>
      </div>
      {(d.refreshFailed ||
        error ||
        Date.now() - Date.parse(d.fetched) > 3600000) && (
        <p className="error">
          Showing the last saved DUSIB report from{" "}
          {new Date(d.fetched).toLocaleString("en-IN", {
            timeZone: "Asia/Kolkata",
          })}{" "}
          IST. Refresh pending.
        </p>
      )}
      <section className="cityStats">
        {stats.map(({ title, n, sub, Icon, c }) => (
          <div className="panel" key={title}>
            <span className={"ico " + c}>
              <Icon />
            </span>
            <div>
              <strong>{title}</strong>
              <div className="num">{fmt(n)}</div>
              <small>{sub}</small>
            </div>
          </div>
        ))}
      </section>
      <section className="panel directory">
        <div className="filters">
          <label>
            <Search />
            <input
              type="search"
              value={q}
              placeholder="Search by shelter or NS code"
              aria-label="Search shelters"
              onChange={(e) => {
                search(e.target.value);
                go(0);
              }}
            />
          </label>
          <select
            aria-label="District"
            value={district}
            onChange={(e) => {
              filter(e.target.value);
              go(0);
            }}
          >
            <option value="">All districts</option>
            {Array.from(new Set(all.map((r) => r.district)))
              .sort()
              .map((area) => (
                <option key={area}>{area}</option>
              ))}
          </select>
          <select
            aria-label="Report status"
            value={status}
            onChange={(e) => {
              byStatus(e.target.value);
              go(0);
            }}
          >
            <option value="">All reports</option>
            <option value="current">Reported {date(day)}</option>
            <option value="older">Earlier report</option>
            <option value="missing">No report</option>
          </select>
        </div>
        <div className="srow thead">
          {columns.map((x, i) => (
            <button
              key={x}
              onClick={() => {
                if (sort === i) flip(!reverse);
                else {
                  order(i);
                  flip(i >= 2);
                }
                go(0);
              }}
            >
              {x}
              <ArrowDownUp />
            </button>
          ))}
        </div>
        {list.slice(offset, offset + 12).map((r) => {
          const idx = lastReading(r),
            n = r.nights[idx],
            pct = r.capacity && n != null ? (n / r.capacity) * 100 : 0;
          return (
            <button
              key={r.code}
              className="srow record"
              onClick={() => {
                select(r);
                dialog.current?.showModal();
              }}
            >
              <div>
                <strong>{r.name}</strong>
                <small>{ns(r.code)}</small>
              </div>
              <span>{r.district}</span>
              <span>{r.capacity || "—"}</span>
              <div className="occupancy">
                {n == null ? (
                  <small>No report</small>
                ) : (
                  <>
                    <span>{n}</span>
                    {!!r.capacity && (
                      <div className="track">
                        <div
                          style={{
                            width: Math.min(pct, 100) + "%",
                            background: pct > 100 ? "#cf6322" : "#5288ee",
                          }}
                        />
                      </div>
                    )}
                  </>
                )}
              </div>
              <span className="last">
                {idx >= 0 ? date(d.dates[idx]) : "—"}
                <ChevronRight />
              </span>
            </button>
          );
        })}
        {!list.length && (
          <div className="pad">
            No shelters match these filters.{" "}
            <button
              className="link"
              onClick={() => {
                search("");
                filter("");
                byStatus("");
                go(0);
              }}
            >
              Clear filters
            </button>
          </div>
        )}
        <div className="spread pager">
          <small>
            {list.length ? offset + 1 : 0}–{Math.min(offset + 12, list.length)}{" "}
            of {list.length} shelters
          </small>
          <div className="row">
            <button
              className="square"
              aria-label="Previous"
              disabled={!current}
              onClick={() => go(current - 1)}
            >
              <ChevronLeft />
            </button>
            {current + 1} / {maxPage + 1}
            <button
              className="square"
              aria-label="Next"
              disabled={current === maxPage}
              onClick={() => go(current + 1)}
            >
              <ChevronRight />
            </button>
          </div>
        </div>
      </section>
      <small>
        Each row shows the latest reported night in the seven-day window.
        Missing reports are excluded from totals. Capacity is listed by DUSIB
        and does not establish bed availability.
      </small>
      <dialog
        ref={dialog}
        className="shelterDialog"
        onClose={() => select(undefined)}
      >
        {selected && (
          <>
            <div className="spread">
              <strong>
                {ns(selected.code)} · {selected.district}
              </strong>
              <button
                className="plain"
                aria-label="Close"
                onClick={() => dialog.current?.close()}
              >
                <X />
              </button>
            </div>
            <h2>{selected.name}</h2>
            <p>Listed capacity · {selected.capacity || "Unavailable"}</p>
            <h3>Night occupancy</h3>
            {d.dates.map((day, i) => (
              <div className="spread" key={day}>
                <span>{date(day, true)}</span>
                <b>{selected.nights[i] ?? "No report"}</b>
              </div>
            ))}
            <a
              className="source"
              href={d.source + "ns-detail.php?nsid=" + selected.code}
              target="_blank"
              rel="noreferrer"
            >
              DUSIB shelter details <ArrowUpRight size={16} />
            </a>
          </>
        )}
      </dialog>
    </>
  );
}
