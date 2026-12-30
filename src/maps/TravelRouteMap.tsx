import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import type { GeoJSONSource, StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Feature, FeatureCollection, LineString } from "geojson";
import { Layers, Maximize2, Minus, Plus, Route, WifiOff } from "lucide-react";
import type { TravelDestination } from "@/types/v2";

export interface TravelRouteMapProps {
  destinations: TravelDestination[];
  selectedDestinationId?: number | null;
  onSelectDestination?: (id: number) => void;
  lowPowerMode?: boolean;
}

type BasemapTier = "openfreemap" | "carto" | "offline";

const PRIMARY_BASEMAP_STYLE = "https://tiles.openfreemap.org/styles/dark";
const FALLBACK_CARTO_STYLE =
  "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

const ROUTE_SOURCE_ID = "travel-route-line-source";
const ROUTE_GLOW_LAYER_ID = "travel-route-line-glow";
const ROUTE_LINE_LAYER_ID = "travel-route-line-layer";

const DEFAULT_CENTER: [number, number] = [108.9, 34.2];
const DEFAULT_ZOOM = 3;
const SINGLE_STOP_ZOOM = 7.2;
const MIN_MAP_ZOOM = 1.5;
const MAX_MAP_ZOOM = 14;
const STYLE_LOAD_TIMEOUT_MS = 8500;
const MAX_BASEMAP_TILE_ERRORS_BEFORE_FALLBACK = 6;

function buildOfflineGraticuleGeoJson(): FeatureCollection<LineString> {
  const features: Array<Feature<LineString>> = [];

  for (let lat = -75; lat <= 75; lat += 15) {
    features.push({
      type: "Feature",
      properties: { major: lat === 0 },
      geometry: {
        type: "LineString",
        coordinates: [
          [-180, lat],
          [180, lat],
        ],
      },
    });
  }

  for (let lon = -180; lon <= 180; lon += 15) {
    features.push({
      type: "Feature",
      properties: { major: lon === 0 },
      geometry: {
        type: "LineString",
        coordinates: [
          [lon, -85],
          [lon, 85],
        ],
      },
    });
  }

  return {
    type: "FeatureCollection",
    features,
  };
}

const OFFLINE_DARK_STYLE: StyleSpecification = {
  version: 8,
  name: "Travel Offline Dark Grid",
  sources: {
    "offline-graticule": {
      type: "geojson",
      data: buildOfflineGraticuleGeoJson(),
    },
  },
  layers: [
    {
      id: "offline-dark-bg",
      type: "background",
      paint: {
        "background-color": "#0b1324",
      },
    },
    {
      id: "offline-grid-minor",
      type: "line",
      source: "offline-graticule",
      filter: ["==", ["get", "major"], false],
      paint: {
        "line-color": "rgba(148, 163, 184, 0.16)",
        "line-width": 1,
        "line-dasharray": [3, 3],
      },
    },
    {
      id: "offline-grid-major",
      type: "line",
      source: "offline-graticule",
      filter: ["==", ["get", "major"], true],
      paint: {
        "line-color": "rgba(56, 189, 248, 0.28)",
        "line-width": 1.25,
      },
    },
  ],
};

function hasValidCoordinates(dest: TravelDestination): boolean {
  return (
    Number.isFinite(dest.latitude) &&
    Number.isFinite(dest.longitude) &&
    dest.latitude >= -90 &&
    dest.latitude <= 90 &&
    dest.longitude >= -180 &&
    dest.longitude <= 180
  );
}

function buildRouteGeoJson(
  destinations: TravelDestination[]
): FeatureCollection<LineString> {
  const valid = destinations.filter(hasValidCoordinates);
  if (valid.length < 2) {
    return { type: "FeatureCollection", features: [] };
  }

  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { stopCount: valid.length },
        geometry: {
          type: "LineString",
          coordinates: valid.map((d) => [d.longitude, d.latitude]),
        },
      },
    ],
  };
}

