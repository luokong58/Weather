import React, { useId, useMemo } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CloudRain, Droplets, Snowflake, Thermometer, Wind } from "lucide-react";
import type {
  HistoricalWeatherDay,
  TemperatureUnit,
  WindSpeedUnit,
} from "@/types/weather";
import { convertTemperature, convertWindSpeed } from "@/utils/units";
import { getWmoInfo } from "@/utils/wmo";

export interface HistoricalPeriodSummary {
  dayCount: number;
  avgHighC: number | null;
  avgMeanC: number | null;
  avgLowC: number | null;
  maxHighC: number | null;
  minLowC: number | null;
  totalPrecipMm: number;
  totalRainMm: number;
  totalSnowCm: number;
  rainyDays: number;
  maxWindKmh: number | null;
  avgMaxWindKmh: number | null;
}

export function computeHistoricalSummary(
  days: HistoricalWeatherDay[]
): HistoricalPeriodSummary {
  const highs: number[] = [];
  const means: number[] = [];
  const lows: number[] = [];
  const winds: number[] = [];

  let totalPrecipMm = 0;
  let totalRainMm = 0;
  let totalSnowCm = 0;
  let rainyDays = 0;

  for (const day of days) {
    if (typeof day.tempMax === "number" && Number.isFinite(day.tempMax)) {
      highs.push(day.tempMax);
    }
    if (typeof day.tempMin === "number" && Number.isFinite(day.tempMin)) {
      lows.push(day.tempMin);
    }
    if (typeof day.tempMean === "number" && Number.isFinite(day.tempMean)) {
      means.push(day.tempMean);
    } else if (
      typeof day.tempMax === "number" &&
      Number.isFinite(day.tempMax) &&
      typeof day.tempMin === "number" &&
      Number.isFinite(day.tempMin)
    ) {
      means.push((day.tempMax + day.tempMin) / 2);
    }

    const precip =
      typeof day.precipitationSum === "number" && Number.isFinite(day.precipitationSum)
        ? day.precipitationSum
        : 0;
    const rain =
      typeof day.rainSum === "number" && Number.isFinite(day.rainSum)
        ? day.rainSum
        : 0;
    const snow =
      typeof day.snowfallSum === "number" && Number.isFinite(day.snowfallSum)
        ? day.snowfallSum
        : 0;

    totalPrecipMm += precip;
    totalRainMm += rain;
    totalSnowCm += snow;
    if (precip >= 0.1) {
      rainyDays += 1;
    }

    if (typeof day.windSpeedMax === "number" && Number.isFinite(day.windSpeedMax)) {
      winds.push(day.windSpeedMax);
    }
  }

  const avg = (arr: number[]): number | null =>
    arr.length > 0 ? arr.reduce((sum, v) => sum + v, 0) / arr.length : null;

  return {
    dayCount: days.length,
    avgHighC: avg(highs),
    avgMeanC: avg(means),
    avgLowC: avg(lows),
    maxHighC: highs.length > 0 ? Math.max(...highs) : null,
    minLowC: lows.length > 0 ? Math.min(...lows) : null,
    totalPrecipMm,
    totalRainMm,
    totalSnowCm,
    rainyDays,
    maxWindKmh: winds.length > 0 ? Math.max(...winds) : null,
    avgMaxWindKmh: avg(winds),
  };
}

function roundTo(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

function formatShortDate(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length === 3) {
    return `${parts[1]}/${parts[2]}`;
  }
  return isoDate;
}

function formatDateWithWeekday(isoDate: string): string {
  const parts = isoDate.split("-").map(Number);
  if (parts.length === 3 && parts.every(Number.isFinite)) {
    const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    return `${isoDate} (${weekdays[dt.getUTCDay()]})`;
  }
  return isoDate;
}

function getWindUnitLabel(unit: WindSpeedUnit): string {
  switch (unit) {
    case "ms":
      return "m/s";
    case "mph":
      return "mph";
    case "kmh":
    default:
      return "km/h";
  }
}

function getTempUnitLabel(unit: TemperatureUnit): string {
  return unit === "fahrenheit" ? "°F" : "°C";
}

function getBeaufortLabel(kmh: number): string {
  if (kmh < 1) return "0级 无风";
  if (kmh < 6) return "1级 软风";
  if (kmh < 12) return "2级 轻风";
  if (kmh < 20) return "3级 微风";
  if (kmh < 29) return "4级 和风";
  if (kmh < 39) return "5级 清风";
  if (kmh < 50) return "6级 强风";
  if (kmh < 62) return "7级 疾风";
  if (kmh < 75) return "8级 大风";
  if (kmh < 89) return "9级 烈风";
  return "10级+ 狂风";
}

