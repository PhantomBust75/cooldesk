"use client";

import { BaseMap, type MapLib } from "@/components/map/base-map";
import { ApiError } from "@/lib/api/client";
import { fetchAddressSearchStatus, searchAddress } from "@/lib/api/job-plan";
import type { GeocodeResult } from "@/types/job-plan";
import { useQuery } from "@tanstack/react-query";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";

export type Pin = { latitude: number; longitude: number };

const inputStyle: React.CSSProperties = {
  flex: "1 1 200px",
  padding: "8px 10px",
  border: "1px solid #E5E5E5",
  borderRadius: "8px",
  fontSize: "13px",
  backgroundColor: "#fff",
  color: "#171717",
};

const smallButton: React.CSSProperties = {
  padding: "7px 12px",
  borderRadius: "8px",
  border: "1px solid #E5E5E5",
  backgroundColor: "#fff",
  color: "#404040",
  cursor: "pointer",
  fontSize: "13px",
};

export function PinPicker({
  value,
  onChange,
  initialQuery,
}: {
  value: Pin | null;
  onChange: (next: Pin | null) => void;
  initialQuery?: string;
}) {
  const mapRef = useRef<MapLibreMap | null>(null);
  // MapLibre keeps these handlers across renders, so they read the latest onChange through a ref.
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  const emitChange = (next: Pin | null) => onChangeRef.current(next);
  const libRef = useRef<MapLib | null>(null);
  const markerRef = useRef<Marker | null>(null);
  // The search box follows the address field until the user types their own words into it.
  const [ownQuery, setOwnQuery] = useState<string | null>(null);
  const query = ownQuery ?? initialQuery ?? "";
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [searching, setSearching] = useState<boolean>(false);
  const [searchedEmpty, setSearchedEmpty] = useState<boolean>(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  // The map's style loads over the network, so readiness is state: the marker effect must run again then.
  const [mapReady, setMapReady] = useState<boolean>(false);

  const statusQuery = useQuery({
    queryKey: ["address-search-status"],
    queryFn: fetchAddressSearchStatus,
    staleTime: 5 * 60 * 1000,
  });
  const searchAvailable = statusQuery.data?.available === true;

  // The pin follows `value`: placed, moved, or removed from outside as well as by map clicks.
  useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!mapReady || !map || !lib) return;
    if (!value) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }
    if (!markerRef.current) {
      const marker = new lib.Marker({ draggable: true, color: "#0A0A0A" })
        .setLngLat([value.longitude, value.latitude])
        .addTo(map);
      marker.on("dragend", () => {
        const at = marker.getLngLat();
        emitChange({ latitude: Number(at.lat.toFixed(6)), longitude: Number(at.lng.toFixed(6)) });
      });
      markerRef.current = marker;
    } else {
      markerRef.current.setLngLat([value.longitude, value.latitude]);
    }
  });

  const runSearch = async () => {
    const q = query.trim();
    if (q.length < 3 || searching) return;
    setSearching(true);
    setSearchError(null);
    setSearchedEmpty(false);
    try {
      const found = await searchAddress(q);
      setResults(found);
      setSearchedEmpty(found.length === 0);
    } catch (error) {
      setResults([]);
      setSearchError(error instanceof ApiError ? error.message : "Address search is not working right now.");
    } finally {
      setSearching(false);
    }
  };

  const pick = (result: GeocodeResult) => {
    setResults([]);
    onChange({ latitude: result.latitude, longitude: result.longitude });
    mapRef.current?.flyTo({ center: [result.longitude, result.latitude], zoom: 16 });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      {searchAvailable ? (
        <>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <input
              aria-label="Search address"
              value={query}
              onChange={(event) => setOwnQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void runSearch();
                }
              }}
              placeholder="Search the address"
              style={inputStyle}
            />
            <button type="button" onClick={() => void runSearch()} disabled={searching} style={smallButton}>
              {searching ? "Finding..." : "Find"}
            </button>
          </div>
          {searchError ? <div style={{ fontSize: "12px", color: "#991B1B" }}>{searchError}</div> : null}
          {searchedEmpty && !searchError ? (
            <div style={{ fontSize: "12px", color: "#737373" }}>
              No match found. Try a nearby landmark, or click the map to drop the pin.
            </div>
          ) : null}
          {results.map((result, index) => (
            <button
              key={`${result.label}-${index}`}
              type="button"
              onClick={() => pick(result)}
              style={{ ...smallButton, textAlign: "left" }}
            >
              {result.label}
            </button>
          ))}
        </>
      ) : (
        <div style={{ fontSize: "12px", color: "#737373" }}>
          {statusQuery.data?.reason === "monthly_limit"
            ? "Address search is paused until next month, so it stays free. Click the map to drop the pin."
            : "Click the map to drop the pin."}
        </div>
      )}

      <BaseMap
        style={{ height: "280px" }}
        onReady={(map, lib) => {
          mapRef.current = map;
          libRef.current = lib;
          setMapReady(true);
          map.on("click", (event) => {
            emitChange({
              latitude: Number(event.lngLat.lat.toFixed(6)),
              longitude: Number(event.lngLat.lng.toFixed(6)),
            });
          });
          if (value) {
            map.jumpTo({ center: [value.longitude, value.latitude], zoom: 15 });
          }
        }}
      />

      {value ? (
        <div style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "12px", color: "#404040" }}>
          <span>
            Pin: {value.latitude.toFixed(5)}, {value.longitude.toFixed(5)}
          </span>
          <button type="button" onClick={() => onChange(null)} style={{ ...smallButton, padding: "4px 10px" }}>
            Remove pin
          </button>
        </div>
      ) : null}
    </div>
  );
}
