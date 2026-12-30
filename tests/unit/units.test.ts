import { describe, expect, it } from "vitest";
import {
  convertTemperature,
  convertWindSpeed,
  formatCityDayLabel,
  formatCityHour,
  formatPressure,
  formatRadarFrameTime,
  formatTemperature,
  formatUpdatedTime,
  formatVisibility,
  formatWindDirection,
  formatWindSpeed,
  getAqiCategory,
  getUvCategory,
} from "@/utils/units";

describe("temperature conversions and formatting", () => {
  it("converts Celsius to Fahrenheit accurately", () => {
    expect(convertTemperature(0, "celsius")).toBe(0);
    expect(convertTemperature(0, "fahrenheit")).toBe(32);
    expect(convertTemperature(100, "fahrenheit")).toBe(212);
    expect(convertTemperature(-40, "fahrenheit")).toBe(-40);
    expect(convertTemperature(25, "fahrenheit")).toBeCloseTo(77, 5);
    expect(convertTemperature(-10, "celsius")).toBe(-10);
  });

  it("formats temperatures with rounding and optional unit suffix", () => {
    expect(formatTemperature(21.6, "celsius")).toBe("22°");
    expect(formatTemperature(21.4, "celsius", true)).toBe("21°C");
    expect(formatTemperature(0, "fahrenheit")).toBe("32°");
    expect(formatTemperature(0, "fahrenheit", true)).toBe("32°F");
    expect(formatTemperature(-5.6, "celsius", true)).toBe("-6°C");
  });

  it("handles null, undefined, and non-finite temperatures safely", () => {
    expect(formatTemperature(null, "celsius")).toBe("--");
    expect(formatTemperature(undefined, "fahrenheit", true)).toBe("--");
    expect(formatTemperature(Number.NaN, "celsius", true)).toBe("--");
    expect(formatTemperature(Number.POSITIVE_INFINITY, "fahrenheit")).toBe("--");
    expect(formatTemperature(Number.NEGATIVE_INFINITY, "celsius")).toBe("--");
  });
});

describe("wind speed conversions and formatting", () => {
  it("converts km/h to m/s and mph accurately", () => {
    expect(convertWindSpeed(36, "kmh")).toBe(36);
    expect(convertWindSpeed(36, "ms")).toBeCloseTo(10, 5);
    expect(convertWindSpeed(100, "mph")).toBeCloseTo(62.1371, 4);
    expect(convertWindSpeed(0, "ms")).toBe(0);
    expect(convertWindSpeed(0, "mph")).toBe(0);
  });

  it("formats wind speed with 1 decimal place and unit label", () => {
    expect(formatWindSpeed(18, "kmh")).toBe("18.0 km/h");
    expect(formatWindSpeed(36, "ms")).toBe("10.0 m/s");
    expect(formatWindSpeed(16.0934, "mph")).toBe("10.0 mph");
  });

  it("handles null, undefined, and non-finite wind speeds safely", () => {
    expect(formatWindSpeed(null, "kmh")).toBe("--");
    expect(formatWindSpeed(undefined, "ms")).toBe("--");
    expect(formatWindSpeed(Number.NaN, "mph")).toBe("--");
    expect(formatWindSpeed(Number.POSITIVE_INFINITY, "kmh")).toBe("--");
  });
});