function formatSignedDelta(value: number | null, decimals: number, suffix: string): string {
  if (value === null || !Number.isFinite(value)) return "--";
  const rounded = roundTo(value, decimals);
  if (Math.abs(rounded) === 0) return `0${suffix}`;
  const sign = rounded > 0 ? "+" : "";
  return `${sign}${rounded.toFixed(decimals)}${suffix}`;
}

interface EmptyChartNoticeProps {
  message: string;
  height: number;
}

const EmptyChartNotice: React.FC<EmptyChartNoticeProps> = ({ message, height }) => (
  <div
    className="flex items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-sm text-white/55"
    style={{ height }}
  >
    {message}
  </div>
);

// ---------------------------------------------------------------------------
// 1. HistoryTempChart: High / Mean / Low multi-line & area chart
// ---------------------------------------------------------------------------

export interface HistoryTempChartProps {
  days: HistoricalWeatherDay[];
  temperatureUnit: TemperatureUnit;
  height?: number;
  animationsEnabled?: boolean;
}

interface TempChartPoint {
  date: string;
  shortDate: string;
  tempMax: number | null;
  tempMean: number | null;
  tempMin: number | null;
  weatherLabel: string | null;
}

interface TempTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: TempChartPoint }>;
  unitLabel: string;
}

const TempTooltip: React.FC<TempTooltipProps> = ({ active, payload, unitLabel }) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0].payload;
  return (
    <div className="min-w-[176px] rounded-2xl border border-white/20 bg-slate-950/90 px-3.5 py-2.5 text-xs text-white shadow-2xl backdrop-blur-xl">
      <div className="mb-1.5 flex items-center justify-between gap-3 border-b border-white/10 pb-1.5">
        <span className="font-medium text-white/95">
          {formatDateWithWeekday(point.date)}
        </span>
        {point.weatherLabel && (
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-white/80">
            {point.weatherLabel}
          </span>
        )}
      </div>
      <div className="space-y-1 tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-white/75">
            <span className="h-2 w-2 rounded-full bg-orange-400" />
            最高温
          </span>
          <span className="font-semibold text-orange-300">
            {point.tempMax !== null ? `${point.tempMax.toFixed(1)}${unitLabel}` : "--"}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-white/75">
            <span className="h-2 w-2 rounded-full bg-slate-200" />
            日均温
          </span>
          <span className="font-semibold text-white">
            {point.tempMean !== null ? `${point.tempMean.toFixed(1)}${unitLabel}` : "--"}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-white/75">
            <span className="h-2 w-2 rounded-full bg-sky-400" />
            最低温
          </span>
          <span className="font-semibold text-sky-300">
            {point.tempMin !== null ? `${point.tempMin.toFixed(1)}${unitLabel}` : "--"}
          </span>
        </div>
      </div>
    </div>
  );
};

