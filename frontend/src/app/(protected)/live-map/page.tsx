"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import { RoleGate } from "@/components/auth/role-gate";
import { BaseMap, type MapLib } from "@/components/map/base-map";
import { StatusChip } from "@/components/ui/status-chip";
import { useAuth } from "@/contexts/auth-context";
import { useMobileBreakpoint } from "@/hooks/use-mobile-breakpoint";
import { ApiError } from "@/lib/api/client";
import { fetchLiveLocations, streamLivePositions } from "@/lib/api/locations";
import type { LiveLocations, LivePosition, LiveTechnician, LocationState } from "@/types/locations";

// The app sends a position every 2 minutes, so checking every 30 seconds keeps the map current.
// Technicians on the way to a job also send one every 5 seconds, which arrives over a live stream.
const REFRESH_MS = 30_000;
const RECONNECT_MS = 5_000;
// A little under the 5 seconds between live positions, so a moving marker glides without stopping.
const GLIDE_MS = 4_500;
// A technician counts as moving while live positions keep coming; a few missed ones are allowed for.
const MOVING_FOR_MS = 20_000;

const STATE_STYLE: Record<LocationState, { label: string; color: string; bg: string }> = {
  current: { label: "Live", color: "#15803D", bg: "#DCFCE7" },
  stale: { label: "Stale", color: "#B45309", bg: "#FEF3C7" },
  not_reporting: { label: "Not reporting", color: "#B91C1C", bg: "#FEE2E2" },
};

function initials(name: string): string {
  return name.trim().split(/\s+/).map((p) => p[0] ?? "").join("").toUpperCase().slice(0, 2);
}

