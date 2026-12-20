"use client";
import L from "leaflet";
import { useEffect, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  House,
  Warehouse,
  Plus,
  Minus,
  LocateFixed,
  Layers,
  Maximize,
  Minimize,
} from "lucide-react";
import type { Plan } from "./types";
export default function Network({
  p,
  select,
  depot,
}: {
  p: Plan;
  depot: [number, number] | null;
  select: (n: number) => void;
}) {
  const root = useRef<HTMLDivElement>(null),
    map = useRef<L.Map | null>(null);
  const [full, expand] = useState(false),
    [paths, show] = useState(true),
    [vehicle, filter] = useState("");
  const selected = p.routes.find((r) => r.total && r.name === vehicle);
  const visible = (i: number) => !selected || !!selected.loads[i];
  function fit() {
    const points: L.LatLngTuple[] = [
      ...(depot ? [depot] : []),
      ...p.sites
        .filter((s, i) => s.lat != null && visible(i))
        .map((s) => [s.lat, s.lng] as L.LatLngTuple),
    ];
    if (!points.length) {
      map.current?.setView([28.62, 77.22], 10);
      return;
    }
    map.current?.fitBounds(selected?.line.length ? selected.line : points, {
      maxZoom: 15,
      animate: false,
      paddingTopLeft: [54, 53],
      paddingBottomRight: [54, 74],
    });
  }
  useEffect(() => {
    const m = (map.current = L.map(root.current!, {
      zoomControl: false,
      zoomAnimation: false,
      fadeAnimation: false,
      markerZoomAnimation: false,
      zoomSnap: 0.1,
      scrollWheelZoom: false,
      minZoom: 8,
      maxZoom: 17,
    }));
    m.attributionControl.setPrefix(false);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      subdomains: "abcd",
      attribution:
        '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(m);
    if (paths)
      p.routes.forEach((r, index) => {
        if (!r.total || (selected && selected !== r)) return;
        const tooltip = document.createElement("span");
        tooltip.textContent =
          r.name + " · " + r.total + " blankets · " + r.km + " km";
        L.polyline(r.line, { color: "white", weight: 7 }).addTo(m);
        L.polyline(r.line, {
          color: r.done
            ? "#109b78"
            : [
                "#3266ef",
                "#843ebc",
                "#cc5316",
                "#047486",
                "#c1326a",
                "#4649a0",
              ][index % 6],
          weight: 4,
          dashArray: "7 7",
          className: r.done ? "" : "routeLine",
        })
          .bindTooltip(tooltip, { sticky: true })
          .addTo(m);
      });
    function pin(x: number, y: number, name: string, level: string, i: number) {
      let icon = L.divIcon({
        className: "marker " + level,
        iconSize: [34, 34],
        html: renderToStaticMarkup(
          i < 0 ? (
            <Warehouse size={19} />
          ) : (
            <House size={18} strokeWidth={2.5} />
          ),
        ),
      });
      const label = document.createElement("span");
      label.textContent = name;
      L.marker([x, y], { icon, title: name })
        .bindTooltip(label, { direction: "top", offset: [0, -17] })
        .on("click", () => select(i))
        .addTo(m);
    }
    p.sites.forEach((s, i) => {
      if (!visible(i) || s.lat == null || s.lng == null) return;
      const label = document.createElement("span");
      label.textContent =
        "NS " +
        s.code +
        " · " +
        s.name +
        " · " +
        (selected
          ? "Stop " +
            (selected.order.indexOf(i) + 1) +
            " · " +
            selected.loads[i] +
            " blankets"
          : s.blocked || s.allocated + " assigned");
      const color = s.blocked ? "#8091a7" : s.allocated ? "#00987b" : "#2767ed";
      L.circleMarker([s.lat, s.lng], {
        radius: s.allocated ? 6 : 4,
        color: "#ffffff",
        fillColor: color,
        weight: 1.4,
        fillOpacity: 0.95,
      })
        .bindTooltip(label)
        .on("click", () => select(i))
        .addTo(m);
    });
    if (depot) pin(depot[0], depot[1], "Depot", "depot", -1);
    let obs = new ResizeObserver(() => {
      if (map.current !== m) return;
      m.invalidateSize({ animate: false, pan: false });
      fit();
    });
    obs.observe(root.current!);
    fit();
    return () => {
      obs.disconnect();
      m.stop();
      m.remove();
      map.current = null;
    };
  }, [p, paths, vehicle]);
  useEffect(() => {
    function esc(e: KeyboardEvent) {
      if (e.key === "Escape") expand(false);
    }
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  return (
    <section className={"panel map " + (full ? "full" : "")}>
      <div className="panelhead">
        <h3>Distribution map</h3>
        <div className="row">
          <button className="mini" onClick={() => show(!paths)}>
            <Layers />
            {paths ? "Hide routes" : "Show routes"}
          </button>
          <button
            aria-label="Expand map"
            className="square"
            onClick={() => expand(!full)}
          >
            {full ? <Minimize /> : <Maximize />}
          </button>
        </div>
      </div>
      <div className="mapbody">
        <div ref={root} className="canvas" />
        {p.total > 0 && (
          <select
            className="routeFilter"
            aria-label="Map vehicle"
            value={selected?.name || ""}
            onChange={(e) => {
              filter(e.target.value);
              show(true);
            }}
          >
            <option value="">All vehicles</option>
            {p.routes
              .filter((r) => r.total)
              .map((r) => (
                <option key={r.name} value={r.name}>
                  {r.name} · {r.order.length} stops
                </option>
              ))}
          </select>
        )}
        <div className="zoom">
          <button aria-label="Zoom in" onClick={() => map.current?.zoomIn()}>
            <Plus />
          </button>
          <button aria-label="Zoom out" onClick={() => map.current?.zoomOut()}>
            <Minus />
          </button>
          <button aria-label="Recenter" onClick={fit}>
            <LocateFixed />
          </button>
        </div>
        <div className="legend">
          {["Depot", "Eligible", "Assigned", "Review"].map((x) => (
            <span key={x}>
              <i className={x.toLowerCase()} />
              {x}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
