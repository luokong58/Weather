import React, { useId, useMemo } from "react";
import {
  Area,
  AreaChart,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CloudRain, Compass, Droplets, Wind } from "lucide-react";
import type { HourlyForecastPoint, WindSpeedUnit } from "@/types/weather";
import {
  convertWindSpeed,
  formatCityHour,
  formatWindDirection,
} from "@/utils/units";
import { getWmoInfo } from "@/utils/wmo";

export interface PrecipWindChartProps {
  hourly: HourlyForecastPoint[];
  windSpeedUnit: WindSpeedUnit;
  mode: "precip" | "wind";
  height?: number;
}

interface PrecipWindPoint {
  time: string;
  hourLabel: string;
  dayTag: string;
  precipMm: number;
  precipProb: number;
  windSpeed: number;
  windDir: number | null;
  windDirLabel: string;
  weatherLabel: string;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: PrecipWindPoint }>;
  mode: "precip" | "wind";
  windUnitLabel: string;
}

function getWindUnitLabel(unit: WindSpeedUnit): string {
  if (unit === "ms") return "m/s";
  if (unit === "mph") return "mph";
  return "km/h";
}

const PrecipWindTooltip: React.FC<CustomTooltipProps> = ({
  active,
  payload,
  mode,
  windUnitLabel,
}) => {
  if (!active || !payload || payload.length === 0) {
    return null;
  }
  const point = payload[0]?.payload;
  if (!point) return null;

  return (
    <div className="min-w-[172px] rounded-2xl border border-white/20 bg-slate-950/85 px-3.5 py-2.5 text-xs text-white shadow-2xl backdrop-blur-xl">
      <div className="mb-2 flex items-center justify-between gap-3 border-b border-white/10 pb-1.5">
        <span className="font-medium text-white/85 tabular-nums">
          {point.dayTag ? `${point.dayTag} ` : ""}
          {point.hourLabel}
        </span>
        <span className="text-white/70">{point.weatherLabel}</span>
      </div>

      {mode === "precip" ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-white/70">
              <Droplets className="h-3.5 w-3.5 text-sky-300" />
              降水概率
            </span>
            <span className="font-semibold text-sky-200 tabular-nums">
              {point.precipProb}%
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-white/70">
              <CloudRain className="h-3.5 w-3.5 text-blue-400" />
              降水量
            </span>
            <span className="font-semibold text-white tabular-nums">
              {point.precipMm.toFixed(1)} mm
            </span>
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-white/70">
              <Wind className="h-3.5 w-3.5 text-teal-300" />
              风速
            </span>
            <span className="font-semibold text-teal-200 tabular-nums">
              {point.windSpeed.toFixed(1)} {windUnitLabel}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-white/70">
              <Compass className="h-3.5 w-3.5 text-sky-300" />
              风向
            </span>
            <span className="font-medium text-white/90 tabular-nums">
              {point.windDirLabel}
              {point.windDir !== null ? ` (${Math.round(point.windDir)}°)` : ""}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};

export const PrecipWindChart: React.FC<PrecipWindChartProps> = ({
  hourly,
  windSpeedUnit,
  mode,
  height = 215,
}) => {
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const precipBarGradId = `precip-bar-${safeId}`;
  const windAreaGradId = `wind-area-${safeId}`;
  const windUnitLabel = getWindUnitLabel(windSpeedUnit);

  const chartData = useMemo<PrecipWindPoint[]>(() => {
    return hourly.map((pt) => {
      const wmo = getWmoInfo(pt.weatherCode, pt.isDay);
      const dayMatch = pt.time.match(/^(\d{4})-(\d{2})-(\d{2})/);
      const dayTag = dayMatch ? `${dayMatch[2]}/${dayMatch[3]}` : "";

      const precipMm =
        pt.precipitation !== null &&
        pt.precipitation !== undefined &&
        Number.isFinite(pt.precipitation)
          ? Number(Math.max(0, pt.precipitation).toFixed(2))
          : 0;

      const precipProb =
        pt.precipitationProbability !== null &&
        pt.precipitationProbability !== undefined &&
        Number.isFinite(pt.precipitationProbability)
          ? Math.min(100, Math.max(0, Math.round(pt.precipitationProbability)))
          : 0;

      const windSpeed =
        pt.windSpeed10m !== null &&
        pt.windSpeed10m !== undefined &&
        Number.isFinite(pt.windSpeed10m)
          ? Number(Math.max(0, convertWindSpeed(pt.windSpeed10m, windSpeedUnit)).toFixed(1))
          : 0;

      const windDir =
        pt.windDirection10m !== null &&
        pt.windDirection10m !== undefined &&
        Number.isFinite(pt.windDirection10m)
          ? pt.windDirection10m
          : null;

      return {
        time: pt.time,
        hourLabel: formatCityHour(pt.time),
        dayTag,
        precipMm,
        precipProb,
        windSpeed,
        windDir,
        windDirLabel: formatWindDirection(windDir, true),
        weatherLabel: wmo.labelZh,
      };
    });
  }, [hourly, windSpeedUnit]);

  const maxPrecipDomain = useMemo(() => {
    const maxVal = chartData.reduce((acc, item) => Math.max(acc, item.precipMm), 0);
    return Math.max(2, Math.ceil(maxVal * 1.35));
  }, [chartData]);

  const maxWindDomain = useMemo(() => {
    const maxVal = chartData.reduce((acc, item) => Math.max(acc, item.windSpeed), 0);
    return Math.max(8, Math.ceil(maxVal * 1.25));
  }, [chartData]);

  if (chartData.length === 0) {
    return (
      <div
        className="flex items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-sm text-white/55"
        style={{ height }}
      >
        {mode === "precip" ? "暂无逐小时降水数据" : "暂无逐小时风速数据"}
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="mb-2 flex items-center justify-end gap-4 text-[11px] text-white/65">
        {mode === "precip" ? (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-sky-500/80" />
              降水量 (mm)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3.5 rounded-full bg-cyan-200" />
              降水概率 (%)
            </span>
          </>
        ) : (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-teal-300" />
            10米风速 ({windUnitLabel})
          </span>
        )}
      </div>

      <div style={{ width: "100%", height }}>
        <ResponsiveContainer width="100%" height="100%">
          {mode === "precip" ? (
            <ComposedChart
              data={chartData}
              margin={{ top: 8, right: 8, left: 2, bottom: 2 }}
            >
              <defs>
                <linearGradient id={precipBarGradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#38bdf8" stopOpacity={0.92} />
                  <stop offset="100%" stopColor="#0284c7" stopOpacity={0.35} />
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
                yAxisId="prob"
                domain={[0, 100]}
                ticks={[0, 25, 50, 75, 100]}
                tick={{ fill: "rgba(186, 230, 253, 0.65)", fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(val: number) => `${val}%`}
                width={42}
              />

              <YAxis
                yAxisId="mm"
                orientation="right"
                domain={[0, maxPrecipDomain]}
                tick={{ fill: "rgba(255, 255, 255, 0.52)", fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(val: number) => `${val}mm`}
                width={44}
              />

              <Tooltip
                cursor={{ fill: "rgba(255, 255, 255, 0.06)" }}
                content={
                  <PrecipWindTooltip
                    mode="precip"
                    windUnitLabel={windUnitLabel}
                  />
                }
              />

              <Bar
                yAxisId="mm"
                dataKey="precipMm"
                name="降水量"
                fill={`url(#${precipBarGradId})`}
                radius={[5, 5, 0, 0]}
                maxBarSize={18}
                isAnimationActive={false}
              />

              <Line
                yAxisId="prob"
                type="monotone"
                dataKey="precipProb"
                name="降水概率"
                stroke="#a5f3fc"
                strokeWidth={2.2}
                dot={false}
                isAnimationActive={false}
                activeDot={{
                  r: 4.5,
                  fill: "#ffffff",
                  stroke: "#38bdf8",
                  strokeWidth: 2,
                }}
              />
            </ComposedChart>
          ) : (
            <AreaChart
              data={chartData}
              margin={{ top: 8, right: 12, left: 2, bottom: 2 }}
            >
              <defs>
                <linearGradient id={windAreaGradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#2dd4bf" stopOpacity={0.42} />
                  <stop offset="65%" stopColor="#38bdf8" stopOpacity={0.14} />
                  <stop offset="100%" stopColor="#38bdf8" stopOpacity={0.01} />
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
                domain={[0, maxWindDomain]}
                tick={{ fill: "rgba(255, 255, 255, 0.58)", fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(val: number) => `${val}`}
                width={38}
              />

              <Tooltip
                cursor={{
                  stroke: "rgba(255, 255, 255, 0.28)",
                  strokeWidth: 1,
                  strokeDasharray: "4 4",
                }}
                content={
                  <PrecipWindTooltip
                    mode="wind"
                    windUnitLabel={windUnitLabel}
                  />
                }
              />

              <Area
                type="monotone"
                dataKey="windSpeed"
                name="风速"
                stroke="#2dd4bf"
                strokeWidth={2.3}
                fill={`url(#${windAreaGradId})`}
                isAnimationActive={false}
                activeDot={{
                  r: 4.5,
                  fill: "#ffffff",
                  stroke: "#2dd4bf",
                  strokeWidth: 2,
                }}
              />
            </AreaChart>
          )}
        </ResponsiveContainer>
      </div>
    </div>
  );
};

export default PrecipWindChart;