export const HistoryTempChart: React.FC<HistoryTempChartProps> = ({
  days,
  temperatureUnit,
  height = 240,
  animationsEnabled = true,
}) => {
  const uid = useId().replace(/:/g, "");
  const unitLabel = getTempUnitLabel(temperatureUnit);

  const data = useMemo<TempChartPoint[]>(() => {
    return days.map((day) => {
      const high =
        typeof day.tempMax === "number" && Number.isFinite(day.tempMax)
          ? roundTo(convertTemperature(day.tempMax, temperatureUnit), 1)
          : null;
      const low =
        typeof day.tempMin === "number" && Number.isFinite(day.tempMin)
          ? roundTo(convertTemperature(day.tempMin, temperatureUnit), 1)
          : null;
      const rawMean =
        typeof day.tempMean === "number" && Number.isFinite(day.tempMean)
          ? day.tempMean
          : typeof day.tempMax === "number" &&
              Number.isFinite(day.tempMax) &&
              typeof day.tempMin === "number" &&
              Number.isFinite(day.tempMin)
            ? (day.tempMax + day.tempMin) / 2
            : null;
      const mean =
        rawMean !== null
          ? roundTo(convertTemperature(rawMean, temperatureUnit), 1)
          : null;
      return {
        date: day.date,
        shortDate: formatShortDate(day.date),
        tempMax: high,
        tempMean: mean,
        tempMin: low,
        weatherLabel:
          day.weatherCode !== null && day.weatherCode !== undefined
            ? getWmoInfo(day.weatherCode, true).labelZh
            : null,
      };
    });
  }, [days, temperatureUnit]);

  if (data.length === 0) {
    return <EmptyChartNotice message="当前区间暂无历史温度数据" height={height} />;
  }

  const showDots = data.length <= 10;
  const dotRadius = data.length === 1 ? 5 : 3;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium text-white/95">
          <Thermometer className="h-4 w-4 text-orange-300" />
          <span>历史气温趋势</span>
          <span className="text-xs font-normal text-white/55">({unitLabel})</span>
        </div>
        <div className="flex items-center gap-3.5 text-xs text-white/70">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-orange-400" />
            最高温
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-3 border-t-2 border-dashed border-slate-200" />
            日均温
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-sky-400" />
            最低温
          </span>
        </div>
      </div>

      <div style={{ width: "100%", height }}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={data}
            margin={{ top: 10, right: 12, left: 2, bottom: 0 }}
          >
            <defs>
              <linearGradient id={`histTempHigh-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#fb923c" stopOpacity={0.34} />
                <stop offset="100%" stopColor="#fb923c" stopOpacity={0.02} />
              </linearGradient>
              <linearGradient id={`histTempLow-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#38bdf8" stopOpacity={0.28} />
                <stop offset="100%" stopColor="#38bdf8" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid
              stroke="rgba(255,255,255,0.08)"
              strokeDasharray="3 4"
              vertical={false}
            />
            <XAxis
              dataKey="shortDate"
              tick={{ fill: "rgba(255,255,255,0.62)", fontSize: 11 }}
              axisLine={{ stroke: "rgba(255,255,255,0.14)" }}
              tickLine={false}
              minTickGap={18}
            />
            <YAxis
              tick={{ fill: "rgba(255,255,255,0.62)", fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              domain={["dataMin - 2", "dataMax + 2"]}
              tickFormatter={(v: number) => `${Math.round(v)}°`}
            />
            <Tooltip
              content={<TempTooltip unitLabel={unitLabel} />}
              cursor={{ stroke: "rgba(255,255,255,0.24)", strokeDasharray: "3 3" }}
            />
            <Area
              type="monotone"
              dataKey="tempMax"
              name="最高温"
              stroke="#fb923c"
              strokeWidth={2.2}
              fill={`url(#histTempHigh-${uid})`}
              connectNulls
              isAnimationActive={animationsEnabled}
              dot={
                showDots
                  ? { r: dotRadius, fill: "#fb923c", stroke: "#0f172a", strokeWidth: 1.5 }
                  : false
              }
              activeDot={{ r: 5, fill: "#fb923c", stroke: "#ffffff", strokeWidth: 2 }}
            />
            <Area
              type="monotone"
              dataKey="tempMin"
              name="最低温"
              stroke="#38bdf8"
              strokeWidth={2.2}
              fill={`url(#histTempLow-${uid})`}
              connectNulls
              isAnimationActive={animationsEnabled}
              dot={
                showDots
                  ? { r: dotRadius, fill: "#38bdf8", stroke: "#0f172a", strokeWidth: 1.5 }
                  : false
              }
              activeDot={{ r: 5, fill: "#38bdf8", stroke: "#ffffff", strokeWidth: 2 }}
            />
            <Line
              type="monotone"
              dataKey="tempMean"
              name="日均温"
              stroke="#e2e8f0"
              strokeWidth={1.8}
              strokeDasharray="4 3"
              connectNulls
              isAnimationActive={animationsEnabled}
              dot={
                showDots
                  ? { r: Math.max(2.5, dotRadius - 0.5), fill: "#f8fafc", strokeWidth: 0 }
                  : false
              }
              activeDot={{ r: 4.5, fill: "#ffffff", stroke: "#38bdf8", strokeWidth: 1.5 }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 2. HistoryPrecipChart: Daily precipitationSum bar chart with rain/snow tooltip
// ---------------------------------------------------------------------------

export interface HistoryPrecipChartProps {
  days: HistoricalWeatherDay[];
  height?: number;
  animationsEnabled?: boolean;
}

interface PrecipChartPoint {
  date: string;
  shortDate: string;
  precipitationSum: number;
  rainSum: number | null;
  snowfallSum: number | null;
  weatherLabel: string | null;
}

interface PrecipTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: PrecipChartPoint }>;
}

const PrecipTooltip: React.FC<PrecipTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0].payload;
  return (
    <div className="min-w-[184px] rounded-2xl border border-white/20 bg-slate-950/90 px-3.5 py-2.5 text-xs text-white shadow-2xl backdrop-blur-xl">
      <div className="mb-1.5 flex items-center justify-between gap-3 border-b border-white/10 pb-1.5">
        <span className="font-medium text-white/95">
          {formatDateWithWeekday(point.date)}
        </span>
        {point.weatherLabel && (
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-white/80">
            {point.weatherLabel}
          </span>
        )}
      </div>
      <div className="space-y-1.5 tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-white/75">
            <Droplets className="h-3.5 w-3.5 text-sky-400" />
            总降水量
          </span>
          <span className="font-semibold text-sky-300">
            {point.precipitationSum.toFixed(1)} mm
          </span>
        </div>
        {point.rainSum !== null && (
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-white/70">
              <CloudRain className="h-3.5 w-3.5 text-blue-400" />
              其中降雨
            </span>
            <span className="font-medium text-blue-200">
              {point.rainSum.toFixed(1)} mm
            </span>
          </div>
        )}
        {point.snowfallSum !== null && (
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-white/70">
              <Snowflake className="h-3.5 w-3.5 text-cyan-200" />
              其中降雪
            </span>
            <span className="font-medium text-cyan-100">
              {point.snowfallSum.toFixed(1)} cm
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

export const HistoryPrecipChart: React.FC<HistoryPrecipChartProps> = ({
  days,
  height = 210,
  animationsEnabled = true,
}) => {
  const uid = useId().replace(/:/g, "");

  const { data, totalPrecip, maxPrecip } = useMemo(() => {
    let total = 0;
    let maxVal = 0;
    const mapped: PrecipChartPoint[] = days.map((day) => {
      const precip =
        typeof day.precipitationSum === "number" && Number.isFinite(day.precipitationSum)
          ? roundTo(day.precipitationSum, 2)
          : 0;
      total += precip;
      if (precip > maxVal) maxVal = precip;
      return {
        date: day.date,
        shortDate: formatShortDate(day.date),
        precipitationSum: precip,
        rainSum:
          typeof day.rainSum === "number" && Number.isFinite(day.rainSum)
            ? roundTo(day.rainSum, 2)
            : null,
        snowfallSum:
          typeof day.snowfallSum === "number" && Number.isFinite(day.snowfallSum)
            ? roundTo(day.snowfallSum, 2)
            : null,
        weatherLabel:
          day.weatherCode !== null && day.weatherCode !== undefined
            ? getWmoInfo(day.weatherCode, true).labelZh
            : null,
      };
    });
    return { data: mapped, totalPrecip: total, maxPrecip: maxVal };
  }, [days]);

  if (data.length === 0) {
    return <EmptyChartNotice message="当前区间暂无历史降水数据" height={height} />;
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium text-white/95">
          <Droplets className="h-4 w-4 text-sky-400" />
          <span>每日降水量</span>
          <span className="text-xs font-normal text-white/55">(mm)</span>
        </div>
        <span className="tabular-nums text-xs text-white/65">
          {totalPrecip > 0.05
            ? `区间累计 ${totalPrecip.toFixed(1)} mm`
            : "区间内无明显降水"}
        </span>
      </div>

      <div style={{ width: "100%", height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 10, right: 12, left: 2, bottom: 0 }}
          >
            <defs>
              <linearGradient id={`histPrecipBar-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#38bdf8" stopOpacity={0.95} />
                <stop offset="100%" stopColor="#2563eb" stopOpacity={0.52} />
              </linearGradient>
            </defs>
            <CartesianGrid
              stroke="rgba(255,255,255,0.08)"
              strokeDasharray="3 4"
              vertical={false}
            />
            <XAxis
              dataKey="shortDate"
              tick={{ fill: "rgba(255,255,255,0.62)", fontSize: 11 }}
              axisLine={{ stroke: "rgba(255,255,255,0.14)" }}
              tickLine={false}
              minTickGap={18}
            />
            <YAxis
              tick={{ fill: "rgba(255,255,255,0.62)", fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              domain={[0, maxPrecip > 0 ? Math.ceil(maxPrecip * 1.15) : 2]}
              tickFormatter={(v: number) => `${v}`}
            />
            <Tooltip
              content={<PrecipTooltip />}
              cursor={{ fill: "rgba(255,255,255,0.06)" }}
            />
            <Bar
              dataKey="precipitationSum"
              name="总降水量"
              fill={`url(#histPrecipBar-${uid})`}
              radius={[6, 6, 0, 0]}
              maxBarSize={28}
              isAnimationActive={animationsEnabled}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 3. HistoryWindChart: Daily max windSpeed area chart
// ---------------------------------------------------------------------------

export interface HistoryWindChartProps {
  days: HistoricalWeatherDay[];
  windSpeedUnit: WindSpeedUnit;
  height?: number;
  animationsEnabled?: boolean;
}

interface WindChartPoint {
  date: string;
  shortDate: string;
  windSpeedMax: number | null;
  rawKmh: number | null;
}

interface WindTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: WindChartPoint }>;
  unitLabel: string;
}

const WindTooltip: React.FC<WindTooltipProps> = ({ active, payload, unitLabel }) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0].payload;
  return (
    <div className="min-w-[172px] rounded-2xl border border-white/20 bg-slate-950/90 px-3.5 py-2.5 text-xs text-white shadow-2xl backdrop-blur-xl">
      <div className="mb-1.5 border-b border-white/10 pb-1.5 font-medium text-white/95">
        {formatDateWithWeekday(point.date)}
      </div>
      <div className="space-y-1 tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-white/75">
            <Wind className="h-3.5 w-3.5 text-teal-300" />
            最大风速
          </span>
          <span className="font-semibold text-teal-200">
            {point.windSpeedMax !== null
              ? `${point.windSpeedMax.toFixed(1)} ${unitLabel}`
              : "--"}
          </span>
        </div>
        {point.rawKmh !== null && (
          <div className="flex items-center justify-between gap-4 text-[11px] text-white/60">
            <span>风力等级</span>
            <span>{getBeaufortLabel(point.rawKmh)}</span>
          </div>
        )}
      </div>
    </div>
  );
};

export const HistoryWindChart: React.FC<HistoryWindChartProps> = ({
  days,
  windSpeedUnit,
  height = 210,
  animationsEnabled = true,
}) => {
  const uid = useId().replace(/:/g, "");
  const unitLabel = getWindUnitLabel(windSpeedUnit);

  const { data, peakWind } = useMemo<{
    data: WindChartPoint[];
    peakWind: number | null;
  }>(() => {
    let peak: number | null = null;
    const mapped: WindChartPoint[] = [];
    for (const day of days) {
      const raw =
        typeof day.windSpeedMax === "number" && Number.isFinite(day.windSpeedMax)
          ? day.windSpeedMax
          : null;
      const converted =
        raw !== null ? roundTo(convertWindSpeed(raw, windSpeedUnit), 1) : null;
      if (converted !== null && (peak === null || converted > peak)) {
        peak = converted;
      }
      mapped.push({
        date: day.date,
        shortDate: formatShortDate(day.date),
        windSpeedMax: converted,
        rawKmh: raw,
      });
    }
    return { data: mapped, peakWind: peak };
  }, [days, windSpeedUnit]);

  if (data.length === 0) {
    return <EmptyChartNotice message="当前区间暂无历史风速数据" height={height} />;
  }

  const showDots = data.length <= 10;
  const dotRadius = data.length === 1 ? 5 : 3;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium text-white/95">
          <Wind className="h-4 w-4 text-teal-300" />
          <span>每日最大风速</span>
          <span className="text-xs font-normal text-white/55">({unitLabel})</span>
        </div>
        {peakWind !== null && (
          <span className="tabular-nums text-xs text-white/65">
            区间峰值 {peakWind.toFixed(1)} {unitLabel}
          </span>
        )}
      </div>

      <div style={{ width: "100%", height }}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={data}
            margin={{ top: 10, right: 12, left: 2, bottom: 0 }}
          >
            <defs>
              <linearGradient id={`histWindArea-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#2dd4bf" stopOpacity={0.38} />
                <stop offset="100%" stopColor="#0ea5e9" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid
              stroke="rgba(255,255,255,0.08)"
              strokeDasharray="3 4"
              vertical={false}
            />
            <XAxis
              dataKey="shortDate"
              tick={{ fill: "rgba(255,255,255,0.62)", fontSize: 11 }}
              axisLine={{ stroke: "rgba(255,255,255,0.14)" }}
              tickLine={false}
              minTickGap={18}
            />
            <YAxis
              tick={{ fill: "rgba(255,255,255,0.62)", fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              domain={[0, "dataMax + 4"]}
              tickFormatter={(v: number) => `${Math.round(v)}`}
            />
            <Tooltip
              content={<WindTooltip unitLabel={unitLabel} />}
              cursor={{ stroke: "rgba(255,255,255,0.24)", strokeDasharray: "3 3" }}
            />
            <Area
              type="monotone"
              dataKey="windSpeedMax"
              name="最大风速"
              stroke="#2dd4bf"
              strokeWidth={2.2}
              fill={`url(#histWindArea-${uid})`}
              connectNulls
              isAnimationActive={animationsEnabled}
              dot={
                showDots
                  ? { r: dotRadius, fill: "#2dd4bf", stroke: "#0f172a", strokeWidth: 1.5 }
                  : false
              }
              activeDot={{ r: 5, fill: "#2dd4bf", stroke: "#ffffff", strokeWidth: 2 }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 4. HistoryCompareChart: Side-by-side Period A vs Period B comparison
// ---------------------------------------------------------------------------

export interface HistoryCompareChartProps {
  periodALabel: string;
  periodBLabel: string;
  periodADays: HistoricalWeatherDay[];
  periodBDays: HistoricalWeatherDay[];
  temperatureUnit: TemperatureUnit;
  windSpeedUnit: WindSpeedUnit;
  animationsEnabled?: boolean;
}

interface CompareRow {
  metric: string;
  periodA: number;
  periodB: number;
  unit: string;
}

interface CompareTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: CompareRow }>;
  periodALabel: string;
  periodBLabel: string;
}

const CompareTooltip: React.FC<CompareTooltipProps> = ({
  active,
  payload,
  periodALabel,
  periodBLabel,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0].payload;
  const diff = row.periodA - row.periodB;
  return (
    <div className="min-w-[205px] rounded-2xl border border-white/20 bg-slate-950/90 px-3.5 py-2.5 text-xs text-white shadow-2xl backdrop-blur-xl">
      <div className="mb-1.5 border-b border-white/10 pb-1.5 font-medium text-white/95">
        {row.metric}
      </div>
      <div className="space-y-1.5 tabular-nums">
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-white/75">
            <span className="h-2 w-2 rounded-full bg-sky-400" />
            区间 A ({periodALabel})
          </span>
          <span className="font-semibold text-sky-300">
            {row.periodA.toFixed(1)}
            {row.unit}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-white/75">
            <span className="h-2 w-2 rounded-full bg-violet-400" />
            区间 B ({periodBLabel})
          </span>
          <span className="font-semibold text-violet-300">
            {row.periodB.toFixed(1)}
            {row.unit}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-white/10 pt-1.5">
          <span className="text-white/60">差值 (A - B)</span>
          <span
            className={`font-semibold ${
              diff > 0
                ? "text-amber-300"
                : diff < 0
                  ? "text-cyan-300"
                  : "text-white/80"
            }`}
          >
            {formatSignedDelta(diff, 1, row.unit)}
          </span>
        </div>
      </div>
    </div>
  );
};

export const HistoryCompareChart: React.FC<HistoryCompareChartProps> = ({
  periodALabel,
  periodBLabel,
  periodADays,
  periodBDays,
  temperatureUnit,
  windSpeedUnit,
  animationsEnabled = true,
}) => {
  const tempUnitLabel = getTempUnitLabel(temperatureUnit);
  const windUnitLabel = getWindUnitLabel(windSpeedUnit);

  const summaryA = useMemo(() => computeHistoricalSummary(periodADays), [periodADays]);
  const summaryB = useMemo(() => computeHistoricalSummary(periodBDays), [periodBDays]);

  const metrics = useMemo(() => {
    const convT = (c: number | null) =>
      c !== null ? roundTo(convertTemperature(c, temperatureUnit), 1) : null;
    const convW = (k: number | null) =>
      k !== null ? roundTo(convertWindSpeed(k, windSpeedUnit), 1) : null;

    const avgHighA = convT(summaryA.avgHighC);
    const avgHighB = convT(summaryB.avgHighC);
    const avgMeanA = convT(summaryA.avgMeanC);
    const avgMeanB = convT(summaryB.avgMeanC);
    const avgLowA = convT(summaryA.avgLowC);
    const avgLowB = convT(summaryB.avgLowC);

    const precipA = roundTo(summaryA.totalPrecipMm, 1);
    const precipB = roundTo(summaryB.totalPrecipMm, 1);

    const maxWindA = convW(summaryA.maxWindKmh);
    const maxWindB = convW(summaryB.maxWindKmh);
    const avgWindA = convW(summaryA.avgMaxWindKmh);
    const avgWindB = convW(summaryB.avgMaxWindKmh);

    const tempRows: CompareRow[] = [
      {
        metric: "平均最高温",
        periodA: avgHighA ?? 0,
        periodB: avgHighB ?? 0,
        unit: tempUnitLabel,
      },
      {
        metric: "平均日均温",
        periodA: avgMeanA ?? 0,
        periodB: avgMeanB ?? 0,
        unit: tempUnitLabel,
      },
      {
        metric: "平均最低温",
        periodA: avgLowA ?? 0,
        periodB: avgLowB ?? 0,
        unit: tempUnitLabel,
      },
    ];

    const precipRows: CompareRow[] = [
      {
        metric: "累计降水",
        periodA: precipA,
        periodB: precipB,
        unit: " mm",
      },
    ];

    const windRows: CompareRow[] = [
      {
        metric: "峰值风速",
        periodA: maxWindA ?? 0,
        periodB: maxWindB ?? 0,
        unit: ` ${windUnitLabel}`,
      },
      {
        metric: "日均最大风",
        periodA: avgWindA ?? 0,
        periodB: avgWindB ?? 0,
        unit: ` ${windUnitLabel}`,
      },
    ];

    return {
      avgHighA,
      avgHighB,
      avgHighDelta:
        avgHighA !== null && avgHighB !== null ? avgHighA - avgHighB : null,
      avgLowA,
      avgLowB,
      avgLowDelta: avgLowA !== null && avgLowB !== null ? avgLowA - avgLowB : null,
      precipA,
      precipB,
      precipDelta: precipA - precipB,
      maxWindA,
      maxWindB,
      maxWindDelta:
        maxWindA !== null && maxWindB !== null ? maxWindA - maxWindB : null,
      tempRows,
      precipRows,
      windRows,
    };
  }, [summaryA, summaryB, temperatureUnit, windSpeedUnit, tempUnitLabel, windUnitLabel]);

  if (periodADays.length === 0 || periodBDays.length === 0) {
    return (
      <EmptyChartNotice
        message="请先加载两个历史时间区间以查看对比分析图表"
        height={220}
      />
    );
  }

  const deltaCards = [
    {
      label: "平均最高温差",
      aText: metrics.avgHighA !== null ? `${metrics.avgHighA.toFixed(1)}${tempUnitLabel}` : "--",
      bText: metrics.avgHighB !== null ? `${metrics.avgHighB.toFixed(1)}${tempUnitLabel}` : "--",
      delta: metrics.avgHighDelta,
      deltaText: formatSignedDelta(metrics.avgHighDelta, 1, tempUnitLabel),
      positiveWarm: true,
    },
    {
      label: "平均最低温差",
      aText: metrics.avgLowA !== null ? `${metrics.avgLowA.toFixed(1)}${tempUnitLabel}` : "--",
      bText: metrics.avgLowB !== null ? `${metrics.avgLowB.toFixed(1)}${tempUnitLabel}` : "--",
      delta: metrics.avgLowDelta,
      deltaText: formatSignedDelta(metrics.avgLowDelta, 1, tempUnitLabel),
      positiveWarm: true,
    },
    {
      label: "累计降水差",
      aText: `${metrics.precipA.toFixed(1)} mm`,
      bText: `${metrics.precipB.toFixed(1)} mm`,
      delta: metrics.precipDelta,
      deltaText: formatSignedDelta(metrics.precipDelta, 1, " mm"),
      positiveWarm: false,
    },
    {
      label: "最大风速差",
      aText:
        metrics.maxWindA !== null
          ? `${metrics.maxWindA.toFixed(1)} ${windUnitLabel}`
          : "--",
      bText:
        metrics.maxWindB !== null
          ? `${metrics.maxWindB.toFixed(1)} ${windUnitLabel}`
          : "--",
      delta: metrics.maxWindDelta,
      deltaText: formatSignedDelta(metrics.maxWindDelta, 1, ` ${windUnitLabel}`),
      positiveWarm: false,
    },
  ];

  return (
    <div className="space-y-4">
      {/* Legend strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-white/75">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-sky-400" />
            <span className="font-medium text-white/95">区间 A</span>
            <span className="text-white/60">
              {periodALabel} ({periodADays.length}天)
            </span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-violet-400" />
            <span className="font-medium text-white/95">区间 B</span>
            <span className="text-white/60">
              {periodBLabel} ({periodBDays.length}天)
            </span>
          </span>
        </div>
        <span className="text-[11px] text-white/55">差值按 A − B 计算</span>
      </div>

      {/* Summary delta cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {deltaCards.map((card) => {
          const isUp = card.delta !== null && card.delta > 0.05;
          const isDown = card.delta !== null && card.delta < -0.05;
          const badgeClass = isUp
            ? card.positiveWarm
              ? "bg-orange-400/20 text-orange-200 border-orange-300/30"
              : "bg-sky-400/20 text-sky-200 border-sky-300/30"
            : isDown
              ? "bg-cyan-400/20 text-cyan-200 border-cyan-300/30"
              : "bg-white/10 text-white/75 border-white/15";

          return (
            <div
              key={card.label}
              className="rounded-2xl border border-white/12 bg-white/[0.06] p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-white/65">{card.label}</span>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${badgeClass}`}
                >
                  {card.deltaText}
                </span>
              </div>
              <div className="mt-2.5 space-y-1 text-xs tabular-nums">
                <div className="flex items-center justify-between text-white/90">
                  <span className="text-sky-300">区间 A</span>
                  <span className="font-semibold">{card.aText}</span>
                </div>
                <div className="flex items-center justify-between text-white/70">
                  <span className="text-violet-300">区间 B</span>
                  <span className="font-medium">{card.bText}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Side-by-side Recharts comparison charts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Temperature Comparison BarChart */}
        <div className="rounded-2xl border border-white/12 bg-white/[0.04] p-3.5">
          <div className="mb-2 flex items-center justify-between text-xs font-medium text-white/85">
            <span>气温均值对比 ({tempUnitLabel})</span>
            <span className="text-[11px] text-white/50">最高 / 日均 / 最低</span>
          </div>
          <div style={{ width: "100%", height: 210 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={metrics.tempRows}
                margin={{ top: 8, right: 8, left: 2, bottom: 0 }}
                barGap={6}
              >
                <CartesianGrid
                  stroke="rgba(255,255,255,0.08)"
                  strokeDasharray="3 4"
                  vertical={false}
                />
                <XAxis
                  dataKey="metric"
                  tick={{ fill: "rgba(255,255,255,0.72)", fontSize: 11 }}
                  axisLine={{ stroke: "rgba(255,255,255,0.14)" }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: "rgba(255,255,255,0.62)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => `${Math.round(v)}°`}
                />
                <Tooltip
                  content={
                    <CompareTooltip
                      periodALabel={periodALabel}
                      periodBLabel={periodBLabel}
                    />
                  }
                  cursor={{ fill: "rgba(255,255,255,0.06)" }}
                />
                <Bar
                  dataKey="periodA"
                  name="区间 A"
                  fill="#38bdf8"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={26}
                  isAnimationActive={animationsEnabled}
                />
                <Bar
                  dataKey="periodB"
                  name="区间 B"
                  fill="#a78bfa"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={26}
                  isAnimationActive={animationsEnabled}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Precipitation & Wind Comparison (separate true-scale charts) */}
        <div className="flex flex-col gap-3">
          <div className="rounded-2xl border border-white/12 bg-white/[0.04] p-3.5">
            <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-white/85">
              <span>累计降水量对比 (mm)</span>
              <span className="tabular-nums text-[11px] text-white/55">
                降水日数：{summaryA.rainyDays}天 vs {summaryB.rainyDays}天
              </span>
            </div>
            <div style={{ width: "100%", height: 82 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={metrics.precipRows}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 4, bottom: 0 }}
                  barGap={6}
                >
                  <CartesianGrid
                    stroke="rgba(255,255,255,0.08)"
                    strokeDasharray="3 4"
                    horizontal={false}
                  />
                  <XAxis
                    type="number"
                    tick={{ fill: "rgba(255,255,255,0.6)", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    domain={[
                      0,
                      Math.max(metrics.precipA, metrics.precipB, 2) * 1.15,
                    ]}
                  />
                  <YAxis
                    type="category"
                    dataKey="metric"
                    tick={{ fill: "rgba(255,255,255,0.75)", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    width={62}
                  />
                  <Tooltip
                    content={
                      <CompareTooltip
                        periodALabel={periodALabel}
                        periodBLabel={periodBLabel}
                      />
                    }
                    cursor={{ fill: "rgba(255,255,255,0.06)" }}
                  />
                  <Bar
                    dataKey="periodA"
                    name="区间 A"
                    fill="#38bdf8"
                    radius={[0, 6, 6, 0]}
                    barSize={14}
                    isAnimationActive={animationsEnabled}
                  />
                  <Bar
                    dataKey="periodB"
                    name="区间 B"
                    fill="#a78bfa"
                    radius={[0, 6, 6, 0]}
                    barSize={14}
                    isAnimationActive={animationsEnabled}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-2xl border border-white/12 bg-white/[0.04] p-3.5">
            <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-white/85">
              <span>最大风速对比 ({windUnitLabel})</span>
              <span className="text-[11px] text-white/55">峰值 / 日均最大</span>
            </div>
            <div style={{ width: "100%", height: 102 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={metrics.windRows}
                  layout="vertical"
                  margin={{ top: 2, right: 16, left: 4, bottom: 0 }}
                  barGap={4}
                >
                  <CartesianGrid
                    stroke="rgba(255,255,255,0.08)"
                    strokeDasharray="3 4"
                    horizontal={false}
                  />
                  <XAxis
                    type="number"
                    tick={{ fill: "rgba(255,255,255,0.6)", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    domain={[0, "dataMax + 4"]}
                  />
                  <YAxis
                    type="category"
                    dataKey="metric"
                    tick={{ fill: "rgba(255,255,255,0.75)", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    width={62}
                  />
                  <Tooltip
                    content={
                      <CompareTooltip
                        periodALabel={periodALabel}
                        periodBLabel={periodBLabel}
                      />
                    }
                    cursor={{ fill: "rgba(255,255,255,0.06)" }}
                  />
                  <Bar
                    dataKey="periodA"
                    name="区间 A"
                    fill="#38bdf8"
                    radius={[0, 5, 5, 0]}
                    barSize={11}
                    isAnimationActive={animationsEnabled}
                  />
                  <Bar
                    dataKey="periodB"
                    name="区间 B"
                    fill="#a78bfa"
                    radius={[0, 5, 5, 0]}
                    barSize={11}
                    isAnimationActive={animationsEnabled}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
