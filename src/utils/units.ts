import type { TemperatureUnit, WindSpeedUnit } from "@/types/weather";

export function convertTemperature(celsius: number, unit: TemperatureUnit): number {
  if (unit === "fahrenheit") {
    return (celsius * 9) / 5 + 32;
  }
  return celsius;
}

export function formatTemperature(
  celsius: number | null | undefined,
  unit: TemperatureUnit,
  withUnit = false
): string {
  if (celsius === null || celsius === undefined || !Number.isFinite(celsius)) {
    return "--";
  }
  const val = Math.round(convertTemperature(celsius, unit));
  if (!withUnit) return `${val}°`;
  return unit === "fahrenheit" ? `${val}°F` : `${val}°C`;
}

export function convertWindSpeed(kmh: number, unit: WindSpeedUnit): number {
  switch (unit) {
    case "ms":
      return kmh / 3.6;
    case "mph":
      return kmh * 0.621371;
    case "kmh":
    default:
      return kmh;
  }
}

export function formatWindSpeed(
  kmh: number | null | undefined,
  unit: WindSpeedUnit
): string {
  if (kmh === null || kmh === undefined || !Number.isFinite(kmh)) {
    return "--";
  }
  const val = convertWindSpeed(kmh, unit);
  const label = unit === "ms" ? "m/s" : unit === "mph" ? "mph" : "km/h";
  return `${val.toFixed(1)} ${label}`;
}

export function formatWindDirection(degrees: number | null | undefined, isZh = true): string {
  if (degrees === null || degrees === undefined || !Number.isFinite(degrees)) {
    return "--";
  }
  const dirsZh = ["北风", "东北偏北", "东北风", "东北偏东", "东风", "东南偏东", "东南风", "东南偏南", "南风", "西南偏南", "西南风", "西南偏西", "西风", "西北偏西", "西北风", "西北偏北"];
  const dirsEn = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  const norm = ((degrees % 360) + 360) % 360;
  const idx = Math.round(norm / 22.5) % 16;
  return isZh ? dirsZh[idx] : dirsEn[idx];
}

export function formatVisibility(meters: number | null | undefined): string {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) {
    return "--";
  }
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(1)} km`;
  }
  return `${Math.round(meters)} m`;
}

export function formatPressure(hpa: number | null | undefined): string {
  if (hpa === null || hpa === undefined || !Number.isFinite(hpa)) {
    return "--";
  }
  return `${Math.round(hpa)} hPa`;
}

export function getUvCategory(uv: number | null | undefined): { label: string; color: string } {
  if (uv === null || uv === undefined || !Number.isFinite(uv)) {
    return { label: "未知", color: "#94a3b8" };
  }
  if (uv < 3) return { label: "低", color: "#4ade80" };
  if (uv < 6) return { label: "中等", color: "#facc15" };
  if (uv < 8) return { label: "高", color: "#fb923c" };
  if (uv < 11) return { label: "很高", color: "#f87171" };
  return { label: "极高", color: "#c084fc" };
}

export function getAqiCategory(aqi: number | null | undefined): { label: string; color: string } {
  if (aqi === null || aqi === undefined || !Number.isFinite(aqi)) {
    return { label: "暂无", color: "#94a3b8" };
  }
  if (aqi <= 50) return { label: "优", color: "#4ade80" };
  if (aqi <= 100) return { label: "良", color: "#facc15" };
  if (aqi <= 150) return { label: "轻度污染", color: "#fb923c" };
  if (aqi <= 200) return { label: "中度污染", color: "#f87171" };
  if (aqi <= 300) return { label: "重度污染", color: "#c084fc" };
  return { label: "严重污染", color: "#e11d48" };
}

/**
 * Format an ISO local datetime string returned by Open-Meteo (e.g. "2026-12-29T14:00")
 * directly preserving city local time without accidental host-timezone shifting.
 */
export function formatCityHour(isoLocal: string): string {
  const match = isoLocal.match(/T(\d{2}):(\d{2})/);
  if (match) {
    return `${match[1]}:${match[2]}`;
  }
  return isoLocal;
}

export function formatCityDayLabel(isoDate: string, idx: number, isZh = true): string {
  if (idx === 0) return isZh ? "今天" : "Today";
  if (idx === 1) return isZh ? "明天" : "Tmrw";
  const parts = isoDate.split("-").map(Number);
  if (parts.length === 3 && parts.every(Number.isFinite)) {
    const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    const weekdaysZh = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    const weekdaysEn = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    return isZh ? weekdaysZh[dt.getUTCDay()] : weekdaysEn[dt.getUTCDay()];
  }
  return isoDate;
}

export function formatUpdatedTime(isoUtc: string, timezone?: string): string {
  try {
    const dt = new Date(isoUtc);
    if (Number.isNaN(dt.getTime())) return isoUtc;
    return new Intl.DateTimeFormat("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: timezone && timezone !== "auto" ? timezone : undefined,
    }).format(dt);
  } catch {
    return isoUtc.slice(11, 16) || isoUtc;
  }
}

export function formatRadarFrameTime(unixSeconds: number, timezone?: string): string {
  try {
    const dt = new Date(unixSeconds * 1000);
    return new Intl.DateTimeFormat("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: timezone && timezone !== "auto" ? timezone : undefined,
    }).format(dt);
  } catch {
    return new Date(unixSeconds * 1000).toLocaleTimeString();
  }
}
