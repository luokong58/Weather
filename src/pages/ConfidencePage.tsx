import React, { useEffect, useId, useMemo, useRef } from "react";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock,
  Database,
  FlaskConical,
  GitCompareArrows,
  Layers,
  MapPin,
  RefreshCw,
  Server,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  EmptyState,
  ErrorState,
  GlassBadge,
  GlassButton,
  GlassCard,
} from "@/components/GlassPrimitives";
import type { GlassBadgeProps } from "@/components/GlassPrimitives";
import { useV2Store } from "@/stores/useV2Store";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type {
  DataSourceStatusRecord,
  EnsembleSpreadPoint,
  ForecastVerificationRecord,
  ModelComparisonPoint,
} from "@/types/v2";
import type { TemperatureUnit } from "@/types/weather";
import {
  convertTemperature,
  formatCityHour,
  formatUpdatedTime,
} from "@/utils/units";

const FALLBACK_SCIENTIFIC_DISCLAIMER =
  "科学说明：多模型一致性与集合离散度仅反映不同数值天气模型间的分歧程度，不等同于预报准确率；真实误差需通过历史预报归档与后续观测的持续验证（MAE）逐步评估，本软件绝不伪造置信度评分。";

function convertTempDelta(deltaC: number, unit: TemperatureUnit): number {
  return unit === "fahrenheit" ? (deltaC * 9) / 5 : deltaC;
}

function formatTempDelta(
  deltaC: number | null | undefined,
  unit: TemperatureUnit
): string {
  if (deltaC === null || deltaC === undefined || !Number.isFinite(deltaC)) {
    return "--";
  }
  const val = convertTempDelta(deltaC, unit);
  const suffix = unit === "fahrenheit" ? "°F" : "°C";
  return `${val.toFixed(2)} ${suffix}`;
}

function formatExactTemp(
  tempC: number | null | undefined,
  unit: TemperatureUnit
): string {
  if (tempC === null || tempC === undefined || !Number.isFinite(tempC)) {
    return "--";
  }
  const val = convertTemperature(tempC, unit);
  const suffix = unit === "fahrenheit" ? "°F" : "°C";
  return `${val.toFixed(1)}${suffix}`;
}

function formatAxisTimeLabel(isoLocal: string): { axis: string; full: string } {
  const hour = formatCityHour(isoLocal);
  const dateMatch = isoLocal.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (dateMatch) {
    const dayTag = `${dateMatch[2]}/${dateMatch[3]}`;
    const axis = hour === "00:00" ? `${dayTag} 00:00` : hour;
    return { axis, full: `${dayTag} ${hour}` };
  }
  return { axis: hour, full: isoLocal };
}

function formatDataDelay(delaySeconds: number | null | undefined): string {
  if (
    delaySeconds === null ||
    delaySeconds === undefined ||
    !Number.isFinite(delaySeconds)
  ) {
    return "--";
  }
  const sec = Math.max(0, Math.round(delaySeconds));
  if (sec >= 3600) {
    const hrs = (sec / 3600).toFixed(1);
    return `${sec} s (${hrs} h)`;
  }
  if (sec >= 120) {
    const mins = Math.round(sec / 60);
    return `${sec} s (${mins} min)`;
  }
  return `${sec} s`;
}

function getSourceStatusMeta(status: string): {
  label: string;
  tone: NonNullable<GlassBadgeProps["tone"]>;
  dotClass: string;
} {
  const normalized = status.trim().toLowerCase();
  switch (normalized) {
    case "healthy":
      return {
        label: "healthy",
        tone: "success",
        dotClass: "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]",
      };
    case "degraded":
      return {
        label: "degraded",
        tone: "warning",
        dotClass: "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.75)]",
      };
    case "offline":
      return {
        label: "offline",
        tone: "danger",
        dotClass: "bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.75)]",
      };
    default:
      return {
        label: status || "unknown",
        tone: "default",
        dotClass: "bg-white/50",
      };
  }
}

function getAgreementTone(
  avgSpreadC: number | null | undefined
): NonNullable<GlassBadgeProps["tone"]> {
  if (
    avgSpreadC === null ||
    avgSpreadC === undefined ||
    !Number.isFinite(avgSpreadC)
  ) {
    return "default";
  }
  if (avgSpreadC < 1.2) return "success";
  if (avgSpreadC <= 2.5) return "warning";
  return "danger";
}

function getErrorBadgeTone(
  absErrorC: number | null | undefined
): NonNullable<GlassBadgeProps["tone"]> {
  if (
    absErrorC === null ||
    absErrorC === undefined ||
    !Number.isFinite(absErrorC)
  ) {
    return "default";
  }
  if (absErrorC <= 1.5) return "success";
  if (absErrorC <= 3.0) return "warning";
  return "danger";
}

// ============================================================================
// Chart Data & Custom Tooltips
// ============================================================================