function getScorePalette(score: number | undefined): {
  bg: string;
  border: string;
  text: string;
  glow: string;
} {
  if (score === undefined || !Number.isFinite(score)) {
    return {
      bg: "rgba(148, 163, 184, 0.22)",
      border: "rgba(148, 163, 184, 0.45)",
      text: "#e2e8f0",
      glow: "rgba(56, 189, 248, 0.72)",
    };
  }
  if (score >= 80) {
    return {
      bg: "rgba(16, 185, 129, 0.28)",
      border: "rgba(52, 211, 153, 0.58)",
      text: "#a7f3d0",
      glow: "rgba(52, 211, 153, 0.85)",
    };
  }
  if (score >= 65) {
    return {
      bg: "rgba(14, 165, 233, 0.28)",
      border: "rgba(56, 189, 248, 0.58)",
      text: "#bae6fd",
      glow: "rgba(56, 189, 248, 0.88)",
    };
  }
  if (score >= 50) {
    return {
      bg: "rgba(245, 158, 11, 0.28)",
      border: "rgba(251, 191, 36, 0.58)",
      text: "#fde68a",
      glow: "rgba(251, 191, 36, 0.85)",
    };
  }
  return {
    bg: "rgba(244, 63, 94, 0.28)",
    border: "rgba(251, 113, 133, 0.58)",
    text: "#fecdd3",
    glow: "rgba(251, 113, 133, 0.85)",
  };
}

function createDestinationMarkerElement(
  dest: TravelDestination,
  orderNumber: number,
  isSelected: boolean,
  lowPowerMode: boolean,
  onSelect?: (id: number) => void
): HTMLDivElement {
  const score = dest.weather?.weatherScore;
  const palette = getScorePalette(score);

  const root = document.createElement("div");
  root.className = isSelected
    ? "travel-route-marker travel-route-marker--selected"
    : "travel-route-marker";
  root.setAttribute("role", "button");
  root.setAttribute("tabindex", "0");
  root.setAttribute(
    "aria-label",
    `第 ${orderNumber} 站 ${dest.cityName}${
      score !== undefined ? `，天气评分 ${score} 分` : ""
    }`
  );
  root.style.zIndex = isSelected ? "25" : "10";

  // Floating glass label card above marker
  const label = document.createElement("div");
  label.className = isSelected
    ? "travel-route-marker-label travel-route-marker-label--selected"
    : "travel-route-marker-label";

  const citySpan = document.createElement("span");
  citySpan.className = "travel-route-marker-city";
  citySpan.textContent = dest.cityName;
  label.appendChild(citySpan);

  if (score !== undefined && Number.isFinite(score)) {
    const scoreBadge = document.createElement("span");
    scoreBadge.className = "travel-route-marker-score";
    scoreBadge.textContent = `${Math.round(score)}分`;
    scoreBadge.style.background = palette.bg;
    scoreBadge.style.borderColor = palette.border;
    scoreBadge.style.color = palette.text;
    label.appendChild(scoreBadge);
  }

  if (dest.weather?.isClimateEstimate) {
    const climateDot = document.createElement("span");
    climateDot.className = "travel-route-marker-climate-dot";
    climateDot.title = "历史气候统计参考";
    label.appendChild(climateDot);
  }

  root.appendChild(label);

  // Glowing pulse ring (active when selected or subtle when normal)
  const pulse = document.createElement("span");
  pulse.className = lowPowerMode
    ? "travel-route-marker-pulse travel-route-marker-pulse--static"
    : isSelected
      ? "travel-route-marker-pulse travel-route-marker-pulse--selected"
      : "travel-route-marker-pulse";
  root.appendChild(pulse);

  // Numbered circular glowing pin
  const pin = document.createElement("span");
  pin.className = isSelected
    ? "travel-route-marker-pin travel-route-marker-pin--selected"
    : "travel-route-marker-pin";
  pin.textContent = String(orderNumber);
  if (!isSelected) {
    pin.style.boxShadow = `0 0 14px ${palette.glow}, 0 4px 12px rgba(0, 0, 0, 0.45)`;
  }
  root.appendChild(pin);

  const handleActivate = (e: Event) => {
    e.stopPropagation();
    onSelect?.(dest.id);
  };

  root.addEventListener("click", handleActivate);
  root.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      handleActivate(e);
    }
  });

  return root;
}

