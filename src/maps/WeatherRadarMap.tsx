import { useCallback, useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import type { RasterTileSource, StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Feature, FeatureCollection, LineString } from "geojson";
import { Crosshair, Layers, Minus, Plus, WifiOff } from "lucide-react";
import type { RadarFrame } from "@/types/weather";
import { formatRadarFrameTime } from "@/utils/units";

export interface WeatherRadarMapProps {
  latitude: number;
  longitude: number;
  cityName: string;
  timezone?: string;
  activeFrame: RadarFrame | null;
  opacity: number;
  maxZoom: number;
  lowPowerMode?: boolean;
}

type BasemapTier = "openfreemap" | "carto" | "offline";

const PRIMARY_BASEMAP_STYLE = "https://tiles.openfreemap.org/styles/dark";
const FALLBACK_CARTO_STYLE =
  "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

const RADAR_SOURCE_ID = "rainviewer-radar-source";
const RADAR_LAYER_ID = "rainviewer-radar-layer";

const INITIAL_MAP_ZOOM = 6;
const MIN_MAP_ZOOM = 2;
const MAX_MAP_ZOOM = 12;
const STYLE_LOAD_TIMEOUT_MS = 8500;
const MAX_BASEMAP_TILE_ERRORS_BEFORE_FALLBACK = 6;

function clampOpacity(value: number): number {
  if (!Number.isFinite(value)) return 0.75;
  return Math.min(1, Math.max(0, value));
}

function clampRadarMaxZoom(maxZoom: number): number {
  if (!Number.isFinite(maxZoom)) return 7;
  return Math.max(1, Math.min(Math.floor(maxZoom), 7));
}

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
  name: "Weather Offline Dark Grid",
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

function findFirstSymbolLayerId(map: maplibregl.Map): string | undefined {
  const style = map.getStyle();
  if (!style?.layers) return undefined;
  const firstSymbol = style.layers.find((layer) => layer.type === "symbol");
  return firstSymbol?.id;
}

interface MarkerElements {
  root: HTMLDivElement;
  labelEl: HTMLSpanElement;
  timeEl: HTMLSpanElement;
  pulseEl: HTMLSpanElement;
}

function createCityMarkerElements(
  cityName: string,
  frameTimeLabel: string | null,
  lowPowerMode: boolean
): MarkerElements {
  const root = document.createElement("div");
  root.className = "weather-radar-marker";
  root.setAttribute("aria-label", cityName);

  const tooltip = document.createElement("div");
  tooltip.className = "weather-radar-marker-tooltip";

  const dotBadge = document.createElement("span");
  dotBadge.className = "weather-radar-marker-tooltip-dot";

  const labelEl = document.createElement("span");
  labelEl.className = "weather-radar-marker-tooltip-name";
  labelEl.textContent = cityName;

  const timeEl = document.createElement("span");
  timeEl.className = "weather-radar-marker-tooltip-time";
  timeEl.textContent = frameTimeLabel ? `· ${frameTimeLabel}` : "";
  timeEl.style.display = frameTimeLabel ? "inline" : "none";

  tooltip.appendChild(dotBadge);
  tooltip.appendChild(labelEl);
  tooltip.appendChild(timeEl);

  const pulseEl = document.createElement("span");
  pulseEl.className = lowPowerMode
    ? "weather-radar-marker-pulse weather-radar-marker-pulse--static"
    : "weather-radar-marker-pulse";

  const haloEl = document.createElement("span");
  haloEl.className = "weather-radar-marker-halo";

  const coreEl = document.createElement("span");
  coreEl.className = "weather-radar-marker-core";

  root.appendChild(tooltip);
  root.appendChild(pulseEl);
  root.appendChild(haloEl);
  root.appendChild(coreEl);

  return { root, labelEl, timeEl, pulseEl };
}

function formatCoordinate(value: number, positiveDir: string, negativeDir: string): string {
  const dir = value >= 0 ? positiveDir : negativeDir;
  return `${Math.abs(value).toFixed(2)}°${dir}`;
}

export function WeatherRadarMap({
  latitude,
  longitude,
  cityName,
  timezone,
  activeFrame,
  opacity,
  maxZoom,
  lowPowerMode = false,
}: WeatherRadarMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const markerElsRef = useRef<MarkerElements | null>(null);

  const basemapTierRef = useRef<BasemapTier>("openfreemap");
  const styleReadyRef = useRef<boolean>(false);
  const basemapTileErrorCountRef = useRef<number>(0);
  const fallbackTimerRef = useRef<number | null>(null);

  const activeFrameRef = useRef<RadarFrame | null>(activeFrame);
  const opacityRef = useRef<number>(opacity);
  const maxZoomRef = useRef<number>(maxZoom);
  const lowPowerModeRef = useRef<boolean>(lowPowerMode);
  const prevCoordsRef = useRef<{ lat: number; lon: number }>({
    lat: latitude,
    lon: longitude,
  });

  const currentTileUrlRef = useRef<string | null>(null);
  const currentSourceMaxZoomRef = useRef<number | null>(null);

  const [basemapTier, setBasemapTier] = useState<BasemapTier>("openfreemap");
  const [currentZoom, setCurrentZoom] = useState<number>(INITIAL_MAP_ZOOM);
  const [mapInitError, setMapInitError] = useState<string | null>(null);
  const [radarTileNotice, setRadarTileNotice] = useState<string | null>(null);

  activeFrameRef.current = activeFrame;
  opacityRef.current = opacity;
  maxZoomRef.current = maxZoom;
  lowPowerModeRef.current = lowPowerMode;

  const effectiveRadarMaxZoom = clampRadarMaxZoom(maxZoom);

  const mountFreshRadarLayer = useCallback(
    (
      map: maplibregl.Map,
      tileUrlTemplate: string,
      sourceMaxZoom: number,
      targetOpacity: number
    ) => {
      map.addSource(RADAR_SOURCE_ID, {
        type: "raster",
        tiles: [tileUrlTemplate],
        tileSize: 256,
        minzoom: 0,
        maxzoom: sourceMaxZoom,
        attribution: "Weather Radar by RainViewer",
      });

      const beforeSymbolLayerId = findFirstSymbolLayerId(map);
      map.addLayer(
        {
          id: RADAR_LAYER_ID,
          type: "raster",
          source: RADAR_SOURCE_ID,
          minzoom: 0,
          maxzoom: 22,
          paint: {
            "raster-opacity": targetOpacity,
            "raster-fade-duration": lowPowerModeRef.current ? 0 : 160,
            "raster-resampling": "linear",
          },
        },
        beforeSymbolLayerId
      );

      currentTileUrlRef.current = tileUrlTemplate;
      currentSourceMaxZoomRef.current = sourceMaxZoom;
    },
    []
  );

  const syncRadarLayer = useCallback(
    (map: maplibregl.Map) => {
      if (!styleReadyRef.current) return;

      const frame = activeFrameRef.current;
      const sourceMaxZoom = clampRadarMaxZoom(maxZoomRef.current);
      const targetOpacity = clampOpacity(opacityRef.current);

      try {
        if (!frame || !frame.tileUrlTemplate.trim()) {
          if (map.getLayer(RADAR_LAYER_ID)) {
            map.removeLayer(RADAR_LAYER_ID);
          }
          if (map.getSource(RADAR_SOURCE_ID)) {
            map.removeSource(RADAR_SOURCE_ID);
          }
          currentTileUrlRef.current = null;
          currentSourceMaxZoomRef.current = null;
          return;
        }

        const existingSource = map.getSource(RADAR_SOURCE_ID);
        const existingLayer = map.getLayer(RADAR_LAYER_ID);

        if (
          existingSource &&
          existingLayer &&
          existingSource.type === "raster" &&
          currentSourceMaxZoomRef.current === sourceMaxZoom
        ) {
          if (currentTileUrlRef.current !== frame.tileUrlTemplate) {
            const rasterSource = existingSource as RasterTileSource;
            if (typeof rasterSource.setTiles === "function") {
              rasterSource.setTiles([frame.tileUrlTemplate]);
              currentTileUrlRef.current = frame.tileUrlTemplate;
            } else {
              map.removeLayer(RADAR_LAYER_ID);
              map.removeSource(RADAR_SOURCE_ID);
              mountFreshRadarLayer(
                map,
                frame.tileUrlTemplate,
                sourceMaxZoom,
                targetOpacity
              );
            }
          }
          map.setPaintProperty(RADAR_LAYER_ID, "raster-opacity", targetOpacity);
          return;
        }

        if (existingLayer) {
          map.removeLayer(RADAR_LAYER_ID);
        }
        if (existingSource) {
          map.removeSource(RADAR_SOURCE_ID);
        }

        mountFreshRadarLayer(
          map,
          frame.tileUrlTemplate,
          sourceMaxZoom,
          targetOpacity
        );
      } catch {
        // Style might be mid-transition; next style.load will cleanly re-mount
      }
    },
    [mountFreshRadarLayer]
  );

  // Initialize MapLibre GL map once and manage full lifecycle & basemap fallback cascade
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

    let map: maplibregl.Map;
    const startOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;
    const initialTier: BasemapTier = startOffline ? "offline" : "openfreemap";
    try {
      map = new maplibregl.Map({
        container,
        style: startOffline ? OFFLINE_DARK_STYLE : PRIMARY_BASEMAP_STYLE,
        center: [prevCoordsRef.current.lon, prevCoordsRef.current.lat],
        zoom: INITIAL_MAP_ZOOM,
        minZoom: MIN_MAP_ZOOM,
        maxZoom: MAX_MAP_ZOOM,
        attributionControl: { compact: true },
        pitchWithRotate: false,
        dragRotate: false,
        fadeDuration: lowPowerModeRef.current ? 0 : 220,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "当前渲染环境暂不支持 WebGL 地图引擎";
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
          setMapInitError("离线底图样式加载失败");
        }
      }
    };

    scheduleStyleTimeout();

    const initialTimeLabel = activeFrameRef.current
      ? formatRadarFrameTime(activeFrameRef.current.time, timezone)
      : null;
    const markerEls = createCityMarkerElements(
      cityName,
      initialTimeLabel,
      lowPowerModeRef.current
    );
    markerElsRef.current = markerEls;

    const marker = new maplibregl.Marker({
      element: markerEls.root,
      anchor: "center",
    })
      .setLngLat([prevCoordsRef.current.lon, prevCoordsRef.current.lat])
      .addTo(map);
    markerRef.current = marker;

    const handleStyleLoad = () => {
      if (disposed) return;
      clearFallbackTimer();
      styleReadyRef.current = true;
      currentTileUrlRef.current = null;
      currentSourceMaxZoomRef.current = null;
      syncRadarLayer(map);
    };

    const handleZoom = () => {
      if (disposed) return;
      setCurrentZoom(map.getZoom());
    };

    const handleSourceData = (ev: { sourceId?: string; isSourceLoaded?: boolean }) => {
      if (disposed) return;
      if (ev.sourceId === RADAR_SOURCE_ID && ev.isSourceLoaded) {
        setRadarTileNotice(null);
      }
    };

    const handleError = (ev: { sourceId?: string; error?: { message?: string } }) => {
      if (disposed) return;

      // Isolate radar tile errors so basemap never gets downgraded by a single tile failure
      if (ev.sourceId === RADAR_SOURCE_ID) {
        setRadarTileNotice("部分雷达瓦片加载较慢或超出覆盖区域");
        return;
      }

      if (basemapTierRef.current === "offline") {
        return;
      }

      // Ignore lingering errors from OpenFreeMap after switching to CARTO
      const errMsg = String(ev.error?.message ?? "").toLowerCase();
      if (basemapTierRef.current === "carto" && errMsg.includes("openfreemap")) {
        return;
      }

      if (!styleReadyRef.current) {
        advanceBasemapFallback();
        return;
      }

      // If vector basemap tiles repeatedly fail after style load, gracefully fall back
      basemapTileErrorCountRef.current += 1;
      if (basemapTileErrorCountRef.current >= MAX_BASEMAP_TILE_ERRORS_BEFORE_FALLBACK) {
        advanceBasemapFallback();
      }
    };

    map.on("style.load", handleStyleLoad);
    map.on("zoom", handleZoom);
    map.on("sourcedata", handleSourceData);
    map.on("error", handleError);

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
      map.off("sourcedata", handleSourceData);
      map.off("error", handleError);
      marker.remove();
      map.remove();
      markerRef.current = null;
      markerElsRef.current = null;
      mapRef.current = null;
      styleReadyRef.current = false;
      currentTileUrlRef.current = null;
      currentSourceMaxZoomRef.current = null;
    };
    // Map initializes once; dynamic updates are handled via dedicated effects below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncRadarLayer]);

  // Mount or update RainViewer raster frame layer when activeFrame or maxZoom changes
  useEffect(() => {
    setRadarTileNotice(null);
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    syncRadarLayer(map);
  }, [activeFrame, maxZoom, syncRadarLayer]);

  // Smoothly update raster-opacity when opacity slider changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    if (map.getLayer(RADAR_LAYER_ID)) {
      map.setPaintProperty(
        RADAR_LAYER_ID,
        "raster-opacity",
        clampOpacity(opacity)
      );
    }
  }, [opacity]);

  // Update city marker tooltip text, frame timestamp & lowPowerMode pulse state
  useEffect(() => {
    const markerEls = markerElsRef.current;
    if (!markerEls) return;

    markerEls.labelEl.textContent = cityName;
    const frameTimeLabel = activeFrame
      ? formatRadarFrameTime(activeFrame.time, timezone)
      : null;
    markerEls.timeEl.textContent = frameTimeLabel ? `· ${frameTimeLabel}` : "";
    markerEls.timeEl.style.display = frameTimeLabel ? "inline" : "none";

    markerEls.pulseEl.className = lowPowerMode
      ? "weather-radar-marker-pulse weather-radar-marker-pulse--static"
      : "weather-radar-marker-pulse";
  }, [cityName, activeFrame, timezone, lowPowerMode]);

  // Smoothly flyTo when active city coordinates change
  useEffect(() => {
    const prev = prevCoordsRef.current;
    const changed =
      Math.abs(prev.lat - latitude) > 1e-5 || Math.abs(prev.lon - longitude) > 1e-5;
    prevCoordsRef.current = { lat: latitude, lon: longitude };

    const marker = markerRef.current;
    if (marker) {
      marker.setLngLat([longitude, latitude]);
    }

    const map = mapRef.current;
    if (!map || !changed) return;

    if (lowPowerMode) {
      map.jumpTo({
        center: [longitude, latitude],
        zoom: Math.min(Math.max(map.getZoom(), 5), 7),
      });
    } else {
      map.flyTo({
        center: [longitude, latitude],
        zoom: INITIAL_MAP_ZOOM,
        speed: 1.35,
        curve: 1.25,
        essential: true,
      });
    }
  }, [latitude, longitude, lowPowerMode]);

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

  const handleRecenter = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    if (lowPowerMode) {
      map.jumpTo({ center: [longitude, latitude], zoom: INITIAL_MAP_ZOOM });
    } else {
      map.flyTo({
        center: [longitude, latitude],
        zoom: INITIAL_MAP_ZOOM,
        duration: 650,
        essential: true,
      });
    }
  }, [latitude, longitude, lowPowerMode]);

  const isOverzooming = currentZoom > effectiveRadarMaxZoom + 0.15;

  return (
    <div className="relative h-full w-full overflow-hidden rounded-[18px] bg-[#0b1324]">
      <style>{`
        .weather-radar-marker {
          position: relative;
          width: 24px;
          height: 24px;
          display: flex;
          align-items: center;
          justify-content: center;
          pointer-events: none;
        }
        .weather-radar-marker-pulse {
          position: absolute;
          inset: -6px;
          border-radius: 9999px;
          background: rgba(56, 189, 248, 0.34);
          border: 1px solid rgba(56, 189, 248, 0.55);
          animation: weatherRadarPulse 2.4s cubic-bezier(0.22, 1, 0.36, 1) infinite;
        }
        .weather-radar-marker-pulse--static {
          animation: none;
          inset: -2px;
          opacity: 0.45;
        }
        .weather-radar-marker-halo {
          position: absolute;
          width: 18px;
          height: 18px;
          border-radius: 9999px;
          background: radial-gradient(circle, rgba(56, 189, 248, 0.55) 0%, rgba(56, 189, 248, 0) 72%);
        }
        .weather-radar-marker-core {
          position: relative;
          width: 10px;
          height: 10px;
          border-radius: 9999px;
          background: #ffffff;
          border: 2px solid #38bdf8;
          box-shadow: 0 0 12px rgba(56, 189, 248, 0.95), 0 0 24px rgba(56, 189, 248, 0.55);
        }
        .weather-radar-marker-tooltip {
          position: absolute;
          bottom: 24px;
          left: 50%;
          transform: translateX(-50%);
          display: inline-flex;
          align-items: center;
          gap: 6px;
          white-space: nowrap;
          padding: 4px 10px;
          border-radius: 9999px;
          background: rgba(15, 23, 42, 0.84);
          backdrop-filter: blur(14px) saturate(150%);
          -webkit-backdrop-filter: blur(14px) saturate(150%);
          border: 1px solid rgba(56, 189, 248, 0.42);
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.16);
          color: rgba(255, 255, 255, 0.96);
          font-size: 12px;
          font-weight: 600;
          letter-spacing: 0.01em;
        }
        .weather-radar-marker-tooltip-dot {
          width: 6px;
          height: 6px;
          border-radius: 9999px;
          background: #38bdf8;
          box-shadow: 0 0 8px #38bdf8;
          flex-shrink: 0;
        }
        .weather-radar-marker-tooltip-time {
          color: rgba(186, 230, 253, 0.86);
          font-size: 11px;
          font-weight: 500;
          font-variant-numeric: tabular-nums;
        }
        @keyframes weatherRadarPulse {
          0% {
            transform: scale(0.7);
            opacity: 0.9;
          }
          70% {
            transform: scale(2.15);
            opacity: 0;
          }
          100% {
            transform: scale(2.15);
            opacity: 0;
          }
        }
        .weather-radar-map-canvas .maplibregl-ctrl-attrib {
          background: rgba(15, 23, 42, 0.68) !important;
          backdrop-filter: blur(10px);
          color: rgba(255, 255, 255, 0.68) !important;
          border: 1px solid rgba(255, 255, 255, 0.12);
          border-radius: 9999px !important;
          margin: 8px !important;
          font-size: 10px !important;
        }
        .weather-radar-map-canvas .maplibregl-ctrl-attrib a {
          color: rgba(186, 230, 253, 0.85) !important;
        }
        .weather-radar-map-canvas .maplibregl-ctrl-attrib-button {
          background-color: transparent !important;
          filter: invert(1) opacity(0.75);
        }
      `}</style>

      {/* MapLibre Canvas Container */}
      <div
        ref={containerRef}
        className="weather-radar-map-canvas h-full w-full"
        aria-label={`${cityName} 交互式天气雷达地图`}
      />

      {/* WebGL unavailable graceful fallback (prevents crash on unsupported renderers) */}
      {mapInitError && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#0b1324] p-6 text-center">
          <div
            className="pointer-events-none absolute inset-0 opacity-25"
            style={{
              backgroundImage:
                "linear-gradient(to right, rgba(148,163,184,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.22) 1px, transparent 1px)",
              backgroundSize: "40px 40px",
            }}
          />
          <div className="relative z-10 max-w-sm rounded-2xl border border-white/15 bg-slate-900/80 p-5 backdrop-blur-xl">
            <WifiOff className="mx-auto mb-2.5 h-7 w-7 text-sky-300" />
            <div className="text-sm font-semibold text-white/95">
              地图引擎初始化受限
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-white/65">
              {mapInitError}
            </p>
            <div className="mt-3 inline-flex items-center gap-2 rounded-full border border-sky-400/30 bg-sky-400/10 px-3 py-1 text-[11px] text-sky-200 tabular-nums">
              <span>{cityName}</span>
              <span>·</span>
              <span>
                {formatCoordinate(latitude, "N", "S")},{" "}
                {formatCoordinate(longitude, "E", "W")}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Top-Left Basemap Status & Coordinates Pills */}
      <div className="pointer-events-none absolute left-3 top-3 z-10 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2 rounded-full border border-white/15 bg-slate-950/65 px-3 py-1.5 text-[11px] text-white/90 shadow-lg backdrop-blur-xl">
          <span className="h-2 w-2 rounded-full bg-sky-400 shadow-[0_0_8px_#38bdf8]" />
          <span className="font-medium">{cityName}</span>
          <span className="text-white/45">·</span>
          <span className="tabular-nums text-white/70">
            {formatCoordinate(latitude, "N", "S")},{" "}
            {formatCoordinate(longitude, "E", "W")}
          </span>
        </div>

        {basemapTier === "carto" && (
          <div className="flex items-center gap-1.5 rounded-full border border-amber-300/30 bg-amber-950/55 px-2.5 py-1 text-[11px] text-amber-200 backdrop-blur-xl">
            <Layers className="h-3 w-3" />
            <span>已自动切换至 CARTO 暗色备用底图</span>
          </div>
        )}

        {basemapTier === "offline" && (
          <div className="flex items-center gap-1.5 rounded-full border border-sky-300/30 bg-slate-950/80 px-2.5 py-1 text-[11px] text-sky-200 backdrop-blur-xl">
            <WifiOff className="h-3 w-3" />
            <span>离线极简暗色经纬网格底图模式（底图不可达时自动降级）</span>
          </div>
        )}

        {radarTileNotice && (
          <div className="rounded-full border border-amber-300/25 bg-slate-950/75 px-2.5 py-1 text-[11px] text-amber-200/90 backdrop-blur-xl">
            {radarTileNotice}
          </div>
        )}
      </div>

      {/* Top-Right Floating Glass Map Controls */}
      <div className="absolute right-3 top-3 z-10 flex flex-col items-end gap-2">
        <div className="flex flex-col overflow-hidden rounded-2xl border border-white/18 bg-slate-950/65 shadow-elevated backdrop-blur-xl">
          <button
            type="button"
            onClick={handleZoomIn}
            title="放大地图"
            aria-label="放大地图"
            className="flex h-9 w-9 items-center justify-center text-white/85 transition-colors hover:bg-white/15 hover:text-white active:bg-white/20"
          >
            <Plus className="h-4 w-4" />
          </button>
          <div className="h-px bg-white/12" />
          <button
            type="button"
            onClick={handleZoomOut}
            title="缩小地图"
            aria-label="缩小地图"
            className="flex h-9 w-9 items-center justify-center text-white/85 transition-colors hover:bg-white/15 hover:text-white active:bg-white/20"
          >
            <Minus className="h-4 w-4" />
          </button>
          <div className="h-px bg-white/12" />
          <button
            type="button"
            onClick={handleRecenter}
            title={`重新定位至 ${cityName}`}
            aria-label={`重新定位至 ${cityName}`}
            className="flex h-9 w-9 items-center justify-center text-sky-300 transition-colors hover:bg-sky-400/20 hover:text-sky-200 active:bg-sky-400/30"
          >
            <Crosshair className="h-4 w-4" />
          </button>
        </div>

        {/* Live Zoom Level & Overzoom Indicator */}
        <div className="pointer-events-none rounded-full border border-white/15 bg-slate-950/65 px-2.5 py-1 text-[10px] font-medium text-white/75 backdrop-blur-xl tabular-nums">
          <span>Z{currentZoom.toFixed(1)}</span>
          {isOverzooming && (
            <span className="ml-1.5 text-sky-300">
              · Z{effectiveRadarMaxZoom} 平滑放大
            </span>
          )}
        </div>
      </div>

      {/* Bottom-Left Precipitation Intensity Legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex items-center gap-2 rounded-full border border-white/15 bg-slate-950/68 px-3 py-1.5 text-[10px] text-white/80 backdrop-blur-xl">
        <span className="text-white/60">降水回波</span>
        <span className="text-white/55">弱</span>
        <span
          className="h-1.5 w-24 rounded-full"
          style={{
            background:
              "linear-gradient(90deg, #60a5fa 0%, #38bdf8 25%, #34d399 50%, #fbbf24 72%, #f97316 88%, #ef4444 100%)",
          }}
        />
        <span className="text-white/55">强</span>
      </div>
    </div>
  );
}

export default WeatherRadarMap;