interface MultiModelChartDatum {
  time: string;
  axisLabel: string;
  fullLabel: string;
  ecmwf: number | null;
  gfs: number | null;
  icon: number | null;
  spreadDisplay: number;
  ecmwfPrecipProb: number | null;
  gfsPrecipProb: number | null;
  iconPrecipProb: number | null;
}

interface MultiModelTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: MultiModelChartDatum }>;
  unitSuffix: string;
}

const MultiModelTooltip: React.FC<MultiModelTooltipProps> = ({
  active,
  payload,
  unitSuffix,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;

  return (
    <div className="min-w-[196px] rounded-2xl border border-white/20 bg-slate-950/90 px-3.5 py-2.5 text-xs text-white shadow-2xl backdrop-blur-xl">
      <div className="mb-2 flex items-center justify-between gap-3 border-b border-white/10 pb-1.5">
        <span className="font-semibold text-white/90 tabular-nums">{pt.fullLabel}</span>
        <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10.5px] text-amber-200 tabular-nums">
          分歧 {pt.spreadDisplay.toFixed(1)}
          {unitSuffix}
        </span>
      </div>

      <div className="space-y-1.5 tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-white/75">
            <span className="h-2 w-2 rounded-full bg-sky-400" />
            ECMWF IFS 0.25°
          </span>
          <span className="font-semibold text-sky-200">
            {pt.ecmwf !== null ? `${pt.ecmwf.toFixed(1)}${unitSuffix}` : "--"}
          </span>
        </div>

        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-white/75">
            <span className="h-2 w-2 rounded-full bg-amber-400" />
            NOAA GFS
          </span>
          <span className="font-semibold text-amber-200">
            {pt.gfs !== null ? `${pt.gfs.toFixed(1)}${unitSuffix}` : "--"}
          </span>
        </div>

        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-white/75">
            <span className="h-2 w-2 rounded-full bg-violet-400" />
            DWD ICON
          </span>
          <span className="font-semibold text-violet-200">
            {pt.icon !== null ? `${pt.icon.toFixed(1)}${unitSuffix}` : "--"}
          </span>
        </div>
      </div>

      {(pt.ecmwfPrecipProb !== null ||
        pt.gfsPrecipProb !== null ||
        pt.iconPrecipProb !== null) && (
        <div className="mt-2 border-t border-white/10 pt-1.5 text-[10.5px] text-white/60 tabular-nums">
          降水概率：EC {pt.ecmwfPrecipProb !== null ? `${Math.round(pt.ecmwfPrecipProb)}%` : "--"} · GFS{" "}
          {pt.gfsPrecipProb !== null ? `${Math.round(pt.gfsPrecipProb)}%` : "--"} · ICON{" "}
          {pt.iconPrecipProb !== null ? `${Math.round(pt.iconPrecipProb)}%` : "--"}
        </div>
      )}
    </div>
  );
};

interface EnsembleChartDatum {
  time: string;
  axisLabel: string;
  fullLabel: string;
  p10: number;
  median: number;
  p90: number;
  bandRange: [number, number];
  bandWidth: number;
  stdDev: number;
  memberCount: number;
}

interface EnsembleTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: EnsembleChartDatum }>;
  unitSuffix: string;
}