describe("wind direction compass formatting", () => {
  it("maps 0..360 degrees across cardinal and intercardinal points (Zh and En)", () => {
    expect(formatWindDirection(0, true)).toBe("北风");
    expect(formatWindDirection(0, false)).toBe("N");
    expect(formatWindDirection(45, true)).toBe("东北风");
    expect(formatWindDirection(45, false)).toBe("NE");
    expect(formatWindDirection(90, true)).toBe("东风");
    expect(formatWindDirection(90, false)).toBe("E");
    expect(formatWindDirection(135, false)).toBe("SE");
    expect(formatWindDirection(180, true)).toBe("南风");
    expect(formatWindDirection(180, false)).toBe("S");
    expect(formatWindDirection(225, false)).toBe("SW");
    expect(formatWindDirection(270, true)).toBe("西风");
    expect(formatWindDirection(270, false)).toBe("W");
    expect(formatWindDirection(315, true)).toBe("西北风");
    expect(formatWindDirection(315, false)).toBe("NW");
    expect(formatWindDirection(360, false)).toBe("N");
  });

  it("handles wraparound, negative angles, and intermediate 16-point compass headings", () => {
    expect(formatWindDirection(359, false)).toBe("N");
    expect(formatWindDirection(22.5, false)).toBe("NNE");
    expect(formatWindDirection(337.5, false)).toBe("NNW");
    expect(formatWindDirection(-90, false)).toBe("W");
    expect(formatWindDirection(450, false)).toBe("E");
    expect(formatWindDirection(720, true)).toBe("北风");
  });

  it("handles null, undefined, and non-finite wind directions safely", () => {
    expect(formatWindDirection(null)).toBe("--");
    expect(formatWindDirection(undefined, false)).toBe("--");
    expect(formatWindDirection(Number.NaN)).toBe("--");
    expect(formatWindDirection(Number.POSITIVE_INFINITY, false)).toBe("--");
  });
});

describe("visibility and pressure formatting", () => {
  it("formats visibility in meters below 1000m and kilometers at or above 1000m", () => {
    expect(formatVisibility(0)).toBe("0 m");
    expect(formatVisibility(450.6)).toBe("451 m");
    expect(formatVisibility(999)).toBe("999 m");
    expect(formatVisibility(1000)).toBe("1.0 km");
    expect(formatVisibility(10500)).toBe("10.5 km");
    expect(formatVisibility(24140)).toBe("24.1 km");
  });

  it("formats pressure in rounded hPa", () => {
    expect(formatPressure(1013.25)).toBe("1013 hPa");
    expect(formatPressure(1013.6)).toBe("1014 hPa");
    expect(formatPressure(980)).toBe("980 hPa");
  });

  it("handles null, undefined, and non-finite visibility and pressure safely", () => {
    expect(formatVisibility(null)).toBe("--");
    expect(formatVisibility(undefined)).toBe("--");
    expect(formatVisibility(Number.NaN)).toBe("--");
    expect(formatPressure(null)).toBe("--");
    expect(formatPressure(undefined)).toBe("--");
    expect(formatPressure(Number.POSITIVE_INFINITY)).toBe("--");
  });
});

describe("UV and AQI categories", () => {
  it("categorizes UV index across all severity thresholds", () => {
    expect(getUvCategory(0)).toEqual({ label: "低", color: "#4ade80" });
    expect(getUvCategory(2.9)).toEqual({ label: "低", color: "#4ade80" });
    expect(getUvCategory(3)).toEqual({ label: "中等", color: "#facc15" });
    expect(getUvCategory(5.9)).toEqual({ label: "中等", color: "#facc15" });
    expect(getUvCategory(6)).toEqual({ label: "高", color: "#fb923c" });
    expect(getUvCategory(7.9)).toEqual({ label: "高", color: "#fb923c" });
    expect(getUvCategory(8)).toEqual({ label: "很高", color: "#f87171" });
    expect(getUvCategory(10.9)).toEqual({ label: "很高", color: "#f87171" });
    expect(getUvCategory(11)).toEqual({ label: "极高", color: "#c084fc" });
    expect(getUvCategory(14)).toEqual({ label: "极高", color: "#c084fc" });
  });

  it("handles null/undefined/NaN UV index safely", () => {
    expect(getUvCategory(null)).toEqual({ label: "未知", color: "#94a3b8" });
    expect(getUvCategory(undefined)).toEqual({ label: "未知", color: "#94a3b8" });
    expect(getUvCategory(Number.NaN)).toEqual({ label: "未知", color: "#94a3b8" });
  });

  it("categorizes US AQI across all 6 levels", () => {
    expect(getAqiCategory(25)).toEqual({ label: "优", color: "#4ade80" });
    expect(getAqiCategory(50)).toEqual({ label: "优", color: "#4ade80" });
    expect(getAqiCategory(51)).toEqual({ label: "良", color: "#facc15" });
    expect(getAqiCategory(100)).toEqual({ label: "良", color: "#facc15" });
    expect(getAqiCategory(101)).toEqual({ label: "轻度污染", color: "#fb923c" });
    expect(getAqiCategory(150)).toEqual({ label: "轻度污染", color: "#fb923c" });
    expect(getAqiCategory(151)).toEqual({ label: "中度污染", color: "#f87171" });
    expect(getAqiCategory(200)).toEqual({ label: "中度污染", color: "#f87171" });
    expect(getAqiCategory(201)).toEqual({ label: "重度污染", color: "#c084fc" });
    expect(getAqiCategory(300)).toEqual({ label: "重度污染", color: "#c084fc" });
    expect(getAqiCategory(301)).toEqual({ label: "严重污染", color: "#e11d48" });
  });

  it("handles null/undefined/NaN AQI safely", () => {
    expect(getAqiCategory(null)).toEqual({ label: "暂无", color: "#94a3b8" });
    expect(getAqiCategory(undefined)).toEqual({ label: "暂无", color: "#94a3b8" });
    expect(getAqiCategory(Number.NaN)).toEqual({ label: "暂无", color: "#94a3b8" });
  });
});