function fitMapToDestinations(
  map: maplibregl.Map,
  destinations: TravelDestination[],
  lowPowerMode: boolean
) {
  const valid = destinations.filter(hasValidCoordinates);
  if (valid.length === 0) {
    if (lowPowerMode) {
      map.jumpTo({ center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM });
    } else {
      map.flyTo({
        center: DEFAULT_CENTER,
        zoom: DEFAULT_ZOOM,
        duration: 650,
        essential: true,
      });
    }
    return;
  }

  if (valid.length === 1) {
    const target: [number, number] = [valid[0].longitude, valid[0].latitude];
    if (lowPowerMode) {
      map.jumpTo({ center: target, zoom: SINGLE_STOP_ZOOM });
    } else {
      map.flyTo({
        center: target,
        zoom: SINGLE_STOP_ZOOM,
        duration: 750,
        essential: true,
      });
    }
    return;
  }

  const bounds = new maplibregl.LngLatBounds();
  for (const dest of valid) {
    bounds.extend([dest.longitude, dest.latitude]);
  }

  const sw = bounds.getSouthWest();
  const ne = bounds.getNorthEast();
  const spanTooSmall =
    Math.abs(ne.lng - sw.lng) < 0.02 && Math.abs(ne.lat - sw.lat) < 0.02;

  if (spanTooSmall) {
    const center: [number, number] = [valid[0].longitude, valid[0].latitude];
    if (lowPowerMode) {
      map.jumpTo({ center, zoom: SINGLE_STOP_ZOOM });
    } else {
      map.flyTo({
        center,
        zoom: SINGLE_STOP_ZOOM,
        duration: 750,
        essential: true,
      });
    }
    return;
  }

  map.fitBounds(bounds, {
    padding: { top: 76, bottom: 56, left: 68, right: 68 },
    maxZoom: 9.2,
    duration: lowPowerMode ? 0 : 820,
    essential: true,
  });
}

