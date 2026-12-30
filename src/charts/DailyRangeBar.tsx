import React from "react";

export interface DailyRangeBarProps {
  min: number;
  max: number;
  globalMin: number;
  globalMax: number;
  current?: number;
  className?: string;
}

interface ColorStop {
  temp: number;
  rgb: [number, number, number];
}

const TEMP_COLOR_STOPS: ColorStop[] = [
  { temp: -15, rgb: [96, 165, 250] },
  { temp: -2, rgb: [56, 189, 248] },
  { temp: 8, rgb: [45, 212, 191] },
  { temp: 16, rgb: [74, 222, 128] },
  { temp: 23, rgb: [250, 204, 21] },
  { temp: 30, rgb: [251, 146, 60] },
  { temp: 38, rgb: [244, 63, 94] },
];

function clamp(val: number, lo: number, hi: number): number {
  return Math.min(Math.max(val, lo), hi);
}

function tempToColor(tempC: number): string {
  if (!Number.isFinite(tempC)) {
    return "rgb(56, 189, 248)";
  }
  const first = TEMP_COLOR_STOPS[0];
  const last = TEMP_COLOR_STOPS[TEMP_COLOR_STOPS.length - 1];
  if (tempC <= first.temp) {
    return `rgb(${first.rgb[0]}, ${first.rgb[1]}, ${first.rgb[2]})`;
  }
  if (tempC >= last.temp) {
    return `rgb(${last.rgb[0]}, ${last.rgb[1]}, ${last.rgb[2]})`;
  }

  for (let i = 0; i < TEMP_COLOR_STOPS.length - 1; i++) {
    const a = TEMP_COLOR_STOPS[i];
    const b = TEMP_COLOR_STOPS[i + 1];
    if (tempC >= a.temp && tempC <= b.temp) {
      const ratio = (tempC - a.temp) / (b.temp - a.temp);
      const r = Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * ratio);
      const g = Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * ratio);
      const bl = Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * ratio);
      return `rgb(${r}, ${g}, ${bl})`;
    }
  }
  return "rgb(56, 189, 248)";
}

export const DailyRangeBar: React.FC<DailyRangeBarProps> = ({
  min,
  max,
  globalMin,
  globalMax,
  current,
  className = "",
}) => {
  const safeMin = Number.isFinite(min) ? min : 0;
  const safeMax = Number.isFinite(max) ? max : safeMin;
  const low = Math.min(safeMin, safeMax);
  const high = Math.max(safeMin, safeMax);

  const gMin = Math.min(
    Number.isFinite(globalMin) ? globalMin : low,
    Number.isFinite(globalMax) ? globalMax : high,
    low
  );
  const gMax = Math.max(
    Number.isFinite(globalMin) ? globalMin : low,
    Number.isFinite(globalMax) ? globalMax : high,
    high
  );

  const span = gMax - gMin;

  let leftPct = 0;
  let widthPct = 100;

  if (span >= 0.001) {
    const rawLeft = ((low - gMin) / span) * 100;
    const rawRight = ((high - gMin) / span) * 100;
    widthPct = clamp(Math.max(rawRight - rawLeft, 8), 8, 100);
    leftPct = clamp(rawLeft, 0, 100 - widthPct);
  }

  const startColor = tempToColor(low);
  const midColor = tempToColor((low + high) / 2);
  const endColor = tempToColor(high);

  const hasCurrent = typeof current === "number" && Number.isFinite(current);
  const currentPct = hasCurrent
    ? span >= 0.001
      ? clamp(((current - gMin) / span) * 100, 3, 97)
      : 50
    : 0;

  return (
    <div
      role="img"
      aria-label={`温度区间 ${Math.round(low)}° 至 ${Math.round(high)}°`}
      className={`relative h-1.5 w-full min-w-[72px] rounded-full bg-white/15 ${className}`}
    >
      <div
        className="absolute top-0 bottom-0 rounded-full transition-all duration-300"
        style={{
          left: `${leftPct}%`,
          width: `${widthPct}%`,
          background: `linear-gradient(90deg, ${startColor} 0%, ${midColor} 50%, ${endColor} 100%)`,
          boxShadow: "0 0 10px rgba(255, 255, 255, 0.14)",
        }}
      />

      {hasCurrent && (
        <span
          className="pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white ring-[1.5px] ring-slate-950/65"
          style={{
            left: `${currentPct}%`,
            boxShadow: "0 0 9px rgba(255, 255, 255, 0.95), 0 0 3px rgba(255, 255, 255, 1)",
          }}
        />
      )}
    </div>
  );
};

export default DailyRangeBar;
