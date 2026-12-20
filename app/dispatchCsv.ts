import type { Plan } from "./types";

export function exportManifest(
  plan: Plan,
  revision: number,
  approved: boolean,
) {
  const status = approved ? "Approved" : "Draft";
  const rows = [
    [
      "Revision",
      "Status",
      "Vehicle",
      "Claimed by",
      "Demand source",
      "Stop",
      "NS code",
      "Shelter",
      "Latitude",
      "Longitude",
      "Blankets",
      "Priority",
      "Minutes from departure",
      "Route km",
      "Route minutes",
    ],
    ...plan.routes.flatMap((route, v) =>
      route.order.map((id, index) => {
        const site = plan.sites[id];
        return [
          revision,
          route.completed.includes(id)
            ? "Delivered"
            : site.held
              ? "HOLD"
              : status,
          route.name,
          route.owner || "",
          site.request ? "Shelter request" : "Estimate",
          index + 1,
          site.code,
          site.name,
          site.lat,
          site.lng,
          route.loads[id],
          site.priority,
          route.arrivals?.[index] ?? "",
          route.km,
          route.minutes,
        ];
      }),
    ),
  ];
  const data = rows
    .map((row) =>
      row
        .map(
          (v) =>
            '"' +
            String(v)
              .replace(/^[=+@-]/, "'$&")
              .replaceAll('"', '""') +
            '"',
        )
        .join(","),
    )
    .join("\r\n");
  const url = URL.createObjectURL(
    new Blob([data], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "Aegis-Delhi-" + status + "-" + revision + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
