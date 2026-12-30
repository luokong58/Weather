import React, { useId, useMemo } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Droplets } from "lucide-react";
import { WeatherIcon } from "@/animations/WeatherIcon";
import type { HourlyForecastPoint, TemperatureUnit } from "@/types/weather";
import { convertTemperature, formatCityHour } from "@/utils/units";
import { getWmoInfo } from "@/utils/wmo";

export interface HourlyTempChartProps {
  hourly: HourlyForecastPoint[];
  temperatureUnit: TemperatureUnit;
  height?: number;
}

interface TempChartPoint {
  time: string;
  hourLabel: string;
  dayTag: string;
  temp: number;
  apparent: number | null;
  precipProb: number | null;
  weatherCode: number;
  isDay: boolean;
  weatherLabel: string;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: TempChartPoint }>;
  unitSuffix: string;
}

const TempGlassTooltip: React.FC<CustomTooltipProps> = ({
  active,
  payload,
  unitSuffix,
}) => {
  if (!active || !payload || payload.length === 0) {
    return null;
  }
  const point = payload[0]?.payload;
  if (!point) return null;

  return (
    <div className="min-w-[168px] rounded-2xl border border-white/20 bg-slate-950/85 px-3.5 py-2.5 text-xs text-white shadow-2xl backdrop-blur-xl">
      <div className="mb-2 flex items-center justify-between gap-3 border-b border-white/10 pb-1.5">
        <span className="font-medium text-white/85 tabular-nums">
          {point.dayTag ? `${point.dayTag} ` : ""}
          {point.hourLabel}
        </span>
        <div className="flex items-center gap-1.5 text-white/80">
          <WeatherIcon
            weatherCode={point.weatherCode}
            isDay={point.isDay}
            size={18}
            animated={false}
          />
          <span>{point.weatherLabel}</span>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-white/70">
            <span className="h-2 w-2 rounded-full bg-amber-400" />
            温度
          </span>
          <span className="font-semibold text-white tabular-nums">
            {point.temp.toFixed(1)}
            {unitSuffix}
          </span>
        </div>

        {point.apparent !== null && (
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-white/70">
              <span className="h-0.5 w-2.5 border-t border-dashed border-sky-200" />
              体感温度
            </span>
            <span className="font-medium text-sky-200 tabular-nums">
              {point.apparent.toFixed(1)}
              {unitSuffix}
            </span>
          </div>
        )}

        {point.precipProb !== null && (
          <div className="flex items-center justify-between gap-4 pt-0.5">
            <span className="flex items-center gap-1 text-white/70">
              <Droplets className="h-3 w-3 text-sky-400" />
              降水概率
            </span>
            <span className="font-medium text-sky-300 tabular-nums">
              {Math.round(point.precipProb)}%
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

export const HourlyTempChart: React.FC<HourlyTempChartProps> = ({
  hourly,
  temperatureUnit,
  height = 220,
}) => {
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const fillGradientId = `hourly-temp-fill-${safeId}`;
  const strokeGradientId = `hourly-temp-stroke-${safeId}`;
  const unitSuffix = temperatureUnit === "fahrenheit" ? "°F" : "°C";

  const chartData = useMemo<TempChartPoint[]>(() => {
    return hourly.map((pt) => {
      const wmo = getWmoInfo(pt.weatherCode, pt.isDay);
      const dayMatch = pt.time.match(/^(\d{4})-(\d{2})-(\d{2})/);
      const dayTag = dayMatch ? `${dayMatch[2]}/${dayMatch[3]}` : "";
      const convertedTemp = convertTemperature(pt.temperature2m, temperatureUnit);
      const convertedApparent =
        pt.apparentTemperature !== null &&
        pt.apparentTemperature !== undefined &&
        Number.isFinite(pt.apparentTemperature)
          ? convertTemperature(pt.apparentTemperature, temperatureUnit)
          : null;

      return {
        time: pt.time,
        hourLabel: formatCityHour(pt.time),
        dayTag,
        temp: Number(convertedTemp.toFixed(1)),
        apparent:
          convertedApparent !== null ? Number(convertedApparent.toFixed(1)) : null,
        precipProb:
          pt.precipitationProbability !== null &&
          pt.precipitationProbability !== undefined &&
          Number.isFinite(pt.precipitationProbability)
            ? pt.precipitationProbability
            : null,
        weatherCode: pt.weatherCode,
        isDay: pt.isDay,
        weatherLabel: wmo.labelZh,
      };
    });
  }, [hourly, temperatureUnit]);

  const yDomain = useMemo<[number, number]>(() => {
    if (chartData.length === 0) return [0, 30];
    let minVal = Infinity;
    let maxVal = -Infinity;
    for (const pt of chartData) {
      if (pt.temp < minVal) minVal = pt.temp;
      if (pt.temp > maxVal) maxVal = pt.temp;
      if (pt.apparent !== null) {
        if (pt.apparent < minVal) minVal = pt.apparent;
        if (pt.apparent > maxVal) maxVal = pt.apparent;
      }
    }
    if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
      return [0, 30];
    }
    const pad = Math.max(2, Math.ceil((maxVal - minVal) * 0.18));
    return [Math.floor(minVal - pad), Math.ceil(maxVal + pad)];
  }, [chartData]);

  if (chartData.length === 0) {
    return (
      <div
        className="flex items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-sm text-white/55"
        style={{ height }}
      >
        暂无逐小时温度数据
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="mb-2 flex items-center justify-end gap-4 text-[11px] text-white/65">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-amber-400" />
          温度 ({unitSuffix})
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3.5 border-t border-dashed border-sky-200/80" />
          体感温度
        </span>
      </div>

      <div style={{ width: "100%", height }}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={chartData}
            margin={{ top: 8, right: 12, left: 2, bottom: 2 }}
          >
            <defs>
              <linearGradient id={fillGradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#fbbf24" stopOpacity={0.42} />
                <stop offset="55%" stopColor="#38bdf8" stopOpacity={0.18} />
                <stop offset="100%" stopColor="#38bdf8" stopOpacity={0.01} />
              </linearGradient>
              <linearGradient id={strokeGradientId} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#38bdf8" />
                <stop offset="50%" stopColor="#fbbf24" />
                <stop offset="100%" stopColor="#fb923c" />
              </linearGradient>
            </defs>

            <CartesianGrid
              stroke="rgba(255, 255, 255, 0.08)"
              strokeDasharray="3 4"
              vertical={false}
            />

            <XAxis
              dataKey="hourLabel"
              tick={{ fill: "rgba(255, 255, 255, 0.62)", fontSize: 11 }}
              axisLine={{ stroke: "rgba(255, 255, 255, 0.12)" }}
              tickLine={false}
              minTickGap={34}
              dy={6}
            />

            <YAxis
              domain={yDomain}
              tick={{ fill: "rgba(255, 255, 255, 0.58)", fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(value: number) => `${Math.round(value)}°`}
              width={44}
            />

            <Tooltip
              cursor={{
                stroke: "rgba(255, 255, 255, 0.28)",
                strokeWidth: 1,
                strokeDasharray: "4 4",
              }}
              content={<TempGlassTooltip unitSuffix={unitSuffix} />}
            />

            <Area
              type="monotone"
              dataKey="temp"
              name="温度"
              stroke={`url(#${strokeGradientId})`}
              strokeWidth={2.5}
              fill={`url(#${fillGradientId})`}
              isAnimationActive={false}
              activeDot={{
                r: 5,
                fill: "#ffffff",
                stroke: "#fbbf24",
                strokeWidth: 2,
              }}
            />

            <Area
              type="monotone"
              dataKey="apparent"
              name="体感温度"
              stroke="rgba(186, 230, 253, 0.76)"
              strokeWidth={1.75}
              strokeDasharray="5 4"
              fill="none"
              connectNulls
              isAnimationActive={false}
              activeDot={{
                r: 4,
                fill: "#bae6fd",
                stroke: "rgba(15, 23, 42, 0.9)",
                strokeWidth: 1.5,
              }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

export default HourlyTempChart;