export function TravelRouteMap({
  destinations,
  selectedDestinationId = null,
  onSelectDestination,
  lowPowerMode = false,
}: TravelRouteMapProps) {
  const orderedDestinations = useMemo(
    () =>
      [...destinations].sort(
        (a, b) => a.sortOrder - b.sortOrder || a.id - b.id
      ),
    [destinations]
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);

  const basemapTierRef = useRef<BasemapTier>("openfreemap");
  const styleReadyRef = useRef<boolean>(false);
  const basemapTileErrorCountRef = useRef<number>(0);
  const fallbackTimerRef = useRef<number | null>(null);

  const orderedRef = useRef<TravelDestination[]>(orderedDestinations);
  const selectedIdRef = useRef<number | null>(selectedDestinationId);
  const onSelectRef = useRef<((id: number) => void) | undefined>(
    onSelectDestination
  );
  const lowPowerModeRef = useRef<boolean>(lowPowerMode);
  const lastCoordsSignatureRef = useRef<string>("");
  const lastPanSelectedIdRef = useRef<number | null>(null);

  orderedRef.current = orderedDestinations;
  selectedIdRef.current = selectedDestinationId;
  onSelectRef.current = onSelectDestination;
  lowPowerModeRef.current = lowPowerMode;

  const [basemapTier, setBasemapTier] = useState<BasemapTier>("openfreemap");
  const [currentZoom, setCurrentZoom] = useState<number>(DEFAULT_ZOOM);
  const [mapInitError, setMapInitError] = useState<string | null>(null);

  const coordsSignature = useMemo(
    () =>
      orderedDestinations
        .filter(hasValidCoordinates)
        .map(
          (d) =>
            `${d.id}:${d.latitude.toFixed(4)}:${d.longitude.toFixed(4)}:${d.sortOrder}`
        )
        .join("|"),
    [orderedDestinations]
  );

  const syncRouteLayer = useCallback((map: maplibregl.Map) => {
    if (!styleReadyRef.current) return;

    const data = buildRouteGeoJson(orderedRef.current);

    try {
      const existingSource = map.getSource(ROUTE_SOURCE_ID);
      if (existingSource && existingSource.type === "geojson") {
        (existingSource as GeoJSONSource).setData(data);
        return;
      }

      if (map.getLayer(ROUTE_LINE_LAYER_ID)) {
        map.removeLayer(ROUTE_LINE_LAYER_ID);
      }
      if (map.getLayer(ROUTE_GLOW_LAYER_ID)) {
        map.removeLayer(ROUTE_GLOW_LAYER_ID);
      }
      if (existingSource) {
        map.removeSource(ROUTE_SOURCE_ID);
      }

      map.addSource(ROUTE_SOURCE_ID, {
        type: "geojson",
        data,
      });

      map.addLayer({
        id: ROUTE_GLOW_LAYER_ID,
        type: "line",
        source: ROUTE_SOURCE_ID,
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": "rgba(56, 189, 248, 0.28)",
          "line-width": 7,
          "line-blur": 3,
        },
      });

      map.addLayer({
        id: ROUTE_LINE_LAYER_ID,
        type: "line",
        source: ROUTE_SOURCE_ID,
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": "#38bdf8",
          "line-width": 2.8,
          "line-dasharray": [2.6, 2.2],
          "line-opacity": 0.94,
        },
      });
    } catch {
      // Style may be transitioning; next style.load will cleanly re-mount
    }
  }, []);

  const syncMarkers = useCallback((map: maplibregl.Map) => {
    for (const marker of markersRef.current) {
      marker.remove();
    }
    markersRef.current = [];

    const valid = orderedRef.current.filter(hasValidCoordinates);
    valid.forEach((dest, idx) => {
      const isSelected = dest.id === selectedIdRef.current;
      const el = createDestinationMarkerElement(
        dest,
        idx + 1,
        isSelected,
        lowPowerModeRef.current,
        (id) => onSelectRef.current?.(id)
      );

      const marker = new maplibregl.Marker({
        element: el,
        anchor: "center",
      })
        .setLngLat([dest.longitude, dest.latitude])
        .addTo(map);

      markersRef.current.push(marker);
    });
  }, []);

  // Initialize MapLibre GL map once with 3-tier resilient basemap fallback & WebGL guard
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;

    const clearFallbackTimer = () => {
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
    };

    const startOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;
    const initialTier: BasemapTier = startOffline ? "offline" : "openfreemap";

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container,
        style: startOffline ? OFFLINE_DARK_STYLE : PRIMARY_BASEMAP_STYLE,
        center: DEFAULT_CENTER,
        zoom: DEFAULT_ZOOM,
        minZoom: MIN_MAP_ZOOM,
        maxZoom: MAX_MAP_ZOOM,
        attributionControl: { compact: true },
        pitchWithRotate: false,
        dragRotate: false,
        fadeDuration: lowPowerModeRef.current ? 0 : 200,
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "当前渲染环境暂不支持 WebGL 地图引擎";
      setMapInitError(msg);
      return;
    }

    mapRef.current = map;
    basemapTierRef.current = initialTier;
    setBasemapTier(initialTier);
    styleReadyRef.current = false;
    basemapTileErrorCountRef.current = 0;
    let advancingStyle = false;

    const scheduleStyleTimeout = () => {
      clearFallbackTimer();
      if (basemapTierRef.current === "offline") return;
      fallbackTimerRef.current = window.setTimeout(() => {
        if (disposed || styleReadyRef.current) return;
        advanceBasemapFallback();
      }, STYLE_LOAD_TIMEOUT_MS);
    };

    const advanceBasemapFallback = () => {
      if (disposed || advancingStyle) return;
      advancingStyle = true;
      window.setTimeout(() => {
        advancingStyle = false;
      }, 0);
      clearFallbackTimer();

      if (
        basemapTierRef.current === "openfreemap" &&
        (typeof navigator === "undefined" || navigator.onLine !== false)
      ) {
        basemapTierRef.current = "carto";
        styleReadyRef.current = false;
        basemapTileErrorCountRef.current = 0;
        setBasemapTier("carto");
        scheduleStyleTimeout();
        try {
          map.setStyle(FALLBACK_CARTO_STYLE);
        } catch {
          advancingStyle = false;
          advanceBasemapFallback();
        }
        return;
      }

      if (basemapTierRef.current !== "offline") {
        basemapTierRef.current = "offline";
        styleReadyRef.current = false;
        basemapTileErrorCountRef.current = 0;
        setBasemapTier("offline");
        try {
          map.setStyle(OFFLINE_DARK_STYLE);
        } catch {
          setMapInitError("离线暗色网格底图加载失败");
        }
      }
    };

    scheduleStyleTimeout();

    const handleStyleLoad = () => {
      if (disposed) return;
      clearFallbackTimer();
      styleReadyRef.current = true;
      syncRouteLayer(map);
    };

    const handleZoom = () => {
      if (disposed) return;
      setCurrentZoom(map.getZoom());
    };

    const handleError = (ev: {
      sourceId?: string;
      error?: { message?: string };
    }) => {
      if (disposed) return;

      if (ev.sourceId === ROUTE_SOURCE_ID) {
        return;
      }

      if (basemapTierRef.current === "offline") {
        return;
      }

      const errMsg = String(ev.error?.message ?? "").toLowerCase();
      if (basemapTierRef.current === "carto" && errMsg.includes("openfreemap")) {
        return;
      }

      if (!styleReadyRef.current) {
        advanceBasemapFallback();
        return;
      }

      basemapTileErrorCountRef.current += 1;
      if (
        basemapTileErrorCountRef.current >=
        MAX_BASEMAP_TILE_ERRORS_BEFORE_FALLBACK
      ) {
        advanceBasemapFallback();
      }
    };

    map.on("style.load", handleStyleLoad);
    map.on("zoom", handleZoom);
    map.on("error", handleError);

    // Mount initial markers and fit bounds immediately
    syncMarkers(map);
    if (orderedRef.current.length > 0) {
      fitMapToDestinations(map, orderedRef.current, true);
      lastCoordsSignatureRef.current = orderedRef.current
        .filter(hasValidCoordinates)
        .map(
          (d) =>
            `${d.id}:${d.latitude.toFixed(4)}:${d.longitude.toFixed(4)}:${d.sortOrder}`
        )
        .join("|");
    }

    const resizeObserver = new ResizeObserver(() => {
      if (!disposed) {
        map.resize();
      }
    });
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      clearFallbackTimer();
      resizeObserver.disconnect();
      map.off("style.load", handleStyleLoad);
      map.off("zoom", handleZoom);
      map.off("error", handleError);
      for (const marker of markersRef.current) {
        marker.remove();
      }
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
      styleReadyRef.current = false;
    };
  }, [syncMarkers, syncRouteLayer]);

  // Update route GeoJSON and numbered markers when destinations, selection, or lowPowerMode change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    syncMarkers(map);
    if (styleReadyRef.current) {
      syncRouteLayer(map);
    }
  }, [orderedDestinations, selectedDestinationId, lowPowerMode, syncMarkers, syncRouteLayer]);

  // Smoothly fit bounds whenever destination coordinates or ordering change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (coordsSignature === lastCoordsSignatureRef.current) return;
    lastCoordsSignatureRef.current = coordsSignature;

    fitMapToDestinations(map, orderedDestinations, lowPowerMode);
  }, [coordsSignature, orderedDestinations, lowPowerMode]);

  // Gently pan to selected destination only when selectedDestinationId changes
  useEffect(() => {
    const map = mapRef.current;
    const nextId = selectedDestinationId ?? null;
    if (nextId === lastPanSelectedIdRef.current) {
      return;
    }
    lastPanSelectedIdRef.current = nextId;

    if (!map || nextId === null) {
      return;
    }

    const target = orderedRef.current.find(
      (d) => d.id === nextId && hasValidCoordinates(d)
    );
    if (!target) return;

    const current = map.getZoom();
    const desiredZoom = Math.max(current, 5.2);

    if (lowPowerModeRef.current) {
      map.jumpTo({
        center: [target.longitude, target.latitude],
        zoom: desiredZoom,
      });
    } else {
      map.easeTo({
        center: [target.longitude, target.latitude],
        zoom: desiredZoom,
        duration: 620,
        essential: true,
      });
    }
  }, [selectedDestinationId]);

  const handleZoomIn = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    map.zoomIn({ duration: lowPowerMode ? 0 : 220 });
  }, [lowPowerMode]);

  const handleZoomOut = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    map.zoomOut({ duration: lowPowerMode ? 0 : 220 });
  }, [lowPowerMode]);

  const handleFitAll = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    fitMapToDestinations(map, orderedRef.current, lowPowerMode);
  }, [lowPowerMode]);

  return (
    <div
      data-no-drag
      className="relative h-full w-full overflow-hidden rounded-[18px] bg-[#0b1324]"
    >
      <style>{`
        .travel-route-marker {
          position: relative;
          display: flex;
          align-items: center;
          justify-content: center;
          width: 32px;
          height: 32px;
          cursor: pointer;
          user-select: none;
          outline: none;
        }
        .travel-route-marker:focus-visible .travel-route-marker-pin {
          outline: 2px solid #ffffff;
          outline-offset: 2px;
        }
        .travel-route-marker-pulse {
          position: absolute;
          inset: -4px;
          border-radius: 9999px;
          background: rgba(56, 189, 248, 0.25);
          border: 1px solid rgba(56, 189, 248, 0.45);
          animation: travelMarkerPulse 2.8s cubic-bezier(0.22, 1, 0.36, 1) infinite;
          pointer-events: none;
        }
        .travel-route-marker-pulse--selected {
          inset: -8px;
          background: rgba(251, 191, 36, 0.28);
          border: 1.5px solid rgba(251, 191, 36, 0.72);
          animation: travelMarkerPulse 1.9s cubic-bezier(0.22, 1, 0.36, 1) infinite;
        }
        .travel-route-marker-pulse--static {
          animation: none;
          inset: -2px;
          opacity: 0.45;
        }
        .travel-route-marker-pin {
          position: relative;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 26px;
          height: 26px;
          border-radius: 9999px;
          background: linear-gradient(145deg, #38bdf8 0%, #0284c7 100%);
          border: 2px solid rgba(255, 255, 255, 0.92);
          color: #ffffff;
          font-size: 12px;
          font-weight: 700;
          font-variant-numeric: tabular-nums;
          transition: transform 160ms ease, box-shadow 160ms ease, background 160ms ease;
        }
        .travel-route-marker:hover .travel-route-marker-pin {
          transform: scale(1.12);
        }
        .travel-route-marker-pin--selected {
          width: 30px;
          height: 30px;
          font-size: 13px;
          background: linear-gradient(145deg, #fbbf24 0%, #f59e0b 100%);
          border: 2.5px solid #ffffff;
          color: #0f172a;
          box-shadow: 0 0 18px rgba(251, 191, 36, 0.92), 0 0 32px rgba(56, 189, 248, 0.45);
          transform: scale(1.08);
        }
        .travel-route-marker-label {
          position: absolute;
          bottom: 34px;
          left: 50%;
          transform: translateX(-50%);
          display: inline-flex;
          align-items: center;
          gap: 6px;
          white-space: nowrap;
          padding: 4px 9px;
          border-radius: 9999px;
          background: rgba(15, 23, 42, 0.86);
          backdrop-filter: blur(14px) saturate(150%);
          -webkit-backdrop-filter: blur(14px) saturate(150%);
          border: 1px solid rgba(56, 189, 248, 0.4);
          box-shadow: 0 8px 22px rgba(0, 0, 0, 0.46), inset 0 1px 0 rgba(255, 255, 255, 0.16);
          color: rgba(255, 255, 255, 0.96);
          font-size: 11.5px;
          font-weight: 600;
          transition: border-color 160ms ease, transform 160ms ease, background 160ms ease;
        }
        .travel-route-marker-label--selected {
          border-color: rgba(251, 191, 36, 0.78);
          background: rgba(15, 23, 42, 0.94);
          box-shadow: 0 10px 26px rgba(0, 0, 0, 0.56), 0 0 14px rgba(251, 191, 36, 0.28);
          transform: translateX(-50%) translateY(-2px);
        }
        .travel-route-marker-city {
          max-width: 110px;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .travel-route-marker-score {
          display: inline-flex;
          align-items: center;
          padding: 1px 6px;
          border-radius: 9999px;
          border: 1px solid transparent;
          font-size: 10.5px;
          font-weight: 700;
          font-variant-numeric: tabular-nums;
          line-height: 1.3;
        }
        .travel-route-marker-climate-dot {
          width: 6px;
          height: 6px;
          border-radius: 9999px;
          background: #fbbf24;
          box-shadow: 0 0 6px rgba(251, 191, 36, 0.9);
          flex-shrink: 0;
        }
        @keyframes travelMarkerPulse {
          0% {
            transform: scale(0.8);
            opacity: 0.85;
          }
          70% {
            transform: scale(1.95);
            opacity: 0;
          }
          100% {
            transform: scale(1.95);
            opacity: 0;
          }
        }
        .travel-route-map-canvas .maplibregl-ctrl-attrib {
          background: rgba(15, 23, 42, 0.68) !important;
          backdrop-filter: blur(10px);
          color: rgba(255, 255, 255, 0.65) !important;
          border: 1px solid rgba(255, 255, 255, 0.12);
          border-radius: 9999px !important;
          margin: 8px !important;
          font-size: 10px !important;
        }
        .travel-route-map-canvas .maplibregl-ctrl-attrib a {
          color: rgba(186, 230, 253, 0.85) !important;
        }
        .travel-route-map-canvas .maplibregl-ctrl-attrib-button {
          background-color: transparent !important;
          filter: invert(1) opacity(0.75);
        }
      `}</style>

      {/* MapLibre Canvas */}
      <div
        ref={containerRef}
        className="travel-route-map-canvas h-full w-full"
        aria-label="旅行行程路线天气地图"
      />

      {/* WebGL Unavailable Graceful Fallback (never crashes, remains interactive) */}
      {mapInitError && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#0b1324] p-5 text-center">
          <div
            className="pointer-events-none absolute inset-0 opacity-25"
            style={{
              backgroundImage:
                "linear-gradient(to right, rgba(148,163,184,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.22) 1px, transparent 1px)",
              backgroundSize: "40px 40px",
            }}
          />
          <div className="relative z-10 w-full max-w-lg rounded-2xl border border-white/15 bg-slate-900/85 p-5 backdrop-blur-xl">
            <WifiOff className="mx-auto mb-2 h-6 w-6 text-sky-300" />
            <div className="text-sm font-semibold text-white/95">
              行程路线地图降级视图
            </div>
            <p className="mt-1 text-xs leading-relaxed text-white/65">
              {mapInitError}
            </p>
            {orderedDestinations.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {orderedDestinations.map((dest, idx) => {
                  const isSelected = dest.id === selectedDestinationId;
                  return (
                    <button
                      key={dest.id}
                      type="button"
                      onClick={() => onSelectDestination?.(dest.id)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                        isSelected
                          ? "border-amber-300/70 bg-amber-400/20 text-amber-100"
                          : "border-sky-400/35 bg-sky-400/12 text-sky-100 hover:bg-sky-400/20"
                      }`}
                    >
                      <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-sky-400/35 text-[10px] font-bold">
                        {idx + 1}
                      </span>
                      <span>{dest.cityName}</span>
                      {dest.weather && (
                        <span className="tabular-nums text-[11px] opacity-85">
                          {dest.weather.weatherScore}分
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Top-Left Status & Basemap Tier Badges */}
      <div className="pointer-events-none absolute left-3 top-3 z-10 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2 rounded-full border border-white/15 bg-slate-950/70 px-3 py-1.5 text-[11px] text-white/92 shadow-lg backdrop-blur-xl">
          <Route className="h-3.5 w-3.5 text-sky-300" />
          <span className="font-medium">
            {orderedDestinations.length > 0
              ? `行程路线 · 共 ${orderedDestinations.length} 站`
              : "行程路线图 · 等待添加站点"}
          </span>
        </div>

        {basemapTier === "carto" && (
          <div className="flex items-center gap-1.5 rounded-full border border-amber-300/30 bg-amber-950/60 px-2.5 py-1 text-[11px] text-amber-200 backdrop-blur-xl">
            <Layers className="h-3 w-3" />
            <span>已自动切换至 CARTO 暗色备用底图</span>
          </div>
        )}

        {basemapTier === "offline" && (
          <div className="flex items-center gap-1.5 rounded-full border border-sky-300/30 bg-slate-950/80 px-2.5 py-1 text-[11px] text-sky-200 backdrop-blur-xl">
            <WifiOff className="h-3 w-3" />
            <span>离线极简暗色经纬网格底图模式</span>
          </div>
        )}
      </div>

      {/* Top-Right Glass Controls */}
      <div className="absolute right-3 top-3 z-10 flex flex-col items-end gap-2">
        <div className="flex flex-col overflow-hidden rounded-2xl border border-white/18 bg-slate-950/65 shadow-lg backdrop-blur-xl">
          <button
            type="button"
            onClick={handleZoomIn}
            title="放大地图"
            aria-label="放大地图"
            className="flex h-8 w-8 items-center justify-center text-white/85 transition-colors hover:bg-white/15 hover:text-white active:bg-white/20"
          >
            <Plus className="h-4 w-4" />
          </button>
          <div className="h-px bg-white/12" />
          <button
            type="button"
            onClick={handleZoomOut}
            title="缩小地图"
            aria-label="缩小地图"
            className="flex h-8 w-8 items-center justify-center text-white/85 transition-colors hover:bg-white/15 hover:text-white active:bg-white/20"
          >
            <Minus className="h-4 w-4" />
          </button>
          <div className="h-px bg-white/12" />
          <button
            type="button"
            onClick={handleFitAll}
            title="适应全行程视角"
            aria-label="适应全行程视角"
            className="flex h-8 w-8 items-center justify-center text-sky-300 transition-colors hover:bg-sky-400/20 hover:text-sky-200 active:bg-sky-400/30"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="pointer-events-none rounded-full border border-white/15 bg-slate-950/68 px-2.5 py-1 text-[10px] font-medium text-white/75 backdrop-blur-xl tabular-nums">
          Z{currentZoom.toFixed(1)}
        </div>
      </div>

      {/* Bottom-Left Route & Score Legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex flex-wrap items-center gap-3 rounded-full border border-white/15 bg-slate-950/72 px-3 py-1.5 text-[10.5px] text-white/80 backdrop-blur-xl">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-5 border-t-2 border-dashed border-sky-400" />
          <span>行程顺序</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-emerald-400" />
          <span>≥80 极佳</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-sky-400" />
          <span>65–79 适宜</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-amber-400" />
          <span>50–64 一般</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-rose-400" />
          <span>&lt;50 较差</span>
        </span>
      </div>
    </div>
  );
}

export default TravelRouteMap;
