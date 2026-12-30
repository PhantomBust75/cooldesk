"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useEffectEvent, useRef, type CSSProperties } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";

export type MapLib = typeof import("maplibre-gl");

// Free OpenStreetMap tiles from OpenFreeMap: no account, no key, no usage limit.
const MAP_STYLE = "https://tiles.openfreemap.org/styles/positron";
const KARACHI: [number, number] = [67.0011, 24.8607];

type BaseMapProps = {
  onReady: (map: MapLibreMap, lib: MapLib) => void;
  style?: CSSProperties;
};

// The map library touches the browser window when it loads, so it is imported only in the browser.
export function BaseMap({ onReady, style }: BaseMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const handleReady = useEffectEvent(onReady);

  useEffect(() => {
    let map: MapLibreMap | null = null;
    let cancelled = false;
    void import("maplibre-gl").then((lib) => {
      if (cancelled || !container.current) return;
      // Bundlers move MapLibre's files, so its background worker is copied to public/ before
      // dev and build (see package.json) and loaded from there.
      lib.setWorkerUrl(`/maplibre-gl-worker.mjs?v=${lib.getVersion()}`);
      map = new lib.Map({ container: container.current, style: MAP_STYLE, center: KARACHI, zoom: 10 });
      map.addControl(new lib.NavigationControl({ showCompass: false }), "top-right");
      const loaded = map;
      loaded.on("load", () => handleReady(loaded, lib));
    });
    return () => {
      cancelled = true;
      map?.remove();
    };
  }, []);

  return (
    <div
      ref={container}
      style={{ width: "100%", borderRadius: "12px", overflow: "hidden", border: "1px solid #E5E5E5", ...style }}
    />
  );
}