const EnsembleTooltip: React.FC<EnsembleTooltipProps> = ({
  active,
  payload,
  unitSuffix,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;

  return (
    <div className="min-w-[196px] rounded-2xl border border-white/20 bg-slate-950/90 px-3.5 py-2.5 text-xs text-white shadow-2xl backdrop-blur-xl">
      <div className="mb-2 flex items-center justify-between gap-3 border-b border-white/10 pb-1.5">
        <span className="font-semibold text-white/90 tabular-nums">{pt.fullLabel}</span>
        <span className="text-[10.5px] text-white/55 tabular-nums">
          {pt.memberCount} 成员
        </span>
      </div>

      <div className="space-y-1.5 tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="text-white/70">P90 上限</span>
          <span className="font-medium text-sky-200">
            {pt.p90.toFixed(1)}
            {unitSuffix}
          </span>
        </div>

        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-white/90">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            中位数 (P50)
          </span>
          <span className="font-semibold text-emerald-200">
            {pt.median.toFixed(1)}
            {unitSuffix}
          </span>
        </div>

        <div className="flex items-center justify-between gap-4">
          <span className="text-white/70">P10 下限</span>
          <span className="font-medium text-indigo-200">
            {pt.p10.toFixed(1)}
            {unitSuffix}
          </span>
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-white/10 pt-1.5 text-[11px] text-white/65">
          <span>P10–P90 区间 / 标准差 σ</span>
          <span className="font-medium text-white/85">
            {pt.bandWidth.toFixed(1)}
            {unitSuffix} / ±{pt.stdDev.toFixed(2)}
            {unitSuffix}
          </span>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// Sub-components
// ============================================================================

interface DataSourceCardProps {
  source: DataSourceStatusRecord;
  timezone: string;
}

const DataSourceCard: React.FC<DataSourceCardProps> = ({ source, timezone }) => {
  const statusMeta = getSourceStatusMeta(source.status);
  const updatedIso = source.lastSuccessAt || source.updatedAt;

  return (
    <div className="flex flex-col justify-between gap-3 rounded-2xl border border-white/12 bg-white/[0.055] p-3.5 transition-colors hover:border-white/20 hover:bg-white/[0.08]">
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className={`h-2 w-2 shrink-0 rounded-full ${statusMeta.dotClass}`} />
            <h3 className="truncate text-[13px] font-semibold text-white">
              {source.displayName}
            </h3>
          </div>
          <p className="mt-1 truncate text-[11px] text-white/55">
            模型版本：{source.modelVersion || "未知"}
          </p>
        </div>

        <GlassBadge tone={statusMeta.tone} className="shrink-0">
          {statusMeta.label}
        </GlassBadge>
      </div>

      <div className="grid grid-cols-3 gap-2 rounded-xl border border-white/[0.08] bg-black/20 px-2.5 py-2 text-[11px] tabular-nums">
        <div>
          <div className="text-[10px] text-white/45">接口延迟</div>
          <div className="mt-0.5 font-semibold text-white/90">
            {source.latencyMs !== null && source.latencyMs !== undefined
              ? `${Math.round(source.latencyMs)} ms`
              : "--"}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-white/45">数据延迟</div>
          <div className="mt-0.5 font-semibold text-white/90">
            {formatDataDelay(source.dataDelaySeconds)}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-white/45">最近更新</div>
          <div className="mt-0.5 truncate font-semibold text-white/90" title={updatedIso}>
            {updatedIso ? formatUpdatedTime(updatedIso, timezone) : "--"}
          </div>
        </div>
      </div>

      {source.lastError && source.lastError.trim().length > 0 && (
        <div className="flex items-start gap-1.5 rounded-xl border border-rose-400/25 bg-rose-500/10 px-2.5 py-1.5 text-[11px] leading-snug text-rose-100/90">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" aria-hidden="true" />
          <span className="line-clamp-2 break-words">{source.lastError}</span>
        </div>
      )}
    </div>
  );
};

interface VerificationRowProps {
  record: ForecastVerificationRecord;
  tempUnit: TemperatureUnit;
  timezone: string;
}

const VerificationRow: React.FC<VerificationRowProps> = ({
  record,
  tempUnit,
  timezone,
}) => {
  const maxErrTone = getErrorBadgeTone(record.tempMaxAbsError);
  const minErrTone = getErrorBadgeTone(record.tempMinAbsError);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.045] px-3.5 py-3 text-xs transition-colors hover:bg-white/[0.08]">
      <div className="min-w-[160px] space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-white tabular-nums">{record.targetDate}</span>
          <GlassBadge tone="default" className="text-[10px] px-2 py-0.5">
            提前 {record.leadDays} 天
          </GlassBadge>
        </div>
        <div className="text-[11px] text-white/55">
          模型：{record.modelName}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-4 tabular-nums">
        {/* Max Temp Verification */}
        <div className="space-y-0.5">
          <div className="text-[10.5px] text-white/50">最高温（预报 / 实测）</div>
          <div className="flex items-center gap-2">
            <span className="text-white/90">
              {formatExactTemp(record.predictedTempMax, tempUnit)} /{" "}
              {formatExactTemp(record.observedTempMax, tempUnit)}
            </span>
            {record.tempMaxAbsError !== null && record.tempMaxAbsError !== undefined && (
              <GlassBadge tone={maxErrTone} className="text-[10px] px-2 py-0.5">
                误差 {formatTempDelta(record.tempMaxAbsError, tempUnit)}
              </GlassBadge>
            )}
          </div>
        </div>

        {/* Min Temp Verification */}
        <div className="space-y-0.5">
          <div className="text-[10.5px] text-white/50">最低温（预报 / 实测）</div>
          <div className="flex items-center gap-2">
            <span className="text-white/90">
              {formatExactTemp(record.predictedTempMin, tempUnit)} /{" "}
              {formatExactTemp(record.observedTempMin, tempUnit)}
            </span>
            {record.tempMinAbsError !== null && record.tempMinAbsError !== undefined && (
              <GlassBadge tone={minErrTone} className="text-[10px] px-2 py-0.5">
                误差 {formatTempDelta(record.tempMinAbsError, tempUnit)}
              </GlassBadge>
            )}
          </div>
        </div>

        {/* Precip Verification (if present) */}
        {(record.predictedPrecipSum !== null || record.observedPrecipSum !== null) && (
          <div className="space-y-0.5">
            <div className="text-[10.5px] text-white/50">降水（预报 / 实测）</div>
            <div className="flex items-center gap-2 text-white/85">
              <span>
                {record.predictedPrecipSum !== null && record.predictedPrecipSum !== undefined
                  ? `${record.predictedPrecipSum.toFixed(1)}mm`
                  : "--"}{" "}
                /{" "}
                {record.observedPrecipSum !== null && record.observedPrecipSum !== undefined
                  ? `${record.observedPrecipSum.toFixed(1)}mm`
                  : "--"}
              </span>
              {record.precipAbsError !== null && record.precipAbsError !== undefined && (
                <span className="text-[11px] text-sky-200/85">
                  (±{record.precipAbsError.toFixed(1)} mm)
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="text-right text-[10.5px] text-white/50 tabular-nums">
        <div className="truncate max-w-[180px]" title={record.observationSource}>
          观测源：{record.observationSource}
        </div>
        <div>验证于 {formatUpdatedTime(record.verifiedAt, timezone)}</div>
      </div>
    </div>
  );
};

const ConfidenceSkeleton: React.FC<{ reduceMotion: boolean }> = ({ reduceMotion }) => {
  const pulseClass = reduceMotion ? "" : "animate-pulse";

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="正在加载气象可信度报告..."
      className="mx-auto max-w-[1060px] space-y-4 pb-6"
    >
      <GlassCard className={`p-4 sm:p-5 ${pulseClass}`}>
        <div className="h-4 w-48 rounded bg-sky-300/20" />
        <div className="mt-2 h-3.5 w-full rounded bg-white/12" />
        <div className="mt-1.5 h-3.5 w-3/4 rounded bg-white/10" />
      </GlassCard>

      <GlassCard className={`p-4 sm:p-5 ${pulseClass}`}>
        <div className="mb-3 h-4 w-44 rounded bg-white/15" />
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={`ds-skel-${idx}`}
              className="h-28 rounded-2xl border border-white/10 bg-white/[0.05] p-3.5"
            />
          ))}
        </div>
      </GlassCard>

      <GlassCard className={`p-4 sm:p-5 ${pulseClass}`}>
        <div className="mb-3 h-4 w-52 rounded bg-white/15" />
        <div className="h-[240px] w-full rounded-2xl bg-white/[0.06]" />
      </GlassCard>

      <GlassCard className={`p-4 sm:p-5 ${pulseClass}`}>
        <div className="mb-3 h-4 w-52 rounded bg-white/15" />
        <div className="h-[240px] w-full rounded-2xl bg-white/[0.06]" />
      </GlassCard>
    </div>
  );
};

// ============================================================================
// Main Page Component
// ============================================================================

export const ConfidencePage: React.FC = () => {
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const ensembleBandGradientId = `confidence-ensemble-band-${safeId}`;

  const cities = useWeatherStore((s) => s.cities);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const settings = useWeatherStore((s) => s.settings);
  const setActiveTab = useWeatherStore((s) => s.setActiveTab);

  const confidenceByCity = useV2Store((s) => s.confidenceByCity);
  const confidenceLoading = useV2Store((s) => s.confidenceLoading);
  const confidenceError = useV2Store((s) => s.confidenceError);
  const loadConfidenceReport = useV2Store((s) => s.loadConfidenceReport);
  const setPrimarySection = useV2Store((s) => s.setPrimarySection);
  const setHomeSubTab = useV2Store((s) => s.setHomeSubTab);

  const lastAutoLoadedCityRef = useRef<number | null>(null);

  const activeCity = useMemo(
    () => cities.find((c) => c.id === activeCityId) ?? null,
    [cities, activeCityId]
  );

  const report = activeCityId !== null ? confidenceByCity[activeCityId] : undefined;
  const tempUnit = settings.temperatureUnit;
  const unitSuffix = tempUnit === "fahrenheit" ? "°F" : "°C";

  useEffect(() => {
    if (activeCityId === null) {
      lastAutoLoadedCityRef.current = null;
      return;
    }
    if (report) {
      lastAutoLoadedCityRef.current = activeCityId;
      return;
    }
    if (lastAutoLoadedCityRef.current === activeCityId) {
      return;
    }
    lastAutoLoadedCityRef.current = activeCityId;
    void loadConfidenceReport(activeCityId, false);
  }, [activeCityId, report, loadConfidenceReport]);

  const multiModelChartData = useMemo<MultiModelChartDatum[]>(() => {
    const points: ModelComparisonPoint[] = report?.modelComparison ?? [];
    return points.map((pt) => {
      const { axis, full } = formatAxisTimeLabel(pt.time);
      const toDisplay = (v: number | null | undefined): number | null => {
        if (v === null || v === undefined || !Number.isFinite(v)) return null;
        return Number(convertTemperature(v, tempUnit).toFixed(1));
      };
      return {
        time: pt.time,
        axisLabel: axis,
        fullLabel: full,
        ecmwf: toDisplay(pt.ecmwfTemp),
        gfs: toDisplay(pt.gfsTemp),
        icon: toDisplay(pt.iconTemp),
        spreadDisplay: Number(convertTempDelta(pt.spreadTemp, tempUnit).toFixed(2)),
        ecmwfPrecipProb: pt.ecmwfPrecipProb ?? null,
        gfsPrecipProb: pt.gfsPrecipProb ?? null,
        iconPrecipProb: pt.iconPrecipProb ?? null,
      };
    });
  }, [report?.modelComparison, tempUnit]);

  const multiModelYDomain = useMemo<[number, number]>(() => {
    if (multiModelChartData.length === 0) return [0, 30];
    let minVal = Infinity;
    let maxVal = -Infinity;
    for (const pt of multiModelChartData) {
      for (const v of [pt.ecmwf, pt.gfs, pt.icon]) {
        if (v !== null && Number.isFinite(v)) {
          if (v < minVal) minVal = v;
          if (v > maxVal) maxVal = v;
        }
      }
    }
    if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) return [0, 30];
    const pad = Math.max(2, Math.ceil((maxVal - minVal) * 0.16));
    return [Math.floor(minVal - pad), Math.ceil(maxVal + pad)];
  }, [multiModelChartData]);

  const ensembleChartData = useMemo<EnsembleChartDatum[]>(() => {
    const points: EnsembleSpreadPoint[] = report?.ensembleSpread ?? [];
    return points.map((pt) => {
      const { axis, full } = formatAxisTimeLabel(pt.time);
      const p10 = Number(convertTemperature(pt.p10Temp, tempUnit).toFixed(1));
      const median = Number(convertTemperature(pt.medianTemp, tempUnit).toFixed(1));
      const p90 = Number(convertTemperature(pt.p90Temp, tempUnit).toFixed(1));
      const low = Math.min(p10, p90);
      const high = Math.max(p10, p90);
      return {
        time: pt.time,
        axisLabel: axis,
        fullLabel: full,
        p10: low,
        median,
        p90: high,
        bandRange: [low, high],
        bandWidth: Number((high - low).toFixed(2)),
        stdDev: Number(convertTempDelta(pt.stdDevTemp, tempUnit).toFixed(2)),
        memberCount: pt.memberCount,
      };
    });
  }, [report?.ensembleSpread, tempUnit]);

  const ensembleStats = useMemo(() => {
    if (ensembleChartData.length === 0) {
      return { yDomain: [0, 30] as [number, number], avgBandWidth: null, avgStdDev: null };
    }
    let minVal = Infinity;
    let maxVal = -Infinity;
    let bandSum = 0;
    let stdSum = 0;
    for (const pt of ensembleChartData) {
      if (pt.p10 < minVal) minVal = pt.p10;
      if (pt.p90 > maxVal) maxVal = pt.p90;
      bandSum += pt.bandWidth;
      stdSum += pt.stdDev;
    }
    const pad = Math.max(2, Math.ceil((maxVal - minVal) * 0.16));
    return {
      yDomain: [Math.floor(minVal - pad), Math.ceil(maxVal + pad)] as [number, number],
      avgBandWidth: bandSum / ensembleChartData.length,
      avgStdDev: stdSum / ensembleChartData.length,
    };
  }, [ensembleChartData]);

  const handleGoToCities = () => {
    setPrimarySection("home");
    setHomeSubTab("cities");
    setActiveTab("cities");
  };

  const handleRefresh = () => {
    if (activeCityId === null || confidenceLoading) return;
    void loadConfidenceReport(activeCityId, true);
  };

  if (!activeCity) {
    return (
      <div className="flex min-h-[420px] items-center justify-center">
        <EmptyState
          title="暂未选择关注城市"
          description="添加并选择城市后，即可查看数据源健康监控、多数值模型分歧对比、集合预报不确定性区间与历史预报误差验证。"
          action={
            <GlassButton
              type="button"
              variant="primary"
              size="sm"
              onClick={handleGoToCities}
            >
              <MapPin className="h-4 w-4" aria-hidden="true" />
              <span>前往城市管理</span>
            </GlassButton>
          }
        />
      </div>
    );
  }

  if (confidenceLoading && !report) {
    return <ConfidenceSkeleton reduceMotion={settings.reduceMotion} />;
  }

  if (confidenceError && !report) {
    return (
      <div className="mx-auto max-w-[1060px] space-y-4 pb-6">
        <GlassCard className="border-sky-300/30 bg-gradient-to-r from-sky-500/16 via-indigo-500/12 to-slate-900/30 p-4">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-300/30 bg-sky-400/20 text-sky-200">
              <FlaskConical className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <div className="text-xs font-semibold text-sky-100">科学诚信声明</div>
              <p className="text-xs leading-relaxed text-white/80">
                {FALLBACK_SCIENTIFIC_DISCLAIMER}
              </p>
            </div>
          </div>
        </GlassCard>

        <ErrorState
          title="可信度中心报告加载失败"
          message={confidenceError}
          onRetry={handleRefresh}
        />
      </div>
    );
  }

  if (!report) {
    return (
      <div className="mx-auto max-w-[1060px] space-y-4 pb-6">
        <GlassCard className="border-sky-300/30 bg-gradient-to-r from-sky-500/16 via-indigo-500/12 to-slate-900/30 p-4">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-300/30 bg-sky-400/20 text-sky-200">
              <FlaskConical className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <div className="text-xs font-semibold text-sky-100">科学诚信声明</div>
              <p className="text-xs leading-relaxed text-white/80">
                {FALLBACK_SCIENTIFIC_DISCLAIMER}
              </p>
            </div>
          </div>
        </GlassCard>

        <EmptyState
          title="暂无可信度分析报告"
          description="点击下方按钮实时获取 ECMWF / GFS / ICON 多模型对比、集合预报离散度与本地历史预报验证结果。"
          action={
            <GlassButton
              type="button"
              variant="primary"
              size="sm"
              loading={confidenceLoading}
              onClick={handleRefresh}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>生成可信度报告</span>
            </GlassButton>
          }
        />
      </div>
    );
  }

  const cityDisplayName = report.cityName || activeCity.localName || activeCity.name;
  const healthyCount = report.dataSources.filter(
    (d) => d.status.trim().toLowerCase() === "healthy"
  ).length;

  return (
    <div className="mx-auto max-w-[1060px] space-y-4 pb-6">
      {/* Prominent Top Scientific Integrity Banner */}
      <GlassCard
        elevated
        className="border-sky-300/35 bg-gradient-to-r from-sky-500/[0.18] via-indigo-500/[0.14] to-slate-900/35 p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-sky-300/35 bg-sky-400/20 text-sky-100 shadow-[0_6px_18px_rgba(56,189,248,0.22)]">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base font-semibold tracking-tight text-white sm:text-lg">
                  可信度中心 · {cityDisplayName}
                </h1>
                <GlassBadge tone="info">科学诚信声明</GlassBadge>
                <GlassBadge tone="default">零伪造置信度</GlassBadge>
              </div>
              <p className="text-xs leading-relaxed text-sky-50/90 sm:text-[13px]">
                {report.scientificDisclaimer || FALLBACK_SCIENTIFIC_DISCLAIMER}
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[11px] text-white/55 tabular-nums">
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3 text-sky-300/80" aria-hidden="true" />
                  报告生成于 {formatUpdatedTime(report.generatedAt, activeCity.timezone)}
                </span>
                {report.modelVersions.length > 0 && (
                  <span>已纳入 {report.modelVersions.length} 个模型版本</span>
                )}
              </div>
              {report.modelVersions.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {report.modelVersions.map((ver) => (
                    <span
                      key={ver}
                      className="rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-0.5 text-[10.5px] text-white/75"
                    >
                      {ver}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          <GlassButton
            type="button"
            variant="default"
            size="sm"
            disabled={confidenceLoading}
            onClick={handleRefresh}
            title="重新拉取多模型与集合预报并刷新验证数据"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${confidenceLoading ? "animate-spin text-sky-300" : ""}`}
              aria-hidden="true"
            />
            <span>{confidenceLoading ? "同步中" : "刷新报告"}</span>
          </GlassButton>
        </div>
      </GlassCard>

      {/* Non-blocking error alert when refresh fails while cached report is displayed */}
      {confidenceError && (
        <ErrorState
          compact
          title="刷新可信度报告失败"
          message={confidenceError}
          onRetry={handleRefresh}
        />
      )}

      {/* Section A: Data Source Health & Latency Monitor */}
      <GlassCard className="p-4 sm:p-5">
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-sky-300" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-white/95">
              数据源状态与延迟监控
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] tabular-nums">
            <GlassBadge tone={healthyCount > 0 ? "success" : "default"}>
              <Activity className="h-3 w-3" aria-hidden="true" />
              <span>
                在线 {healthyCount}/{report.dataSources.length}
              </span>
            </GlassBadge>
          </div>
        </div>

        {report.dataSources.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-6 text-center text-xs text-white/60">
            暂无数据源健康监控记录，刷新天气或点击右上角“刷新报告”后将自动记录接口延迟与数据状态。
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {report.dataSources.map((ds) => (
              <DataSourceCard
                key={ds.sourceId}
                source={ds}
                timezone={activeCity.timezone}
              />
            ))}
          </div>
        )}
      </GlassCard>

      {/* Section B: Multi-Model Forecast Comparison */}
      <GlassCard className="p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <GitCompareArrows className="h-4 w-4 text-amber-300" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-white/95">
                多数值模型差异对比
              </h2>
              <GlassBadge tone={getAgreementTone(report.avgInterModelSpreadC)}>
                {report.modelAgreementLabel}
              </GlassBadge>
            </div>
            <p className="text-[11px] text-white/55">
              对比 ECMWF IFS 0.25°、NOAA GFS 与 DWD ICON 逐小时温度曲线（反映模型间分歧，不等同于准确率）
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
            <div className="rounded-xl border border-white/12 bg-white/[0.07] px-3 py-1.5">
              <span className="text-[11px] text-white/55">平均模型间温差 </span>
              <span className="font-semibold text-white">
                {formatTempDelta(report.avgInterModelSpreadC, tempUnit)}
              </span>
            </div>
          </div>
        </div>

        {/* Chart Legend */}
        <div className="mb-2 flex flex-wrap items-center justify-end gap-4 text-[11px] text-white/70">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-sky-400" />
            ECMWF IFS 0.25°
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
            NOAA GFS
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-violet-400" />
            DWD ICON
          </span>
        </div>

        {multiModelChartData.length === 0 ? (
          <div className="flex h-[220px] items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-xs text-white/55">
            暂无多数值模型对比序列数据
          </div>
        ) : (
          <div style={{ width: "100%", height: 250 }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={multiModelChartData}
                margin={{ top: 10, right: 12, left: 4, bottom: 0 }}
              >
                <CartesianGrid
                  stroke="rgba(255, 255, 255, 0.08)"
                  strokeDasharray="3 4"
                  vertical={false}
                />
                <XAxis
                  dataKey="axisLabel"
                  tick={{ fill: "rgba(255, 255, 255, 0.62)", fontSize: 11 }}
                  axisLine={{ stroke: "rgba(255, 255, 255, 0.14)" }}
                  tickLine={false}
                  minTickGap={36}
                  dy={4}
                />
                <YAxis
                  domain={multiModelYDomain}
                  tick={{ fill: "rgba(255, 255, 255, 0.62)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(value: number) => `${Math.round(value)}°`}
                  width={44}
                />
                <Tooltip
                  cursor={{
                    stroke: "rgba(255, 255, 255, 0.26)",
                    strokeWidth: 1,
                    strokeDasharray: "4 4",
                  }}
                  content={<MultiModelTooltip unitSuffix={unitSuffix} />}
                />
                <Line
                  type="monotone"
                  dataKey="ecmwf"
                  name="ECMWF IFS 0.25°"
                  stroke="#38bdf8"
                  strokeWidth={2.25}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                  activeDot={{ r: 4.5, fill: "#38bdf8", stroke: "#ffffff", strokeWidth: 1.5 }}
                />
                <Line
                  type="monotone"
                  dataKey="gfs"
                  name="NOAA GFS"
                  stroke="#fbbf24"
                  strokeWidth={2.25}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                  activeDot={{ r: 4.5, fill: "#fbbf24", stroke: "#ffffff", strokeWidth: 1.5 }}
                />
                <Line
                  type="monotone"
                  dataKey="icon"
                  name="DWD ICON"
                  stroke="#a78bfa"
                  strokeWidth={2.25}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                  activeDot={{ r: 4.5, fill: "#a78bfa", stroke: "#ffffff", strokeWidth: 1.5 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </GlassCard>

      {/* Section C: Ensemble Forecast Uncertainty Band */}
      <GlassCard className="p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Layers className="h-4 w-4 text-emerald-300" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-white/95">
                集合预报不确定性区间
              </h2>
              <GlassBadge tone="info">
                {report.ensembleMemberCount > 0
                  ? `${report.ensembleMemberCount} 个集合成员`
                  : "集合成员待同步"}
              </GlassBadge>
            </div>
            <p className="text-[11px] text-white/55">
              基于 DWD ICON 集合成员实时计算的 P10–P90 温度不确定性区间带与中位数（P50）曲线
            </p>
          </div>

          {ensembleStats.avgBandWidth !== null && ensembleStats.avgStdDev !== null && (
            <div className="flex flex-wrap items-center gap-2 text-[11px] tabular-nums">
              <span className="rounded-xl border border-white/12 bg-white/[0.07] px-2.5 py-1 text-white/80">
                平均 P10–P90 带宽{" "}
                <strong className="font-semibold text-sky-200">
                  {ensembleStats.avgBandWidth.toFixed(1)}
                  {unitSuffix}
                </strong>
              </span>
              <span className="rounded-xl border border-white/12 bg-white/[0.07] px-2.5 py-1 text-white/80">
                平均标准差 σ{" "}
                <strong className="font-semibold text-emerald-200">
                  ±{ensembleStats.avgStdDev.toFixed(2)}
                  {unitSuffix}
                </strong>
              </span>
            </div>
          )}
        </div>

        {/* Chart Legend */}
        <div className="mb-2 flex flex-wrap items-center justify-end gap-4 text-[11px] text-white/70">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-4 rounded-sm border border-sky-300/50 bg-sky-400/28" />
            P10–P90 不确定性区间
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3.5 rounded bg-emerald-400" />
            中位数 (P50)
          </span>
        </div>

        {ensembleChartData.length === 0 ? (
          <div className="flex h-[220px] items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-xs text-white/55">
            暂无集合预报不确定性序列数据
          </div>
        ) : (
          <div style={{ width: "100%", height: 250 }}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={ensembleChartData}
                margin={{ top: 10, right: 12, left: 4, bottom: 0 }}
              >
                <defs>
                  <linearGradient
                    id={ensembleBandGradientId}
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop offset="0%" stopColor="#38bdf8" stopOpacity={0.34} />
                    <stop offset="100%" stopColor="#818cf8" stopOpacity={0.14} />
                  </linearGradient>
                </defs>

                <CartesianGrid
                  stroke="rgba(255, 255, 255, 0.08)"
                  strokeDasharray="3 4"
                  vertical={false}
                />
                <XAxis
                  dataKey="axisLabel"
                  tick={{ fill: "rgba(255, 255, 255, 0.62)", fontSize: 11 }}
                  axisLine={{ stroke: "rgba(255, 255, 255, 0.14)" }}
                  tickLine={false}
                  minTickGap={36}
                  dy={4}
                />
                <YAxis
                  domain={ensembleStats.yDomain}
                  tick={{ fill: "rgba(255, 255, 255, 0.62)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(value: number) => `${Math.round(value)}°`}
                  width={44}
                />
                <Tooltip
                  cursor={{
                    stroke: "rgba(255, 255, 255, 0.26)",
                    strokeWidth: 1,
                    strokeDasharray: "4 4",
                  }}
                  content={<EnsembleTooltip unitSuffix={unitSuffix} />}
                />

                {/* Real P10–P90 uncertainty band (supports negative & positive temperatures) */}
                <Area
                  type="monotone"
                  dataKey="bandRange"
                  name="P10–P90 不确定性区间"
                  stroke="none"
                  fill={`url(#${ensembleBandGradientId})`}
                  isAnimationActive={false}
                  activeDot={false}
                />

                <Line
                  type="monotone"
                  dataKey="p90"
                  name="P90 上限"
                  stroke="rgba(125, 211, 252, 0.55)"
                  strokeWidth={1.25}
                  strokeDasharray="4 4"
                  dot={false}
                  isAnimationActive={false}
                  activeDot={false}
                />

                <Line
                  type="monotone"
                  dataKey="p10"
                  name="P10 下限"
                  stroke="rgba(165, 180, 252, 0.55)"
                  strokeWidth={1.25}
                  strokeDasharray="4 4"
                  dot={false}
                  isAnimationActive={false}
                  activeDot={false}
                />

                <Line
                  type="monotone"
                  dataKey="median"
                  name="集合中位数 (P50)"
                  stroke="#34d399"
                  strokeWidth={2.5}
                  dot={false}
                  isAnimationActive={false}
                  activeDot={{
                    r: 5,
                    fill: "#ffffff",
                    stroke: "#34d399",
                    strokeWidth: 2,
                  }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </GlassCard>

      {/* Section D: Historical Forecast Verification */}
      <GlassCard className="p-4 sm:p-5">
        <div className="mb-3.5 flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-sky-300" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-white/95">
                历史预报误差验证 (Forecast Verification)
              </h2>
            </div>
            <p className="text-[11px] text-white/55">
              将本地归档的历史预报（forecast_runs）与后续观测/再分析实测逐日比对，计算真实平均绝对误差（MAE）
            </p>
          </div>
        </div>

        {/* MAE & Sample Count KPI Summary */}
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-white/12 bg-white/[0.05] px-4 py-3">
            <div className="text-[11px] text-white/55">最高温平均绝对误差 (MAE Max)</div>
            <div className="mt-1 text-lg font-semibold text-white tabular-nums">
              {formatTempDelta(report.verificationMaeMaxC, tempUnit)}
            </div>
          </div>

          <div className="rounded-2xl border border-white/12 bg-white/[0.05] px-4 py-3">
            <div className="text-[11px] text-white/55">最低温平均绝对误差 (MAE Min)</div>
            <div className="mt-1 text-lg font-semibold text-white tabular-nums">
              {formatTempDelta(report.verificationMaeMinC, tempUnit)}
            </div>
          </div>

          <div className="rounded-2xl border border-white/12 bg-white/[0.05] px-4 py-3">
            <div className="text-[11px] text-white/55">已验证样本量</div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-lg font-semibold text-white tabular-nums">
                {report.verificationSampleCount}
              </span>
              <span className="text-xs text-white/55">条实测比对</span>
            </div>
          </div>
        </div>

        {/* Verification Records or Honest Informative Empty State */}
        {report.verifications.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed border-white/15 bg-white/[0.03] px-5 py-7 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-sky-300/25 bg-sky-400/15 text-sky-200">
              <Database className="h-5 w-5" aria-hidden="true" />
            </div>
            <h3 className="text-[13px] font-semibold text-white/92">
              等待历史预报到期自动验证
            </h3>
            <p className="max-w-xl text-xs leading-relaxed text-white/62">
              系统已在本地 SQLite 的{" "}
              <code className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-sky-200">
                forecast_runs
              </code>{" "}
              表中自动归档每日预报快照。随着目标日期过去，本页面将自动拉取历史再分析/观测实测数据并计算真实最高温、最低温与降水误差（MAE），绝不虚构历史准确率记录。
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1 text-[11px] text-white/55">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                <span>验证明细列表（共 {report.verifications.length} 条）</span>
              </span>
            </div>
            {report.verifications.map((record) => (
              <VerificationRow
                key={`${record.id}-${record.targetDate}-${record.modelName}-${record.leadDays}`}
                record={record}
                tempUnit={tempUnit}
                timezone={activeCity.timezone}
              />
            ))}
          </div>
        )}
      </GlassCard>
    </div>
  );
};

export default ConfidencePage;