describe("city-local time and date formatting without timezone shift", () => {
  it("extracts HH:mm directly from ISO local timestamps without host timezone conversion", () => {
    expect(formatCityHour("2026-12-29T00:00")).toBe("00:00");
    expect(formatCityHour("2026-12-29T14:30")).toBe("14:30");
    expect(formatCityHour("2026-12-29T23:45:00")).toBe("23:45");
    expect(formatCityHour("2026-12-29T07:05Z")).toBe("07:05");
  });

  it("returns original input when ISO local hour pattern is absent", () => {
    expect(formatCityHour("14:00")).toBe("14:00");
    expect(formatCityHour("invalid")).toBe("invalid");
  });

  it("formats Today, Tomorrow, and deterministic UTC weekday labels without timezone shift", () => {
    expect(formatCityDayLabel("2026-12-29", 0, true)).toBe("今天");
    expect(formatCityDayLabel("2026-12-29", 0, false)).toBe("Today");
    expect(formatCityDayLabel("2026-12-30", 1, true)).toBe("明天");
    expect(formatCityDayLabel("2026-12-30", 1, false)).toBe("Tmrw");

    // 2026-12-29 is Tuesday, 2026-12-31 is Thursday, 2027-01-03 is Sunday
    expect(formatCityDayLabel("2026-12-29", 2, true)).toBe("周二");
    expect(formatCityDayLabel("2026-12-29", 2, false)).toBe("Tue");
    expect(formatCityDayLabel("2026-12-31", 2, true)).toBe("周四");
    expect(formatCityDayLabel("2026-12-31", 2, false)).toBe("Thu");
    expect(formatCityDayLabel("2027-01-03", 5, true)).toBe("周日");
    expect(formatCityDayLabel("2027-01-03", 5, false)).toBe("Sun");
  });

  it("falls back to original string on malformed date strings", () => {
    expect(formatCityDayLabel("not-a-date", 3, true)).toBe("not-a-date");
    expect(formatCityDayLabel("2026-12", 2, false)).toBe("2026-12");
  });

  it("formats UTC updated time in requested IANA timezone and guards invalid inputs", () => {
    // 2026-12-29T05:30:00Z -> 13:30 in Asia/Shanghai, 00:30 in America/New_York
    expect(formatUpdatedTime("2026-12-29T05:30:00Z", "Asia/Shanghai")).toBe("13:30");
    expect(formatUpdatedTime("2026-12-29T05:30:00Z", "America/New_York")).toBe("00:30");
    expect(formatUpdatedTime("invalid-time", "UTC")).toBe("invalid-time");
  });

  it("formats radar frame unix timestamps in requested timezone", () => {
    // 1766986200 = 2025-12-29T05:30:00Z -> 13:30 in Asia/Shanghai
    const formatted = formatRadarFrameTime(1766986200, "Asia/Shanghai");
    expect(formatted).toContain("12");
    expect(formatted).toContain("29");
    expect(formatted).toContain("13:30");
  });
});
