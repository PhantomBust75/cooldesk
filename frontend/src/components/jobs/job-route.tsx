"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import { BaseMap, type MapLib } from "@/components/map/base-map";
import { fetchJobRoute } from "@/lib/api/locations";
import { formatShortDateTime } from "@/lib/format-date";
import type { JobRoute } from "@/types/locations";

const messageStyle = { fontSize: "13px", color: "#737373", padding: "16px 0", margin: 0 } as const;
const TRIP_COLORS = ["#2563EB", "#7C3AED", "#DB2777", "#0891B2"];

function dot(color: string, size: number): HTMLDivElement {
  const el = document.createElement("div");
  Object.assign(el.style, {
    width: `${size}px`,
    height: `${size}px`,
    borderRadius: "9999px",
    backgroundColor: color,
    border: "3px solid #fff",
    boxShadow: "0 1px 4px rgba(0,0,0,0.35)",
  });
  return el;
}

function minutesBetween(from: string, to: string): number {
  return Math.round((new Date(to).getTime() - new Date(from).getTime()) / 60_000);
}

// Draws the route and returns a function that removes it, so a refreshed route replaces the old one.
function drawRoute(map: MapLibreMap, lib: MapLib, route: JobRoute): () => void {
  const bounds = new lib.LngLatBounds();
  const markers: Marker[] = [];
  const ids: string[] = [];
  route.trips.forEach((trip, i) => {
    const coordinates = trip.points.map((p): [number, number] => [p.longitude, p.latitude]);
    if (coordinates.length === 0) return;
    const color = TRIP_COLORS[i % TRIP_COLORS.length];
    ids.push(`trip-${i}`);
    map.addSource(`trip-${i}`, {
      type: "geojson",
      data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } },
    });
    map.addLayer({
      id: `trip-${i}`,
      type: "line",
      source: `trip-${i}`,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": color, "line-width": 4 },
    });
    markers.push(new lib.Marker({ element: dot(color, 14) })
      .setLngLat(coordinates[0])
      .setPopup(new lib.Popup({ offset: 12, closeButton: false }).setText(`On the way · ${formatShortDateTime(trip.startedAt)}`))
      .addTo(map));
    if (trip.arrivedAt) {
      markers.push(new lib.Marker({ element: dot("#16A34A", 16) })
        .setLngLat(coordinates[coordinates.length - 1])
        .setPopup(new lib.Popup({ offset: 12, closeButton: false }).setText(`Arrived · ${formatShortDateTime(trip.arrivedAt)}`))
        .addTo(map));
    }
    coordinates.forEach((c) => bounds.extend(c));
  });
  if (route.pin) {
    const pin: [number, number] = [route.pin.longitude, route.pin.latitude];
    markers.push(new lib.Marker({ color: "#DC2626" })
      .setLngLat(pin)
      .setPopup(new lib.Popup({ offset: 24, closeButton: false }).setText("Job location"))
      .addTo(map));
    bounds.extend(pin);
  }
  if (!bounds.isEmpty()) {
    map.fitBounds(bounds, { padding: 50, maxZoom: 15, duration: 0 });
  }
  return () => {
    markers.forEach((m) => m.remove());
    ids.forEach((id) => {
      map.removeLayer(id);
      map.removeSource(id);
    });
  };
}

export function JobRoutePanel({ jobId }: { jobId: string }) {
  const [map, setMap] = useState<{ map: MapLibreMap; lib: MapLib } | null>(null);
  const routeQuery = useQuery({
    queryKey: ["job-route", jobId],
    queryFn: () => fetchJobRoute(jobId),
  });
  const route = routeQuery.data;

  useEffect(() => {
    if (map && route) return drawRoute(map.map, map.lib, route);
  }, [map, route]);

  if (routeQuery.isLoading) return <p style={messageStyle}>Loading route…</p>;
  if (routeQuery.isError || !route) return <p style={messageStyle}>Could not load the route. Try again in a moment.</p>;
  if (route.trips.length === 0) {
    return <p style={messageStyle}>The route appears here once the technician taps On the way in the app.</p>;
  }

  return (
    <div style={{ padding: "8px 0" }}>
      <BaseMap onReady={(m, lib) => setMap({ map: m, lib })} style={{ height: "380px" }} />
      <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "16px" }}>
        {route.trips.map((trip, i) => (
          <div
            key={trip.startedAt}
            style={{ display: "flex", gap: "10px", alignItems: "flex-start", fontSize: "13px", color: "#404040" }}
          >
            <span
              aria-hidden="true"
              style={{
                width: "10px",
                height: "10px",
                borderRadius: "9999px",
                marginTop: "4px",
                flexShrink: 0,
                backgroundColor: TRIP_COLORS[i % TRIP_COLORS.length],
              }}
            />
            <div>
              <div style={{ fontWeight: 500, color: "#171717" }}>{trip.technicianName}</div>
              <div>
                On the way {formatShortDateTime(trip.startedAt)}
                {trip.arrivedAt
                  ? ` → Arrived ${formatShortDateTime(trip.arrivedAt)} (${minutesBetween(trip.startedAt, trip.arrivedAt)} min)`
                  : " → still on the way"}
              </div>
              {trip.points.length < 2 ? (
                <div style={{ color: "#737373" }}>
                  No location points were recorded for this trip, or they are older than the history the owner keeps.
                </div>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
