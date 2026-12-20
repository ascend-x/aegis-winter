"use client";
import L from "leaflet";
import { useEffect, useRef } from "react";
export default function PinMap({
  lat,
  lng,
  onPick,
}: {
  lat: number | null;
  lng: number | null;
  onPick: (x: number, y: number) => void;
}) {
  const root = useRef<HTMLDivElement>(null),
    map = useRef<L.Map | null>(null),
    marker = useRef<L.CircleMarker | null>(null);
  useEffect(() => {
    const m = (map.current = L.map(root.current!).setView(
      [lat ?? 28.64, lng ?? 77.21],
      lat ? 14 : 10,
    ));
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution:
        '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(m);
    m.on("click", (e) => onPick(e.latlng.lat, e.latlng.lng));
    const o = new ResizeObserver(() => m.invalidateSize());
    o.observe(root.current!);
    return () => {
      o.disconnect();
      m.remove();
    };
  }, []);
  useEffect(() => {
    marker.current?.remove();
    if (map.current && lat && lng) {
      marker.current = L.circleMarker([lat, lng], {
        radius: 8,
        color: "white",
        fillColor: "#215ae3",
        fillOpacity: 1,
      }).addTo(map.current);
      map.current.panTo([lat, lng]);
    }
  }, [lat, lng]);
  return <div className="pinmap" ref={root} />;
}