function ageText(recordedAt: string, now: string): string {
  const minutes = Math.max(0, Math.round((new Date(now).getTime() - new Date(recordedAt).getTime()) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min ago`;
}

function markerElement(tech: LiveTechnician): HTMLDivElement {
  const el = document.createElement("div");
  el.setAttribute("aria-label", tech.name);
  Object.assign(el.style, {
    width: "34px",
    height: "34px",
    borderRadius: "9999px",
    border: "3px solid #fff",
    boxShadow: "0 1px 4px rgba(0,0,0,0.35)",
    color: "#fff",
    fontSize: "12px",
    fontWeight: "600",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
  });
  // Painted under the initials, and grows out from behind the circle while the technician is moving.
  const ring = document.createElement("div");
  ring.dataset.ring = "";
  Object.assign(ring.style, {
    position: "absolute",
    inset: "-3px",
    borderRadius: "9999px",
    zIndex: "-1",
    pointerEvents: "none",
    display: "none",
  });
  const label = document.createElement("span");
  label.dataset.label = "";
  el.append(ring, label);
  return el;
}

function paintMarker(el: HTMLElement, tech: LiveTechnician, moving: boolean): void {
  const label = el.querySelector<HTMLElement>("[data-label]");
  if (label) label.textContent = initials(tech.name);
  // A position that is no longer reported is shown in grey: it is where they were, not where they are.
  const color = tech.state === "not_reporting" ? "#737373" : STATE_STYLE[tech.state].color;
  el.style.backgroundColor = color;

  const ring = el.querySelector<HTMLElement>("[data-ring]");
  if (!ring) return;
  ring.style.backgroundColor = color;
  if (!moving) {
    ring.getAnimations().forEach((a) => a.cancel());
    ring.style.display = "none";
    return;
  }
  ring.style.display = "block";
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    Object.assign(ring.style, { transform: "scale(1.6)", opacity: "0.3" });
  } else if (ring.getAnimations().length === 0) {
    ring.animate(
      [
        { transform: "scale(1)", opacity: 0.55 },
        { transform: "scale(2.4)", opacity: 0 },
      ],
      { duration: 1_600, iterations: Infinity, easing: "ease-out" },
    );
  }
}

function popupContent(tech: LiveTechnician, now: string): HTMLElement {
  const box = document.createElement("div");
  box.style.fontSize = "13px";
  const name = document.createElement("div");
  name.style.fontWeight = "600";
  name.textContent = tech.name;
  const seen = document.createElement("div");
  seen.style.color = "#737373";
  seen.textContent = tech.location ? `Updated ${ageText(tech.location.recordedAt, now)}` : "";
  const job = document.createElement("div");
  job.style.marginTop = "4px";
  job.textContent = tech.currentJob ? `Job: ${tech.currentJob.customerName ?? "Customer"}` : "No job right now";
  box.append(name, seen, job);
  return box;
}

// Puts a live position into the map's data; a technician not on the list yet means a fresh look is needed.
function withPosition(data: LiveLocations, position: LivePosition): LiveLocations | null {
  const known = data.technicians.some((t) => t.technicianId === position.technicianId);
  if (!known) return null;
  return {
    ...data,
    technicians: data.technicians.map((t) =>
      t.technicianId === position.technicianId
        ? {
            ...t,
            state: "current",
            location: { latitude: position.latitude, longitude: position.longitude, recordedAt: position.recordedAt },
          }
        : t,
    ),
  };
}

function glide(marker: Marker, to: [number, number], frames: Map<Marker, number>): void {
  const from = marker.getLngLat();
  const previous = frames.get(marker);
  if (previous !== undefined) cancelAnimationFrame(previous);
  if (from.lng === to[0] && from.lat === to[1]) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    marker.setLngLat(to);
    return;
  }
  const start = performance.now();
  const step = (now: number) => {
    const k = Math.min(1, (now - start) / GLIDE_MS);
    marker.setLngLat([from.lng + (to[0] - from.lng) * k, from.lat + (to[1] - from.lat) * k]);
    if (k < 1) frames.set(marker, requestAnimationFrame(step));
    else frames.delete(marker);
  };
  frames.set(marker, requestAnimationFrame(step));
}

function StateBadge({ state }: { state: LocationState }) {
  const s = STATE_STYLE[state];
  return (
    <span
      style={{
        backgroundColor: s.bg,
        color: s.color,
        padding: "2px 8px",
        borderRadius: "9999px",
        fontSize: "12px",
        fontWeight: 500,
        whiteSpace: "nowrap",
      }}
    >
      {s.label}
    </span>
  );
}

export default function LiveMapPage() {
  const isMobile = useMobileBreakpoint();
  const { hasRole } = useAuth();
  const canView = hasRole(["owner", "office_staff"]);
  const queryClient = useQueryClient();
  const frames = useRef<Map<Marker, number>>(new Map());
  const [map, setMap] = useState<{ map: MapLibreMap; lib: MapLib } | null>(null);
  const markers = useRef<Map<string, Marker>>(new Map());
  const lastLiveAt = useRef<Map<string, number>>(new Map());
  const hasFitted = useRef<boolean>(false);

  const liveQuery = useQuery({
    queryKey: ["live-locations"],
    queryFn: fetchLiveLocations,
    refetchInterval: REFRESH_MS,
    refetchIntervalInBackground: true,
    enabled: canView,
  });
  const data = liveQuery.data;

  // Live positions while technicians are on the way; reconnects after a drop, stops if refused.
  useEffect(() => {
    if (!canView) return;
    const controller = new AbortController();
    const onPosition = (position: LivePosition) => {
      lastLiveAt.current.set(position.technicianId, Date.now());
      const current = queryClient.getQueryData<LiveLocations>(["live-locations"]);
      const next = current ? withPosition(current, position) : null;
      if (next) queryClient.setQueryData(["live-locations"], next);
      else void queryClient.invalidateQueries({ queryKey: ["live-locations"] });
    };
    void (async () => {
      while (!controller.signal.aborted) {
        try {
          await streamLivePositions(onPosition, controller.signal);
        } catch (error) {
          if (error instanceof ApiError && (error.status === 401 || error.status === 403)) return;
        }
        await new Promise((resolve) => setTimeout(resolve, RECONNECT_MS));
      }
    })();
    return () => controller.abort();
  }, [canView, queryClient]);

  useEffect(() => {
    if (!map || !data) return;
    const seen = new Set<string>();
    for (const tech of data.technicians) {
      if (!tech.location) continue;
      seen.add(tech.technicianId);
      const lngLat: [number, number] = [tech.location.longitude, tech.location.latitude];
      let marker = markers.current.get(tech.technicianId);
      if (!marker) {
        marker = new map.lib.Marker({ element: markerElement(tech) })
          .setLngLat(lngLat)
          .setPopup(new map.lib.Popup({ offset: 20, closeButton: false }))
          .addTo(map.map);
        markers.current.set(tech.technicianId, marker);
      }
      glide(marker, lngLat, frames.current);
      const moving = Date.now() - (lastLiveAt.current.get(tech.technicianId) ?? 0) < MOVING_FOR_MS;
      paintMarker(marker.getElement(), tech, moving);
      marker.getPopup()?.setDOMContent(popupContent(tech, data.generatedAt));
    }
    for (const [id, marker] of markers.current) {
      if (!seen.has(id)) {
        cancelAnimationFrame(frames.current.get(marker) ?? 0);
        frames.current.delete(marker);
        marker.remove();
        markers.current.delete(id);
      }
    }

    // Frame everyone once; later refreshes leave the view where the user put it.
    const located = data.technicians.filter((t) => t.location);
    if (!hasFitted.current && located.length > 0) {
      hasFitted.current = true;
      const bounds = new map.lib.LngLatBounds();
      located.forEach((t) => t.location && bounds.extend([t.location.longitude, t.location.latitude]));
      map.map.fitBounds(bounds, { padding: 60, maxZoom: 14, duration: 0 });
    }
  }, [map, data]);

  function focus(tech: LiveTechnician) {
    if (!map || !tech.location) return;
    map.map.flyTo({ center: [tech.location.longitude, tech.location.latitude], zoom: 15 });
    const marker = markers.current.get(tech.technicianId);
    if (marker && !marker.getPopup()?.isOpen()) marker.togglePopup();
  }

  const technicians = data?.technicians ?? [];

  return (
    <RoleGate allowedRoles={["owner", "office_staff"]}>
      <section style={{ padding: isMobile ? "16px" : "24px" }}>
        <div style={{ marginBottom: "20px" }}>
          <h1 style={{ fontSize: "36px", fontWeight: 600, color: "#0A0A0A", margin: 0, letterSpacing: "-0.02em", lineHeight: 1.1 }}>
            Live map
          </h1>
          <p style={{ fontSize: "13px", color: "#737373", margin: "4px 0 0" }}>
            {data
              ? `${technicians.length} on shift · moves live while a technician is on the way to a job, otherwise every 2 minutes`
              : liveQuery.isError
                ? "Could not load technician locations. Retrying…"
                : "Loading…"}
          </p>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: isMobile ? "1fr" : "minmax(0, 1fr) 320px",
            gap: "16px",
            alignItems: "start",
          }}
        >
          <BaseMap
            onReady={(m, lib) => setMap({ map: m, lib })}
            style={{ height: isMobile ? "60vh" : "calc(100vh - 170px)", minHeight: "420px" }}
          />

          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            {data && technicians.length === 0 ? (
              <p style={{ fontSize: "13px", color: "#737373", margin: 0, lineHeight: 1.5 }}>
                Nobody is on shift right now. Technicians appear here when they tap Start shift in the app.
              </p>
            ) : null}
            {technicians.map((tech) => (
              <div
                key={tech.technicianId}
                style={{ border: "1px solid #E5E5E5", borderRadius: "10px", padding: "12px", backgroundColor: "#fff" }}
              >
                <button
                  type="button"
                  onClick={() => focus(tech)}
                  disabled={!tech.location}
                  style={{
                    all: "unset",
                    display: "block",
                    width: "100%",
                    cursor: tech.location ? "pointer" : "default",
                  }}
                  aria-label={tech.location ? `Show ${tech.name} on the map` : tech.name}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                    <span style={{ fontSize: "14px", fontWeight: 600, color: "#171717" }}>{tech.name}</span>
                    <StateBadge state={tech.state} />
                  </div>
                  <div style={{ fontSize: "12px", color: "#737373", marginTop: "2px" }}>
                    {tech.location && data
                      ? `Updated ${ageText(tech.location.recordedAt, data.generatedAt)}`
                      : "No location received this shift"}
                  </div>
                </button>
                {tech.currentJob ? (
                  <Link
                    href={`/jobs/${tech.currentJob.id}`}
                    style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", marginTop: "10px", textDecoration: "none" }}
                  >
                    <span style={{ fontSize: "13px", color: "#404040", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {tech.currentJob.customerName ?? "Customer"}
                    </span>
                    <StatusChip status={tech.currentJob.status} />
                  </Link>
                ) : (
                  <div style={{ fontSize: "13px", color: "#A3A3A3", marginTop: "10px" }}>No job right now</div>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>
    </RoleGate>
  );
}
