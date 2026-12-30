import React, { useCallback, useEffect, useId, useMemo, useState } from "react";
import {
  AlertCircle,
  Award,
  Calendar,
  CalendarDays,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cloud,
  CloudRain,
  Database,
  Droplets,
  Flame,
  HardDrive,
  History,
  Info,
  Layers,
  Plus,
  RefreshCw,
  ShieldCheck,
  Snowflake,
  Sparkles,
  Sun,
  Thermometer,
  Wind,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { WeatherIcon } from "@/animations/WeatherIcon";
import {
  EmptyState,
  ErrorState,
  GlassBadge,
  GlassButton,
  GlassCard,
} from "@/components/GlassPrimitives";
import { WeatherWrappedPoster } from "@/components/WeatherWrappedPoster";
import { useV2Store } from "@/stores/useV2Store";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type {
  AnnualWeatherReport,
  MonthlyClimateStat,
  TimeMachineTimelineResponse,
  TimelineSnapshot,
} from "@/types/v2";
import type { TemperatureUnit, WindSpeedUnit } from "@/types/weather";
import { convertTemperature, convertWindSpeed, formatWindSpeed } from "@/utils/units";
import { getWmoInfo } from "@/utils/wmo";

type TimeMachineTab = "timeline" | "annual";
type TimelineRangePreset = "7d" | "30d" | "90d" | "custom";
type TimelineSourceId = "reanalysis" | "forecast" | "local";

const ANNUAL_YEAR_OPTIONS = [2026, 2025, 2024, 2023, 2022] as const;
const OPEN_METEO_LAG_DAYS = 5;
const MAX_TIMELINE_RANGE_DAYS = 366;

const FALLBACK_PROVENANCE_NOTICE =
  "数据溯源说明：时间机严格分栏展示三类独立数据源，绝不混用——(1) Open-Meteo 历史再分析模型（Archive/ERA5 估算，非地面气象站实测）；(2) 历史预报归档（SQLite forecast_runs）；(3) 本机实况采集记录（SQLite weather_records）。";

function formatLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseIsoParts(iso: string): [number, number, number] | null {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const y = Number(match[1]);
  const mo = Number(match[2]);
  const d = Number(match[3]);
  if (!Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(d)) {
    return null;
  }
  return [y, mo, d];
}

function shiftIsoDate(iso: string, deltaDays: number): string {
  const parts = parseIsoParts(iso);
  if (!parts) return iso;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function diffDaysInclusive(startIso: string, endIso: string): number {
  const s = parseIsoParts(startIso);
  const e = parseIsoParts(endIso);
  if (!s || !e) return 0;
  const sMs = Date.UTC(s[0], s[1] - 1, s[2]);
  const eMs = Date.UTC(e[0], e[1] - 1, e[2]);
  return Math.floor((eMs - sMs) / 86_400_000) + 1;
}

function formatShortDate(iso: string): string {
  const parts = iso.split("-");
  if (parts.length === 3) {
    return `${parts[1]}/${parts[2]}`;
  }
  return iso;
}

function formatDateWithWeekday(iso: string): string {
  const parts = parseIsoParts(iso);
  if (!parts) return iso;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return `${iso} (${weekdays[dt.getUTCDay()]})`;
}

function roundTo(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

function getTempUnitLabel(unit: TemperatureUnit): string {
  return unit === "fahrenheit" ? "°F" : "°C";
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

function formatTempValue(
  celsius: number | null | undefined,
  unit: TemperatureUnit
): string {
  if (celsius === null || celsius === undefined || !Number.isFinite(celsius)) {
    return "--";
  }
  return `${convertTemperature(celsius, unit).toFixed(1)}${getTempUnitLabel(unit)}`;
}

function formatSnapshotTimestamp(iso: string): string {
  if (!iso) return "--";
  return iso.replace("T", " ").replace(/Z$/, " UTC").slice(0, 19);
}

// ---------------------------------------------------------------------------
// Chart Point Types & Tooltips (all Recharts charts keep left: 4 positive margin)
// ---------------------------------------------------------------------------

interface TimelineChartPoint {
  date: string;
  shortDate: string;
  tempMax: number | null;
  tempMean: number | null;
  tempMin: number | null;
  precipitationSum: number;
  windSpeedMax: number | null;
  weatherLabel: string | null;
}

interface TimelineTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: TimelineChartPoint }>;
  tempUnitLabel: string;
  windUnitLabel: string;
  mode: "temp" | "precip" | "wind";
}

const TimelineChartTooltip: React.FC<TimelineTooltipProps> = ({
  active,
  payload,
  tempUnitLabel,
  windUnitLabel,
  mode,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0].payload;
  return (
    <div className="min-w-[180px] rounded-2xl border border-white/20 bg-slate-950/92 px-3.5 py-2.5 text-xs text-white shadow-2xl backdrop-blur-xl">
      <div className="mb-1.5 flex items-center justify-between gap-3 border-b border-white/10 pb-1.5">
        <span className="font-medium text-white/95">
          {formatDateWithWeekday(pt.date)}
        </span>
        {pt.weatherLabel && (
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-white/80">
            {pt.weatherLabel}
          </span>
        )}
      </div>

      {mode === "temp" && (
        <div className="space-y-1 tabular-nums">
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-white/75">
              <span className="h-2 w-2 rounded-full bg-orange-400" />
              最高温
            </span>
            <span className="font-semibold text-orange-300">
              {pt.tempMax !== null ? `${pt.tempMax.toFixed(1)}${tempUnitLabel}` : "--"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-white/75">
              <span className="h-2 w-2 rounded-full bg-slate-200" />
              日均温
            </span>
            <span className="font-semibold text-white">
              {pt.tempMean !== null ? `${pt.tempMean.toFixed(1)}${tempUnitLabel}` : "--"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-white/75">
              <span className="h-2 w-2 rounded-full bg-sky-400" />
              最低温
            </span>
            <span className="font-semibold text-sky-300">
              {pt.tempMin !== null ? `${pt.tempMin.toFixed(1)}${tempUnitLabel}` : "--"}
            </span>
          </div>
        </div>
      )}

      {mode === "precip" && (
        <div className="flex items-center justify-between gap-4 tabular-nums">
          <span className="flex items-center gap-1.5 text-white/75">
            <Droplets className="h-3.5 w-3.5 text-sky-400" />
            日降水量
          </span>
          <span className="font-semibold text-sky-300">
            {pt.precipitationSum.toFixed(1)} mm
          </span>
        </div>
      )}

      {mode === "wind" && (
        <div className="flex items-center justify-between gap-4 tabular-nums">
          <span className="flex items-center gap-1.5 text-white/75">
            <Wind className="h-3.5 w-3.5 text-teal-300" />
            最大风速
          </span>
          <span className="font-semibold text-teal-200">
            {pt.windSpeedMax !== null
              ? `${pt.windSpeedMax.toFixed(1)} ${windUnitLabel}`
              : "--"}
          </span>
        </div>
      )}
    </div>
  );
};

interface MonthlyChartPoint {
  month: number;
  label: string;
  avgTempMax: number;
  avgTempMean: number;
  avgTempMin: number;
  totalPrecipMm: number;
  rainyDays: number;
}

interface MonthlyTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: MonthlyChartPoint }>;
  tempUnitLabel: string;
}

const MonthlyClimateTooltip: React.FC<MonthlyTooltipProps> = ({
  active,
  payload,
  tempUnitLabel,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0].payload;
  return (
    <div className="min-w-[190px] rounded-2xl border border-white/20 bg-slate-950/92 px-3.5 py-2.5 text-xs text-white shadow-2xl backdrop-blur-xl">
      <div className="mb-1.5 flex items-center justify-between border-b border-white/10 pb-1.5">
        <span className="font-semibold text-white">{pt.label} 气候统计</span>
        <span className="text-[10px] text-sky-200">降雨 {pt.rainyDays} 天</span>
      </div>
      <div className="space-y-1 tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-white/75">
            <span className="h-2 w-2 rounded-full bg-orange-400" />
            月均最高
          </span>
          <span className="font-semibold text-orange-300">
            {pt.avgTempMax.toFixed(1)}
            {tempUnitLabel}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-white/75">
            <span className="h-2 w-2 rounded-full bg-slate-200" />
            月均气温
          </span>
          <span className="font-semibold text-white">
            {pt.avgTempMean.toFixed(1)}
            {tempUnitLabel}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-white/75">
            <span className="h-2 w-2 rounded-full bg-sky-400" />
            月均最低
          </span>
          <span className="font-semibold text-sky-300">
            {pt.avgTempMin.toFixed(1)}
            {tempUnitLabel}
          </span>
        </div>
        <div className="mt-1 flex items-center justify-between gap-4 border-t border-white/10 pt-1">
          <span className="flex items-center gap-1.5 text-white/75">
            <Droplets className="h-3.5 w-3.5 text-blue-400" />
            月降水量
          </span>
          <span className="font-semibold text-blue-200">
            {pt.totalPrecipMm.toFixed(1)} mm
          </span>
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Loading Skeletons
// ---------------------------------------------------------------------------

const TimelineSkeleton: React.FC = () => (
  <div className="space-y-4 animate-pulse" role="status" aria-live="polite">
    <div className="h-14 rounded-2xl border border-white/10 bg-white/[0.08]" />
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="h-44 rounded-2xl border border-white/10 bg-white/[0.08]"
        />
      ))}
    </div>
    <div className="h-44 rounded-2xl border border-white/10 bg-white/[0.08]" />
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div className="h-64 rounded-2xl border border-white/10 bg-white/[0.08] lg:col-span-2" />
      <div className="h-56 rounded-2xl border border-white/10 bg-white/[0.08]" />
      <div className="h-56 rounded-2xl border border-white/10 bg-white/[0.08]" />
    </div>
    <span className="sr-only">正在加载时间轴数据...</span>
  </div>
);

const AnnualReportSkeleton: React.FC = () => (
  <div className="space-y-4 animate-pulse" role="status" aria-live="polite">
    <div className="h-14 rounded-2xl border border-white/10 bg-white/[0.08]" />
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className="space-y-4 lg:col-span-7">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              className="h-24 rounded-2xl border border-white/10 bg-white/[0.08]"
            />
          ))}
        </div>
        <div className="h-20 rounded-2xl border border-white/10 bg-white/[0.08]" />
        <div className="h-80 rounded-2xl border border-white/10 bg-white/[0.08]" />
      </div>
      <div className="lg:col-span-5">
        <div className="aspect-[4/5] min-h-[520px] rounded-[26px] border border-white/10 bg-white/[0.08]" />
      </div>
    </div>
    <span className="sr-only">正在生成年度天气报告与 Wrapped 海报...</span>
  </div>
);

// ---------------------------------------------------------------------------
// Source Summary Helper
// ---------------------------------------------------------------------------

function summarizeSnapshots(snapshots: TimelineSnapshot[]) {
  const means: number[] = [];
  let totalPrecip = 0;
  let hasPrecip = false;

  for (const s of snapshots) {
    if (typeof s.tempMean === "number" && Number.isFinite(s.tempMean)) {
      means.push(s.tempMean);
    } else if (
      typeof s.tempMax === "number" &&
      Number.isFinite(s.tempMax) &&
      typeof s.tempMin === "number" &&
      Number.isFinite(s.tempMin)
    ) {
      means.push((s.tempMax + s.tempMin) / 2);
    }
    if (
      typeof s.precipitationSum === "number" &&
      Number.isFinite(s.precipitationSum)
    ) {
      totalPrecip += s.precipitationSum;
      hasPrecip = true;
    }
  }

  const avgTemp =
    means.length > 0
      ? means.reduce((sum, v) => sum + v, 0) / means.length
      : null;

  return {
    count: snapshots.length,
    avgTemp,
    totalPrecip: hasPrecip ? totalPrecip : null,
    firstDate: snapshots[0]?.snapshotDate ?? null,
    lastDate: snapshots[snapshots.length - 1]?.snapshotDate ?? null,
  };
}

// ---------------------------------------------------------------------------
// Main Component: TimeMachinePage
// ---------------------------------------------------------------------------

export const TimeMachinePage: React.FC = () => {
  const uid = useId().replace(/:/g, "");

  const isTauri = useWeatherStore((s) => s.isTauri);
  const cities = useWeatherStore((s) => s.cities);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const settings = useWeatherStore((s) => s.settings);
  const setActiveTab = useWeatherStore((s) => s.setActiveTab);
  const showToast = useWeatherStore((s) => s.showToast);

  const setPrimarySection = useV2Store((s) => s.setPrimarySection);
  const setHomeSubTab = useV2Store((s) => s.setHomeSubTab);
  const timelineByKey = useV2Store((s) => s.timelineByKey);
  const timelineLoading = useV2Store((s) => s.timelineLoading);
  const timelineError = useV2Store((s) => s.timelineError);
  const loadTimeMachineTimeline = useV2Store((s) => s.loadTimeMachineTimeline);

  const annualReportByKey = useV2Store((s) => s.annualReportByKey);
  const annualReportLoading = useV2Store((s) => s.annualReportLoading);
  const annualReportError = useV2Store((s) => s.annualReportError);
  const loadAnnualWeatherReport = useV2Store((s) => s.loadAnnualWeatherReport);

  const todayIso = useMemo(() => formatLocalIsoDate(new Date()), []);
  const archiveCutoffIso = useMemo(
    () => shiftIsoDate(todayIso, -OPEN_METEO_LAG_DAYS),
    [todayIso]
  );

  // Page Tab
  const [activeSubTab, setActiveSubTab] = useState<TimeMachineTab>("timeline");

  // Timeline Range State (default: last 30 days up to today so both reanalysis & local snapshots appear)
  const [rangePreset, setRangePreset] = useState<TimelineRangePreset>("30d");
  const [startDate, setStartDate] = useState<string>(() =>
    shiftIsoDate(todayIso, -29)
  );
  const [endDate, setEndDate] = useState<string>(() => todayIso);

  // Active source for charts (strictly single-source at a time so sources are never blended)
  const [chartSource, setChartSource] =
    useState<TimelineSourceId>("reanalysis");
  const [selectedDate, setSelectedDate] = useState<string>("");

  // Annual Report Year State
  const [selectedYear, setSelectedYear] = useState<number>(2026);
  const [userPickedYear, setUserPickedYear] = useState<boolean>(false);

  const activeCity = useMemo(
    () => cities.find((c) => c.id === activeCityId) ?? null,
    [cities, activeCityId]
  );

  const rangeValidationError = useMemo(() => {
    if (!startDate || !endDate) return "请选择有效的开始与结束日期";
    if (startDate > endDate) return "开始日期不能晚于结束日期";
    if (endDate > todayIso) return "结束日期不能晚于今天";
    if (diffDaysInclusive(startDate, endDate) > MAX_TIMELINE_RANGE_DAYS) {
      return `单次查询跨度不能超过 ${MAX_TIMELINE_RANGE_DAYS} 天`;
    }
    return null;
  }, [startDate, endDate, todayIso]);

  const timelineKey =
    activeCityId !== null ? `${activeCityId}:${startDate}:${endDate}` : "";

  const timelineData: TimeMachineTimelineResponse | undefined = useMemo(() => {
    if (activeCityId === null) return undefined;
    const exact = timelineByKey[timelineKey];
    if (exact) return exact;
    if (!isTauri) {
      const prefix = `${activeCityId}:`;
      const matched = Object.keys(timelineByKey).find((k) =>
        k.startsWith(prefix)
      );
      if (matched) return timelineByKey[matched];
    }
    return undefined;
  }, [activeCityId, timelineByKey, timelineKey, isTauri]);

  const annualKey =
    activeCityId !== null ? `${activeCityId}:${selectedYear}` : "";

  // Auto-align selectedYear in browser preview mode if test bridge preloaded another year
  useEffect(() => {
    if (isTauri || userPickedYear || activeCityId === null) return;
    if (annualReportByKey[annualKey]) return;
    const prefix = `${activeCityId}:`;
    const matched = Object.keys(annualReportByKey).find((k) =>
      k.startsWith(prefix)
    );
    if (matched) {
      const parsedYear = Number(matched.slice(prefix.length));
      if (Number.isFinite(parsedYear) && parsedYear !== selectedYear) {
        setSelectedYear(parsedYear);
      }
    }
  }, [isTauri, userPickedYear, activeCityId, annualKey, annualReportByKey, selectedYear]);

  const annualReport: AnnualWeatherReport | undefined = useMemo(() => {
    if (activeCityId === null) return undefined;
    return annualReportByKey[annualKey];
  }, [activeCityId, annualReportByKey, annualKey]);

  // Preset Selection
  const handleSelectRangePreset = useCallback(
    (preset: TimelineRangePreset) => {
      setRangePreset(preset);
      if (preset === "7d") {
        setStartDate(shiftIsoDate(todayIso, -6));
        setEndDate(todayIso);
      } else if (preset === "30d") {
        setStartDate(shiftIsoDate(todayIso, -29));
        setEndDate(todayIso);
      } else if (preset === "90d") {
        setStartDate(shiftIsoDate(todayIso, -89));
        setEndDate(todayIso);
      }
    },
    [todayIso]
  );

  // Fetch Timeline when city or range changes
  const triggerLoadTimeline = useCallback(async () => {
    if (activeCityId === null || rangeValidationError) return;
    await loadTimeMachineTimeline(activeCityId, startDate, endDate);
  }, [
    activeCityId,
    rangeValidationError,
    loadTimeMachineTimeline,
    startDate,
    endDate,
  ]);

  useEffect(() => {
    if (activeSubTab !== "timeline") return;
    if (activeCityId === null || rangeValidationError) return;
    if (useV2Store.getState().timelineByKey[timelineKey]) return;
    void loadTimeMachineTimeline(activeCityId, startDate, endDate);
  }, [
    activeSubTab,
    activeCityId,
    rangeValidationError,
    timelineKey,
    loadTimeMachineTimeline,
    startDate,
    endDate,
  ]);

  // Auto-load Annual Report when entering Annual tab if not cached
  useEffect(() => {
    if (activeSubTab !== "annual") return;
    if (activeCityId === null) return;
    if (useV2Store.getState().annualReportByKey[annualKey]) return;
    void loadAnnualWeatherReport(activeCityId, selectedYear);
  }, [
    activeSubTab,
    activeCityId,
    annualKey,
    loadAnnualWeatherReport,
    selectedYear,
  ]);

  const handleGenerateAnnualReport = useCallback(async () => {
    if (activeCityId === null) return;
    const alreadyExists = Boolean(
      useV2Store.getState().annualReportByKey[annualKey]
    );
    const result = alreadyExists
      ? await loadAnnualWeatherReport(activeCityId, selectedYear, true)
      : await loadAnnualWeatherReport(activeCityId, selectedYear);
    if (!result && !isTauri && !useV2Store.getState().annualReportByKey[annualKey]) {
      showToast("年度报告在线生成需要在 Windows 桌面客户端运行", "info");
    }
  }, [
    activeCityId,
    isTauri,
    showToast,
    annualKey,
    loadAnnualWeatherReport,
    selectedYear,
  ]);

  const reanalysisSnapshots = useMemo(
    () => timelineData?.reanalysisSnapshots ?? [],
    [timelineData]
  );
  const forecastArchiveSnapshots = useMemo(
    () => timelineData?.forecastArchiveSnapshots ?? [],
    [timelineData]
  );
  const localRecordSnapshots = useMemo(
    () => timelineData?.localRecordSnapshots ?? [],
    [timelineData]
  );

  // Auto-select a populated chart source when timeline loads
  useEffect(() => {
    if (!timelineData) return;
    const countMap: Record<TimelineSourceId, number> = {
      reanalysis: timelineData.reanalysisSnapshots.length,
      forecast: timelineData.forecastArchiveSnapshots.length,
      local: timelineData.localRecordSnapshots.length,
    };
    if (countMap[chartSource] === 0) {
      if (countMap.reanalysis > 0) setChartSource("reanalysis");
      else if (countMap.local > 0) setChartSource("local");
      else if (countMap.forecast > 0) setChartSource("forecast");
    }
  }, [timelineData, chartSource]);

  // Index snapshots by date per source (strictly separated)
  const reanalysisByDate = useMemo(() => {
    const map = new Map<string, TimelineSnapshot>();
    for (const snap of reanalysisSnapshots) {
      map.set(snap.snapshotDate, snap);
    }
    return map;
  }, [reanalysisSnapshots]);

  const forecastByDate = useMemo(() => {
    const map = new Map<string, TimelineSnapshot>();
    for (const snap of forecastArchiveSnapshots) {
      map.set(snap.snapshotDate, snap);
    }
    return map;
  }, [forecastArchiveSnapshots]);

  const localByDate = useMemo(() => {
    const map = new Map<string, TimelineSnapshot>();
    for (const snap of localRecordSnapshots) {
      map.set(snap.snapshotDate, snap);
    }
    return map;
  }, [localRecordSnapshots]);

  // Unified chronological date track for the interactive scrubber
  const timelineDates = useMemo(() => {
    const set = new Set<string>();
    reanalysisSnapshots.forEach((s) => set.add(s.snapshotDate));
    forecastArchiveSnapshots.forEach((s) => set.add(s.snapshotDate));
    localRecordSnapshots.forEach((s) => set.add(s.snapshotDate));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [reanalysisSnapshots, forecastArchiveSnapshots, localRecordSnapshots]);

  useEffect(() => {
    if (timelineDates.length === 0) {
      setSelectedDate("");
      return;
    }
    if (!selectedDate || !timelineDates.includes(selectedDate)) {
      setSelectedDate(timelineDates[timelineDates.length - 1]);
    }
  }, [timelineDates, selectedDate]);

  const selectedDateIndex = useMemo(() => {
    if (timelineDates.length === 0) return 0;
    const idx = timelineDates.indexOf(selectedDate);
    return idx >= 0 ? idx : timelineDates.length - 1;
  }, [timelineDates, selectedDate]);

  // Active chart snapshots (strictly single-source)
  const activeChartSnapshots = useMemo(() => {
    switch (chartSource) {
      case "forecast":
        return forecastArchiveSnapshots;
      case "local":
        return localRecordSnapshots;
      case "reanalysis":
      default:
        return reanalysisSnapshots;
    }
  }, [
    chartSource,
    reanalysisSnapshots,
    forecastArchiveSnapshots,
    localRecordSnapshots,
  ]);

  const activeChartSourceMeta = useMemo(() => {
    switch (chartSource) {
      case "forecast":
        return {
          title: "历史预报归档",
          badge: "SQLite forecast_runs",
          tone: "default" as const,
        };
      case "local":
        return {
          title: "本机实况采集记录",
          badge: "SQLite weather_records",
          tone: "success" as const,
        };
      case "reanalysis":
      default:
        return {
          title: "Open-Meteo 历史再分析模型",
          badge: "Archive/ERA5 模型估算",
          tone: "info" as const,
        };
    }
  }, [chartSource]);

  const timelineChartPoints = useMemo<TimelineChartPoint[]>(() => {
    // Deduplicate by date keeping latest snapshot in case forecast archive has multiple runs per date
    const byDate = new Map<string, TimelineSnapshot>();
    for (const snap of activeChartSnapshots) {
      byDate.set(snap.snapshotDate, snap);
    }
    const sorted = Array.from(byDate.values()).sort((a, b) =>
      a.snapshotDate.localeCompare(b.snapshotDate)
    );

    return sorted.map((snap) => {
      const high =
        typeof snap.tempMax === "number" && Number.isFinite(snap.tempMax)
          ? roundTo(convertTemperature(snap.tempMax, settings.temperatureUnit), 1)
          : null;
      const low =
        typeof snap.tempMin === "number" && Number.isFinite(snap.tempMin)
          ? roundTo(convertTemperature(snap.tempMin, settings.temperatureUnit), 1)
          : null;
      const rawMean =
        typeof snap.tempMean === "number" && Number.isFinite(snap.tempMean)
          ? snap.tempMean
          : typeof snap.tempMax === "number" &&
              Number.isFinite(snap.tempMax) &&
              typeof snap.tempMin === "number" &&
              Number.isFinite(snap.tempMin)
            ? (snap.tempMax + snap.tempMin) / 2
            : null;
      const mean =
        rawMean !== null
          ? roundTo(convertTemperature(rawMean, settings.temperatureUnit), 1)
          : null;
      const precip =
        typeof snap.precipitationSum === "number" &&
        Number.isFinite(snap.precipitationSum)
          ? roundTo(Math.max(0, snap.precipitationSum), 2)
          : 0;
      const wind =
        typeof snap.windSpeedMax === "number" && Number.isFinite(snap.windSpeedMax)
          ? roundTo(convertWindSpeed(snap.windSpeedMax, settings.windSpeedUnit), 1)
          : null;

      return {
        date: snap.snapshotDate,
        shortDate: formatShortDate(snap.snapshotDate),
        tempMax: high,
        tempMean: mean,
        tempMin: low,
        precipitationSum: precip,
        windSpeedMax: wind,
        weatherLabel:
          snap.weatherCode !== null && snap.weatherCode !== undefined
            ? getWmoInfo(snap.weatherCode, true).labelZh
            : null,
      };
    });
  }, [activeChartSnapshots, settings.temperatureUnit, settings.windSpeedUnit]);

  const maxTimelinePrecip = useMemo(() => {
    let peak = 0;
    for (const pt of timelineChartPoints) {
      if (pt.precipitationSum > peak) peak = pt.precipitationSum;
    }
    return peak;
  }, [timelineChartPoints]);

  const selectedShortDate = useMemo(
    () => (selectedDate ? formatShortDate(selectedDate) : null),
    [selectedDate]
  );

  const handleChartSelectDate = useCallback(
    (state: { activeLabel?: string | number } | null | undefined) => {
      const label = state?.activeLabel;
      if (typeof label !== "string") return;
      const matched = timelineChartPoints.find((p) => p.shortDate === label);
      if (matched) {
        setSelectedDate(matched.date);
      }
    },
    [timelineChartPoints]
  );

  // Annual Monthly Chart Points
  const monthlyChartPoints = useMemo<MonthlyChartPoint[]>(() => {
    const stats: MonthlyClimateStat[] = annualReport?.monthlyStats ?? [];
    return stats.map((m) => ({
      month: m.month,
      label: m.label || `${m.month}月`,
      avgTempMax: roundTo(
        convertTemperature(m.avgTempMax, settings.temperatureUnit),
        1
      ),
      avgTempMean: roundTo(
        convertTemperature(m.avgTempMean, settings.temperatureUnit),
        1
      ),
      avgTempMin: roundTo(
        convertTemperature(m.avgTempMin, settings.temperatureUnit),
        1
      ),
      totalPrecipMm: roundTo(Math.max(0, m.totalPrecipMm), 1),
      rainyDays: m.rainyDays,
    }));
  }, [annualReport, settings.temperatureUnit]);

  const maxMonthlyPrecip = useMemo(() => {
    let peak = 0;
    for (const m of monthlyChartPoints) {
      if (m.totalPrecipMm > peak) peak = m.totalPrecipMm;
    }
    return peak;
  }, [monthlyChartPoints]);

  const chartAnimations =
    settings.animationsEnabled &&
    !settings.reduceMotion &&
    !settings.lowPowerMode;
  const tempUnitLabel = getTempUnitLabel(settings.temperatureUnit);
  const windUnitLabel = getWindUnitLabel(settings.windSpeedUnit);

  const handleGoToCities = useCallback(() => {
    setActiveTab("cities");
    setPrimarySection("home");
    setHomeSubTab("cities");
  }, [setActiveTab, setPrimarySection, setHomeSubTab]);

  if (!activeCity) {
    return (
      <div className="mx-auto max-w-4xl py-6">
        <EmptyState
          title="尚未选择关注城市"
          description="请先在城市管理中添加或选择一个城市，以探索历史时间轴与生成年度 Weather Wrapped 报告。"
          action={
            <GlassButton variant="primary" size="sm" onClick={handleGoToCities}>
              <Plus className="h-3.5 w-3.5" />
              <span>前往城市管理</span>
            </GlassButton>
          }
        />
      </div>
    );
  }

  const cityDisplayName = activeCity.localName || activeCity.name;
  const citySubLabel = [activeCity.admin1, activeCity.country]
    .filter(Boolean)
    .join(" · ");

  const reanalysisSummary = summarizeSnapshots(reanalysisSnapshots);
  const forecastSummary = summarizeSnapshots(forecastArchiveSnapshots);
  const localSummary = summarizeSnapshots(localRecordSnapshots);

  const selectedReanalysis = selectedDate
    ? reanalysisByDate.get(selectedDate) ?? null
    : null;
  const selectedForecast = selectedDate
    ? forecastByDate.get(selectedDate) ?? null
    : null;
  const selectedLocal = selectedDate
    ? localByDate.get(selectedDate) ?? null
    : null;

  const hasAnyTimelineSnapshots =
    reanalysisSnapshots.length > 0 ||
    forecastArchiveSnapshots.length > 0 ||
    localRecordSnapshots.length > 0;

  return (
    <div className="mx-auto max-w-6xl space-y-4 pb-8">
      {/* Header & Harmonious Two-Tab Navigation */}
      <GlassCard elevated className="space-y-4 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-white/20 bg-gradient-to-br from-sky-400/35 via-indigo-500/30 to-fuchsia-500/30 shadow-inner">
              <Clock className="h-5 w-5 text-sky-200" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-lg font-semibold tracking-tight text-white">
                  天气时间机
                </h1>
                <span className="text-sm font-medium text-white/75">
                  · {cityDisplayName}
                </span>
                <GlassBadge tone="info" className="text-[10px]">
                  Time Machine
                </GlassBadge>
              </div>
              <p className="truncate text-xs text-white/60">
                {citySubLabel ? `${citySubLabel} · ` : ""}
                三源历史时间轴回溯与年度 Weather Wrapped 气候年报
              </p>
            </div>
          </div>

          {/* Two Harmonious Sub-Tabs */}
          <div
            role="tablist"
            aria-label="天气时间机视图切换"
            className="inline-flex items-center gap-1 rounded-2xl border border-white/15 bg-black/25 p-1 backdrop-blur-md"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === "timeline"}
              onClick={() => setActiveSubTab("timeline")}
              className={[
                "inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition-all",
                activeSubTab === "timeline"
                  ? "border border-sky-300/40 bg-sky-400/25 text-white shadow-sm"
                  : "border border-transparent text-white/70 hover:bg-white/10 hover:text-white",
              ].join(" ")}
            >
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              <span>历史时间轴</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === "annual"}
              onClick={() => setActiveSubTab("annual")}
              className={[
                "inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition-all",
                activeSubTab === "annual"
                  ? "border border-fuchsia-300/40 bg-gradient-to-r from-sky-400/28 to-fuchsia-400/28 text-white shadow-sm"
                  : "border border-transparent text-white/70 hover:bg-white/10 hover:text-white",
              ].join(" ")}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>年度天气报告 & Weather Wrapped</span>
            </button>
          </div>
        </div>
      </GlassCard>

      {/* ================================================================= */}
      {/* TAB 1: 历史时间轴 (Timeline)                                       */}
      {/* ================================================================= */}
      {activeSubTab === "timeline" && (
        <div className="space-y-4">
          {/* Date Range Controls Card */}
          <GlassCard className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Preset Selector */}
              <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-white/12 bg-white/[0.06] p-1">
                {(
                  [
                    { id: "7d", label: "近 7 天", icon: Calendar },
                    { id: "30d", label: "近 30 天", icon: CalendarDays },
                    { id: "90d", label: "近 90 天", icon: CalendarRange },
                    { id: "custom", label: "自定义", icon: CalendarRange },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const isActive = rangePreset === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectRangePreset(item.id)}
                      className={[
                        "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-all",
                        isActive
                          ? "border border-sky-300/40 bg-sky-400/28 text-white shadow-sm"
                          : "border border-transparent text-white/70 hover:bg-white/10 hover:text-white",
                      ].join(" ")}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Date Range Inputs + Refresh */}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="flex items-center gap-1.5 text-white/70">
                  <span>开始</span>
                  <input
                    type="date"
                    value={startDate}
                    max={todayIso}
                    onChange={(e) => {
                      setStartDate(e.target.value);
                      setRangePreset("custom");
                    }}
                    className="glass-input px-2.5 py-1.5 text-xs tabular-nums [color-scheme:dark]"
                  />
                </label>
                <span className="text-white/45">至</span>
                <label className="flex items-center gap-1.5 text-white/70">
                  <span>结束</span>
                  <input
                    type="date"
                    value={endDate}
                    max={todayIso}
                    onChange={(e) => {
                      setEndDate(e.target.value);
                      setRangePreset("custom");
                    }}
                    className="glass-input px-2.5 py-1.5 text-xs tabular-nums [color-scheme:dark]"
                  />
                </label>
                <GlassButton
                  size="sm"
                  variant="default"
                  loading={timelineLoading}
                  disabled={Boolean(rangeValidationError)}
                  onClick={() => void triggerLoadTimeline()}
                >
                  {!timelineLoading && (
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>查询时间轴</span>
                </GlassButton>
              </div>
            </div>

            {rangeValidationError && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-100">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" />
                <span>{rangeValidationError}</span>
              </div>
            )}

            {!rangeValidationError && endDate > archiveCutoffIso && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-300/25 bg-amber-400/10 px-3 py-2 text-xs leading-relaxed text-amber-100/90">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
                <span>
                  Open-Meteo 历史再分析归档存在约 {OPEN_METEO_LAG_DAYS} 天发布延迟（当前归档参考截止约{" "}
                  <strong className="tabular-nums">{archiveCutoffIso}</strong>
                  ）；最近几天的「历史预报归档」与「本机实况采集记录」则不受此延迟影响。
                </span>
              </div>
            )}
          </GlassCard>

          {/* Loading / Error / Data States */}
          {timelineLoading && !timelineData ? (
            <TimelineSkeleton />
          ) : timelineError && !timelineData ? (
            <ErrorState
              title="历史时间轴加载失败"
              message={timelineError}
              onRetry={() => void triggerLoadTimeline()}
            />
          ) : !timelineData || !hasAnyTimelineSnapshots ? (
            <EmptyState
              title="当前时间区间暂无时间轴快照"
              description="所选日期区间内暂未获取到 Open-Meteo 历史再分析数据、历史预报归档或本机实况采集记录。尝试选择近 30 天或重新查询。"
              action={
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <GlassButton
                    size="sm"
                    variant="primary"
                    onClick={() => handleSelectRangePreset("30d")}
                  >
                    切换到近 30 天
                  </GlassButton>
                  <GlassButton
                    size="sm"
                    variant="default"
                    onClick={() => void triggerLoadTimeline()}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>重新查询</span>
                  </GlassButton>
                </div>
              }
            />
          ) : (
            <>
              {/* Mandatory Provenance Notice Banner */}
              <div className="flex items-start gap-2.5 rounded-2xl border border-sky-300/25 bg-sky-500/10 px-4 py-3 text-xs leading-relaxed text-sky-100/90 backdrop-blur-md">
                <ShieldCheck
                  className="mt-0.5 h-4 w-4 shrink-0 text-sky-300"
                  aria-hidden="true"
                />
                <div className="space-y-0.5">
                  <div className="font-semibold text-white">
                    三源数据严格分离溯源声明
                  </div>
                  <p className="text-sky-100/80">
                    {timelineData.provenanceNotice || FALLBACK_PROVENANCE_NOTICE}
                  </p>
                </div>
              </div>

              {/* Prominent 三源数据溯源分栏 (Strictly Separated 3 Source Columns) */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {/* Source 1: Open-Meteo 历史再分析模型 */}
                <GlassCard
                  onClick={() => setChartSource("reanalysis")}
                  className={[
                    "space-y-3 border transition-all",
                    chartSource === "reanalysis"
                      ? "border-sky-300/55 bg-sky-500/16 shadow-[0_0_24px_rgba(56,189,248,0.18)]"
                      : "border-sky-300/20 bg-sky-500/[0.07]",
                  ].join(" ")}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-400/20 text-sky-200">
                        <Database className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div>
                        <h3 className="text-xs font-semibold text-white">
                          Open-Meteo 历史再分析模型
                        </h3>
                        <p className="text-[10px] text-sky-200/80">
                          Archive / ERA5 模型估算（非气象站实测）
                        </p>
                      </div>
                    </div>
                    <GlassBadge tone="info" className="shrink-0 tabular-nums">
                      {reanalysisSummary.count} 天
                    </GlassBadge>
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded-xl bg-black/20 p-2.5 text-[11px] tabular-nums">
                    <div>
                      <div className="text-white/55">区间均温</div>
                      <div className="mt-0.5 font-semibold text-white">
                        {formatTempValue(
                          reanalysisSummary.avgTemp,
                          settings.temperatureUnit
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="text-white/55">累计降水</div>
                      <div className="mt-0.5 font-semibold text-sky-200">
                        {reanalysisSummary.totalPrecip !== null
                          ? `${reanalysisSummary.totalPrecip.toFixed(1)} mm`
                          : "--"}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-white/60">
                    <span className="truncate tabular-nums">
                      {reanalysisSummary.firstDate && reanalysisSummary.lastDate
                        ? `${reanalysisSummary.firstDate} ~ ${reanalysisSummary.lastDate}`
                        : "区间内暂无再分析记录"}
                    </span>
                    <span className="shrink-0 font-medium text-sky-200">
                      {chartSource === "reanalysis" ? "当前图表源" : "点击切换图表"}
                    </span>
                  </div>
                </GlassCard>

                {/* Source 2: 历史预报归档 */}
                <GlassCard
                  onClick={() => setChartSource("forecast")}
                  className={[
                    "space-y-3 border transition-all",
                    chartSource === "forecast"
                      ? "border-violet-300/55 bg-violet-500/16 shadow-[0_0_24px_rgba(167,139,250,0.18)]"
                      : "border-violet-300/20 bg-violet-500/[0.07]",
                  ].join(" ")}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-violet-400/20 text-violet-200">
                        <Layers className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div>
                        <h3 className="text-xs font-semibold text-white">
                          历史预报归档
                        </h3>
                        <p className="text-[10px] text-violet-200/80">
                          SQLite forecast_runs 历史预报快照
                        </p>
                      </div>
                    </div>
                    <GlassBadge tone="default" className="shrink-0 tabular-nums border-violet-300/35 bg-violet-400/20 text-violet-100">
                      {forecastSummary.count} 条
                    </GlassBadge>
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded-xl bg-black/20 p-2.5 text-[11px] tabular-nums">
                    <div>
                      <div className="text-white/55">预报均温</div>
                      <div className="mt-0.5 font-semibold text-white">
                        {formatTempValue(
                          forecastSummary.avgTemp,
                          settings.temperatureUnit
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="text-white/55">累计预报降水</div>
                      <div className="mt-0.5 font-semibold text-violet-200">
                        {forecastSummary.totalPrecip !== null
                          ? `${forecastSummary.totalPrecip.toFixed(1)} mm`
                          : "--"}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-white/60">
                    <span className="truncate tabular-nums">
                      {forecastSummary.firstDate && forecastSummary.lastDate
                        ? `${forecastSummary.firstDate} ~ ${forecastSummary.lastDate}`
                        : "区间内暂无预报归档快照"}
                    </span>
                    <span className="shrink-0 font-medium text-violet-200">
                      {chartSource === "forecast" ? "当前图表源" : "点击切换图表"}
                    </span>
                  </div>
                </GlassCard>

                {/* Source 3: 本机实况采集记录 */}
                <GlassCard
                  onClick={() => setChartSource("local")}
                  className={[
                    "space-y-3 border transition-all",
                    chartSource === "local"
                      ? "border-emerald-300/55 bg-emerald-500/16 shadow-[0_0_24px_rgba(52,211,153,0.18)]"
                      : "border-emerald-300/20 bg-emerald-500/[0.07]",
                  ].join(" ")}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-400/20 text-emerald-200">
                        <HardDrive className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div>
                        <h3 className="text-xs font-semibold text-white">
                          本机实况采集记录
                        </h3>
                        <p className="text-[10px] text-emerald-200/80">
                          SQLite weather_records 本机按日聚合
                        </p>
                      </div>
                    </div>
                    <GlassBadge tone="success" className="shrink-0 tabular-nums">
                      {localSummary.count} 天
                    </GlassBadge>
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded-xl bg-black/20 p-2.5 text-[11px] tabular-nums">
                    <div>
                      <div className="text-white/55">采集均温</div>
                      <div className="mt-0.5 font-semibold text-white">
                        {formatTempValue(
                          localSummary.avgTemp,
                          settings.temperatureUnit
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="text-white/55">采集降水</div>
                      <div className="mt-0.5 font-semibold text-emerald-200">
                        {localSummary.totalPrecip !== null
                          ? `${localSummary.totalPrecip.toFixed(1)} mm`
                          : "--"}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-white/60">
                    <span className="truncate tabular-nums">
                      {localSummary.firstDate && localSummary.lastDate
                        ? `${localSummary.firstDate} ~ ${localSummary.lastDate}`
                        : "区间内暂无本机采集记录"}
                    </span>
                    <span className="shrink-0 font-medium text-emerald-200">
                      {chartSource === "local" ? "当前图表源" : "点击切换图表"}
                    </span>
                  </div>
                </GlassCard>
              </div>

              {/* Interactive Horizontal Timeline Scrubber & Selected-Day Inspection */}
              {timelineDates.length > 0 && (
                <GlassCard
                  title="交互式历史时间轴滑块 & 单日三源对照"
                  subtitle={`拖动滑块或点选日期查看 ${timelineDates[0]} ~ ${timelineDates[timelineDates.length - 1]} 任意一天的三源独立记录`}
                  icon={<Clock className="h-3.5 w-3.5 text-sky-300" />}
                  action={
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-label="前一天"
                        disabled={selectedDateIndex <= 0}
                        onClick={() =>
                          setSelectedDate(timelineDates[selectedDateIndex - 1])
                        }
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-white/10 text-white/80 hover:bg-white/20 disabled:opacity-35"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <span className="min-w-[120px] text-center text-xs font-semibold tabular-nums text-white">
                        {selectedDate ? formatDateWithWeekday(selectedDate) : "--"}
                      </span>
                      <button
                        type="button"
                        aria-label="后一天"
                        disabled={selectedDateIndex >= timelineDates.length - 1}
                        onClick={() =>
                          setSelectedDate(timelineDates[selectedDateIndex + 1])
                        }
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-white/10 text-white/80 hover:bg-white/20 disabled:opacity-35"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  }
                  className="space-y-4"
                >
                  {/* Range Scrubber Slider */}
                  <div className="space-y-2 rounded-2xl border border-white/10 bg-black/22 p-3">
                    <div className="flex items-center justify-between text-[11px] text-white/60 tabular-nums">
                      <span>{timelineDates[0]}</span>
                      <span className="text-sky-200">
                        第 {selectedDateIndex + 1} / {timelineDates.length} 天
                      </span>
                      <span>{timelineDates[timelineDates.length - 1]}</span>
                    </div>
                    <input
                      type="range"
                      aria-label="时间轴日期滑块"
                      min={0}
                      max={Math.max(0, timelineDates.length - 1)}
                      step={1}
                      value={selectedDateIndex}
                      onChange={(e) => {
                        const idx = Number(e.target.value);
                        if (timelineDates[idx]) {
                          setSelectedDate(timelineDates[idx]);
                        }
                      }}
                      className="weather-range w-full cursor-pointer"
                    />

                    {/* Scrollable Horizontal Visual Date Strip */}
                    <div className="weather-scroll flex gap-1.5 overflow-x-auto pb-1 pt-1">
                      {timelineDates.map((dateIso) => {
                        const isSelected = dateIso === selectedDate;
                        const hasReanalysis = reanalysisByDate.has(dateIso);
                        const hasForecast = forecastByDate.has(dateIso);
                        const hasLocal = localByDate.has(dateIso);
                        const previewSnap =
                          reanalysisByDate.get(dateIso) ??
                          localByDate.get(dateIso) ??
                          forecastByDate.get(dateIso);

                        return (
                          <button
                            key={dateIso}
                            type="button"
                            onClick={() => setSelectedDate(dateIso)}
                            className={[
                              "flex min-w-[66px] shrink-0 flex-col items-center gap-1 rounded-xl border px-2 py-1.5 text-[11px] transition-all",
                              isSelected
                                ? "border-sky-300/60 bg-sky-400/25 text-white shadow-sm"
                                : "border-white/10 bg-white/[0.04] text-white/70 hover:bg-white/10 hover:text-white",
                            ].join(" ")}
                          >
                            <span className="font-medium tabular-nums">
                              {formatShortDate(dateIso)}
                            </span>
                            <span className="text-[10px] font-semibold tabular-nums text-white/90">
                              {formatTempValue(
                                previewSnap?.tempMean ?? previewSnap?.tempMax,
                                settings.temperatureUnit
                              )}
                            </span>
                            <span className="flex items-center gap-1">
                              <span
                                title="Open-Meteo 再分析"
                                className={`h-1.5 w-1.5 rounded-full ${
                                  hasReanalysis ? "bg-sky-400" : "bg-white/15"
                                }`}
                              />
                              <span
                                title="历史预报归档"
                                className={`h-1.5 w-1.5 rounded-full ${
                                  hasForecast ? "bg-violet-400" : "bg-white/15"
                                }`}
                              />
                              <span
                                title="本机实况采集"
                                className={`h-1.5 w-1.5 rounded-full ${
                                  hasLocal ? "bg-emerald-400" : "bg-white/15"
                                }`}
                              />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Selected-Day 3-Source Side-by-Side Inspection Cards */}
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    {(
                      [
                        {
                          key: "reanalysis",
                          title: "Open-Meteo 历史再分析模型",
                          subtitle: "Archive / ERA5 模型估算",
                          borderClass: "border-sky-300/25 bg-sky-500/[0.08]",
                          badgeTone: "info" as const,
                          snap: selectedReanalysis,
                        },
                        {
                          key: "forecast",
                          title: "历史预报归档",
                          subtitle: "SQLite forecast_runs",
                          borderClass: "border-violet-300/25 bg-violet-500/[0.08]",
                          badgeTone: "default" as const,
                          snap: selectedForecast,
                        },
                        {
                          key: "local",
                          title: "本机实况采集记录",
                          subtitle: "SQLite weather_records",
                          borderClass: "border-emerald-300/25 bg-emerald-500/[0.08]",
                          badgeTone: "success" as const,
                          snap: selectedLocal,
                        },
                      ] as const
                    ).map((panel) => {
                      const snap = panel.snap;
                      const wmo =
                        snap?.weatherCode !== null &&
                        snap?.weatherCode !== undefined
                          ? getWmoInfo(snap.weatherCode, true)
                          : null;

                      return (
                        <div
                          key={panel.key}
                          className={`rounded-2xl border p-3.5 ${panel.borderClass}`}
                        >
                          <div className="mb-2.5 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-white">
                                {panel.title}
                              </div>
                              <div className="truncate text-[10px] text-white/60">
                                {panel.subtitle}
                              </div>
                            </div>
                            <GlassBadge tone={panel.badgeTone} className="text-[10px]">
                              {snap ? "有记录" : "当日无数据"}
                            </GlassBadge>
                          </div>

                          {snap ? (
                            <div className="space-y-2.5">
                              <div className="flex items-center justify-between rounded-xl bg-black/20 px-3 py-2">
                                <div className="flex items-center gap-2">
                                  {snap.weatherCode !== null &&
                                  snap.weatherCode !== undefined ? (
                                    <WeatherIcon
                                      weatherCode={snap.weatherCode}
                                      isDay
                                      size={30}
                                      animated={false}
                                    />
                                  ) : (
                                    <Cloud className="h-6 w-6 text-white/50" />
                                  )}
                                  <div>
                                    <div className="text-xs font-medium text-white">
                                      {wmo ? wmo.labelZh : "天气代码未知"}
                                    </div>
                                    <div className="text-[10px] text-white/55">
                                      均值{" "}
                                      {formatTempValue(
                                        snap.tempMean,
                                        settings.temperatureUnit
                                      )}
                                    </div>
                                  </div>
                                </div>
                                <div className="text-right tabular-nums">
                                  <div className="text-sm font-bold text-orange-300">
                                    {formatTempValue(
                                      snap.tempMax,
                                      settings.temperatureUnit
                                    )}
                                  </div>
                                  <div className="text-[11px] text-sky-300">
                                    {formatTempValue(
                                      snap.tempMin,
                                      settings.temperatureUnit
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="grid grid-cols-2 gap-2 text-[11px] tabular-nums">
                                <div className="rounded-lg bg-white/[0.05] px-2.5 py-1.5">
                                  <div className="text-white/55">日降水量</div>
                                  <div className="font-semibold text-sky-200">
                                    {snap.precipitationSum !== null &&
                                    snap.precipitationSum !== undefined
                                      ? `${snap.precipitationSum.toFixed(1)} mm`
                                      : "--"}
                                  </div>
                                </div>
                                <div className="rounded-lg bg-white/[0.05] px-2.5 py-1.5">
                                  <div className="text-white/55">最大风速</div>
                                  <div className="font-semibold text-teal-200">
                                    {formatWindSpeed(
                                      snap.windSpeedMax,
                                      settings.windSpeedUnit
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="truncate text-[10px] text-white/50 tabular-nums">
                                来源标识：{snap.dataSource} · 记录时间{" "}
                                {formatSnapshotTimestamp(snap.recordedAt)}
                              </div>
                            </div>
                          ) : (
                            <div className="flex h-[126px] items-center justify-center rounded-xl border border-dashed border-white/12 bg-black/15 px-3 text-center text-[11px] text-white/50">
                              {selectedDate} 暂无「{panel.title}」记录
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </GlassCard>
              )}

              {/* Single-Source Recharts Visualizations (Temperature, Precipitation, Wind) */}
              <GlassCard
                title={`时间轴气象曲线 · ${activeChartSourceMeta.title}`}
                subtitle="图表严格基于单一选定数据源绘制，绝不跨源混合计算"
                icon={<Thermometer className="h-3.5 w-3.5 text-orange-300" />}
                action={
                  <GlassBadge tone={activeChartSourceMeta.tone}>
                    {activeChartSourceMeta.badge}
                  </GlassBadge>
                }
                className="space-y-5"
              >
                {timelineChartPoints.length === 0 ? (
                  <div className="flex h-44 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-xs text-white/60">
                    「{activeChartSourceMeta.title}」在当前区间暂无可绘图数据，请点击上方其它数据源卡片切换查看。
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                    {/* 1. Temperature Chart */}
                    <div className="space-y-2.5 lg:col-span-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-white/95">
                          <Thermometer className="h-4 w-4 text-orange-300" />
                          <span>气温变化趋势 ({tempUnitLabel})</span>
                        </div>
                        <div className="flex items-center gap-3.5 text-[11px] text-white/70">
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

                      <div className="h-[240px] w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart
                            data={timelineChartPoints}
                            margin={{ top: 10, right: 14, left: 4, bottom: 0 }}
                            onClick={handleChartSelectDate}
                          >
                            <defs>
                              <linearGradient
                                id={`tmTempHigh-${uid}`}
                                x1="0"
                                y1="0"
                                x2="0"
                                y2="1"
                              >
                                <stop
                                  offset="0%"
                                  stopColor="#fb923c"
                                  stopOpacity={0.34}
                                />
                                <stop
                                  offset="100%"
                                  stopColor="#fb923c"
                                  stopOpacity={0.02}
                                />
                              </linearGradient>
                              <linearGradient
                                id={`tmTempLow-${uid}`}
                                x1="0"
                                y1="0"
                                x2="0"
                                y2="1"
                              >
                                <stop
                                  offset="0%"
                                  stopColor="#38bdf8"
                                  stopOpacity={0.28}
                                />
                                <stop
                                  offset="100%"
                                  stopColor="#38bdf8"
                                  stopOpacity={0.02}
                                />
                              </linearGradient>
                            </defs>
                            <CartesianGrid
                              stroke="rgba(255,255,255,0.08)"
                              strokeDasharray="3 4"
                              vertical={false}
                            />
                            <XAxis
                              dataKey="shortDate"
                              tick={{ fill: "rgba(255,255,255,0.65)", fontSize: 11 }}
                              axisLine={{ stroke: "rgba(255,255,255,0.14)" }}
                              tickLine={false}
                              minTickGap={18}
                            />
                            <YAxis
                              width={44}
                              tick={{ fill: "rgba(255,255,255,0.65)", fontSize: 11 }}
                              axisLine={false}
                              tickLine={false}
                              domain={["dataMin - 2", "dataMax + 2"]}
                              tickFormatter={(v: number) => `${Math.round(v)}°`}
                            />
                            <Tooltip
                              content={
                                <TimelineChartTooltip
                                  tempUnitLabel={tempUnitLabel}
                                  windUnitLabel={windUnitLabel}
                                  mode="temp"
                                />
                              }
                              cursor={{
                                stroke: "rgba(255,255,255,0.24)",
                                strokeDasharray: "3 3",
                              }}
                            />
                            {selectedShortDate && (
                              <ReferenceLine
                                x={selectedShortDate}
                                stroke="rgba(125,211,252,0.7)"
                                strokeDasharray="3 3"
                              />
                            )}
                            <Area
                              type="monotone"
                              dataKey="tempMax"
                              name="最高温"
                              stroke="#fb923c"
                              strokeWidth={2.2}
                              fill={`url(#tmTempHigh-${uid})`}
                              connectNulls
                              isAnimationActive={chartAnimations}
                              dot={timelineChartPoints.length <= 12 ? { r: 3, fill: "#fb923c" } : false}
                              activeDot={{ r: 5, fill: "#fb923c", stroke: "#ffffff", strokeWidth: 2 }}
                            />
                            <Area
                              type="monotone"
                              dataKey="tempMin"
                              name="最低温"
                              stroke="#38bdf8"
                              strokeWidth={2.2}
                              fill={`url(#tmTempLow-${uid})`}
                              connectNulls
                              isAnimationActive={chartAnimations}
                              dot={timelineChartPoints.length <= 12 ? { r: 3, fill: "#38bdf8" } : false}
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
                              isAnimationActive={chartAnimations}
                              dot={false}
                              activeDot={{ r: 4, fill: "#ffffff", stroke: "#38bdf8", strokeWidth: 1.5 }}
                            />
                          </ComposedChart>
                        </ResponsiveContainer>
                      </div>
                    </div>

                    {/* 2. Precipitation Chart */}
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-white/95">
                          <Droplets className="h-4 w-4 text-sky-400" />
                          <span>每日降水量 (mm)</span>
                        </div>
                        <span className="text-[11px] tabular-nums text-white/60">
                          峰值 {maxTimelinePrecip.toFixed(1)} mm
                        </span>
                      </div>
                      <div className="h-[210px] w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={timelineChartPoints}
                            margin={{ top: 10, right: 12, left: 4, bottom: 0 }}
                            onClick={handleChartSelectDate}
                          >
                            <defs>
                              <linearGradient
                                id={`tmPrecipBar-${uid}`}
                                x1="0"
                                y1="0"
                                x2="0"
                                y2="1"
                              >
                                <stop
                                  offset="0%"
                                  stopColor="#38bdf8"
                                  stopOpacity={0.95}
                                />
                                <stop
                                  offset="100%"
                                  stopColor="#2563eb"
                                  stopOpacity={0.5}
                                />
                              </linearGradient>
                            </defs>
                            <CartesianGrid
                              stroke="rgba(255,255,255,0.08)"
                              strokeDasharray="3 4"
                              vertical={false}
                            />
                            <XAxis
                              dataKey="shortDate"
                              tick={{ fill: "rgba(255,255,255,0.65)", fontSize: 11 }}
                              axisLine={{ stroke: "rgba(255,255,255,0.14)" }}
                              tickLine={false}
                              minTickGap={18}
                            />
                            <YAxis
                              width={42}
                              tick={{ fill: "rgba(255,255,255,0.65)", fontSize: 11 }}
                              axisLine={false}
                              tickLine={false}
                              domain={[
                                0,
                                maxTimelinePrecip > 0
                                  ? Math.ceil(maxTimelinePrecip * 1.18)
                                  : 2,
                              ]}
                            />
                            <Tooltip
                              content={
                                <TimelineChartTooltip
                                  tempUnitLabel={tempUnitLabel}
                                  windUnitLabel={windUnitLabel}
                                  mode="precip"
                                />
                              }
                              cursor={{ fill: "rgba(255,255,255,0.06)" }}
                            />
                            {selectedShortDate && (
                              <ReferenceLine
                                x={selectedShortDate}
                                stroke="rgba(125,211,252,0.7)"
                                strokeDasharray="3 3"
                              />
                            )}
                            <Bar
                              dataKey="precipitationSum"
                              name="日降水量"
                              fill={`url(#tmPrecipBar-${uid})`}
                              radius={[6, 6, 0, 0]}
                              maxBarSize={26}
                              isAnimationActive={chartAnimations}
                            />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>

                    {/* 3. Wind Chart */}
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-white/95">
                          <Wind className="h-4 w-4 text-teal-300" />
                          <span>每日最大风速 ({windUnitLabel})</span>
                        </div>
                      </div>
                      <div className="h-[210px] w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <AreaChart
                            data={timelineChartPoints}
                            margin={{ top: 10, right: 12, left: 4, bottom: 0 }}
                            onClick={handleChartSelectDate}
                          >
                            <defs>
                              <linearGradient
                                id={`tmWindArea-${uid}`}
                                x1="0"
                                y1="0"
                                x2="0"
                                y2="1"
                              >
                                <stop
                                  offset="0%"
                                  stopColor="#2dd4bf"
                                  stopOpacity={0.38}
                                />
                                <stop
                                  offset="100%"
                                  stopColor="#0ea5e9"
                                  stopOpacity={0.02}
                                />
                              </linearGradient>
                            </defs>
                            <CartesianGrid
                              stroke="rgba(255,255,255,0.08)"
                              strokeDasharray="3 4"
                              vertical={false}
                            />
                            <XAxis
                              dataKey="shortDate"
                              tick={{ fill: "rgba(255,255,255,0.65)", fontSize: 11 }}
                              axisLine={{ stroke: "rgba(255,255,255,0.14)" }}
                              tickLine={false}
                              minTickGap={18}
                            />
                            <YAxis
                              width={42}
                              tick={{ fill: "rgba(255,255,255,0.65)", fontSize: 11 }}
                              axisLine={false}
                              tickLine={false}
                              domain={[0, "dataMax + 4"]}
                              tickFormatter={(v: number) => `${Math.round(v)}`}
                            />
                            <Tooltip
                              content={
                                <TimelineChartTooltip
                                  tempUnitLabel={tempUnitLabel}
                                  windUnitLabel={windUnitLabel}
                                  mode="wind"
                                />
                              }
                              cursor={{
                                stroke: "rgba(255,255,255,0.24)",
                                strokeDasharray: "3 3",
                              }}
                            />
                            {selectedShortDate && (
                              <ReferenceLine
                                x={selectedShortDate}
                                stroke="rgba(45,212,191,0.7)"
                                strokeDasharray="3 3"
                              />
                            )}
                            <Area
                              type="monotone"
                              dataKey="windSpeedMax"
                              name="最大风速"
                              stroke="#2dd4bf"
                              strokeWidth={2.2}
                              fill={`url(#tmWindArea-${uid})`}
                              connectNulls
                              isAnimationActive={chartAnimations}
                              dot={timelineChartPoints.length <= 12 ? { r: 3, fill: "#2dd4bf" } : false}
                              activeDot={{ r: 5, fill: "#2dd4bf", stroke: "#ffffff", strokeWidth: 2 }}
                            />
                          </AreaChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  </div>
                )}
              </GlassCard>
            </>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: 年度天气报告 & Weather Wrapped                              */}
      {/* ================================================================= */}
      {activeSubTab === "annual" && (
        <div className="space-y-4">
          {/* Year Selector & Generate Button */}
          <GlassCard className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-white/75">
                <Award className="h-4 w-4 text-amber-300" aria-hidden="true" />
                <span>选择年份</span>
              </span>
              <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-white/12 bg-white/[0.06] p-1">
                {ANNUAL_YEAR_OPTIONS.map((yr) => {
                  const active = selectedYear === yr;
                  return (
                    <button
                      key={yr}
                      type="button"
                      onClick={() => {
                        setUserPickedYear(true);
                        setSelectedYear(yr);
                      }}
                      className={[
                        "rounded-lg px-3 py-1.5 text-xs font-semibold tabular-nums transition-all",
                        active
                          ? "border border-sky-300/45 bg-sky-400/28 text-white shadow-sm"
                          : "border border-transparent text-white/70 hover:bg-white/10 hover:text-white",
                      ].join(" ")}
                    >
                      {yr}
                    </button>
                  );
                })}
              </div>
            </div>

            <GlassButton
              variant="primary"
              size="sm"
              loading={annualReportLoading}
              onClick={() => void handleGenerateAnnualReport()}
            >
              {!annualReportLoading && (
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>生成年度报告</span>
            </GlassButton>
          </GlassCard>

          {/* Loading / Error / Empty / Report Showcase */}
          {annualReportLoading && !annualReport ? (
            <AnnualReportSkeleton />
          ) : annualReportError && !annualReport ? (
            <ErrorState
              title={`${selectedYear} 年度天气报告生成失败`}
              message={annualReportError}
              onRetry={() => void handleGenerateAnnualReport()}
            />
          ) : !annualReport ? (
            <EmptyState
              title={`尚未生成 ${cityDisplayName} ${selectedYear} 年度天气报告`}
              description="点击下方按钮，基于 Open-Meteo 历史气象再分析模型计算全年极值、12 个月温雨走势，并生成专属 Weather Wrapped 可分享高清海报。"
              action={
                <GlassButton
                  variant="primary"
                  size="sm"
                  loading={annualReportLoading}
                  onClick={() => void handleGenerateAnnualReport()}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>生成年度报告</span>
                </GlassButton>
              }
            />
          ) : (
            <div className="space-y-4">
              {/* Mandatory Annual Disclaimer Banner */}
              <div className="flex items-start gap-2.5 rounded-2xl border border-sky-300/25 bg-sky-500/10 px-4 py-3 text-xs leading-relaxed text-sky-100/90 backdrop-blur-md">
                <Info
                  className="mt-0.5 h-4 w-4 shrink-0 text-sky-300"
                  aria-hidden="true"
                />
                <div className="flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-white">
                      {annualReport.cityName} · {annualReport.year} 年度天气报告
                    </span>
                    <GlassBadge tone="info" className="text-[10px]">
                      {annualReport.wrappedPoster.dataSourceBadge}
                    </GlassBadge>
                    <GlassBadge tone="default" className="tabular-nums text-[10px]">
                      已分析 {annualReport.daysAnalyzed} 天
                    </GlassBadge>
                  </div>
                  <p className="text-sky-100/80">{annualReport.disclaimer}</p>
                </div>
              </div>

              {/* Side-by-Side Analytics (Left) + WeatherWrappedPoster (Right) */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
                {/* Left Column: Annual KPIs + Weather-Type Pills + 12-Month Chart */}
                <div className="space-y-4 lg:col-span-7">
                  {/* Annual KPI Cards */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <GlassCard className="space-y-1 p-3.5">
                      <div className="flex items-center gap-1.5 text-[11px] text-white/65">
                        <Thermometer className="h-3.5 w-3.5 text-slate-200" />
                        <span>年均气温</span>
                      </div>
                      <div className="text-xl font-bold tabular-nums text-white">
                        {formatTempValue(
                          annualReport.avgTempMean,
                          settings.temperatureUnit
                        )}
                      </div>
                      <div className="text-[11px] tabular-nums text-white/55">
                        统计 {annualReport.daysAnalyzed} 天
                      </div>
                    </GlassCard>

                    <GlassCard className="space-y-1 p-3.5">
                      <div className="flex items-center gap-1.5 text-[11px] text-white/65">
                        <Flame className="h-3.5 w-3.5 text-orange-300" />
                        <span>年度最热日</span>
                      </div>
                      <div className="text-xl font-bold tabular-nums text-orange-200">
                        {formatTempValue(
                          annualReport.hottestTemp,
                          settings.temperatureUnit
                        )}
                      </div>
                      <div className="text-[11px] tabular-nums text-white/55">
                        {annualReport.hottestDay ?? "--"}
                      </div>
                    </GlassCard>

                    <GlassCard className="space-y-1 p-3.5">
                      <div className="flex items-center gap-1.5 text-[11px] text-white/65">
                        <Snowflake className="h-3.5 w-3.5 text-sky-300" />
                        <span>年度最冷日</span>
                      </div>
                      <div className="text-xl font-bold tabular-nums text-sky-200">
                        {formatTempValue(
                          annualReport.coldestTemp,
                          settings.temperatureUnit
                        )}
                      </div>
                      <div className="text-[11px] tabular-nums text-white/55">
                        {annualReport.coldestDay ?? "--"}
                      </div>
                    </GlassCard>

                    <GlassCard className="space-y-1 p-3.5">
                      <div className="flex items-center gap-1.5 text-[11px] text-white/65">
                        <Droplets className="h-3.5 w-3.5 text-blue-300" />
                        <span>全年总降水量</span>
                      </div>
                      <div className="text-xl font-bold tabular-nums text-blue-200">
                        {annualReport.totalPrecipMm.toFixed(1)} mm
                      </div>
                      <div className="text-[11px] tabular-nums text-white/55">
                        全年降雨 {annualReport.rainyDays} 天
                      </div>
                    </GlassCard>

                    <GlassCard className="space-y-1 p-3.5">
                      <div className="flex items-center gap-1.5 text-[11px] text-white/65">
                        <CloudRain className="h-3.5 w-3.5 text-cyan-300" />
                        <span>最大单日降水</span>
                      </div>
                      <div className="text-xl font-bold tabular-nums text-cyan-200">
                        {annualReport.wettestPrecipMm !== null &&
                        annualReport.wettestPrecipMm !== undefined
                          ? `${annualReport.wettestPrecipMm.toFixed(1)} mm`
                          : "--"}
                      </div>
                      <div className="text-[11px] tabular-nums text-white/55">
                        {annualReport.wettestDay ?? "无明显降水日"}
                      </div>
                    </GlassCard>

                    <GlassCard className="space-y-1 p-3.5">
                      <div className="flex items-center gap-1.5 text-[11px] text-white/65">
                        <Wind className="h-3.5 w-3.5 text-teal-300" />
                        <span>年度最大日风速</span>
                      </div>
                      <div className="text-xl font-bold tabular-nums text-teal-200">
                        {formatWindSpeed(
                          annualReport.windiestSpeedKmh,
                          settings.windSpeedUnit
                        )}
                      </div>
                      <div className="text-[11px] tabular-nums text-white/55">
                        {annualReport.windiestDay ?? "--"}
                      </div>
                    </GlassCard>
                  </div>

                  {/* Weather-Type Distribution Pills */}
                  <GlassCard
                    title="全年天气类型分布"
                    subtitle="按 WMO 气象代码分类统计晴、多云/阴雾、降雨与降雪天数"
                    icon={<Sun className="h-3.5 w-3.5 text-amber-300" />}
                    className="space-y-3"
                  >
                    <div className="flex flex-wrap gap-2">
                      {(
                        [
                          {
                            label: "晴天",
                            days: annualReport.sunnyDays,
                            icon: Sun,
                            classes:
                              "border-amber-300/35 bg-amber-400/18 text-amber-100",
                          },
                          {
                            label: "多云/阴雾",
                            days: annualReport.cloudyDays,
                            icon: Cloud,
                            classes:
                              "border-slate-300/30 bg-slate-300/15 text-slate-100",
                          },
                          {
                            label: "降雨日",
                            days: annualReport.rainyDays,
                            icon: CloudRain,
                            classes:
                              "border-sky-300/35 bg-sky-400/18 text-sky-100",
                          },
                          {
                            label: "降雪日",
                            days: annualReport.snowyDays,
                            icon: Snowflake,
                            classes:
                              "border-cyan-200/35 bg-cyan-200/18 text-cyan-50",
                          },
                        ] as const
                      ).map((pill) => {
                        const Icon = pill.icon;
                        const pct = Math.round(
                          (pill.days / Math.max(1, annualReport.daysAnalyzed)) *
                            100
                        );
                        return (
                          <span
                            key={pill.label}
                            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium tabular-nums backdrop-blur-md ${pill.classes}`}
                          >
                            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>{pill.label}</span>
                            <strong className="font-bold">{pill.days} 天</strong>
                            <span className="text-[11px] opacity-75">
                              ({pct}%)
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  </GlassCard>

                  {/* Recharts 12-Month Temperature & Precipitation Chart */}
                  <GlassCard
                    title={`${annualReport.year} 年逐月气温与降水走势`}
                    subtitle={`左轴：月均最高 / 均值 / 最低气温 (${tempUnitLabel}) · 右轴：月累计降水量 (mm)`}
                    icon={<CalendarDays className="h-3.5 w-3.5 text-sky-300" />}
                    className="space-y-3"
                  >
                    <div className="flex flex-wrap items-center gap-3.5 text-[11px] text-white/70">
                      <span className="flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-orange-400" />
                        月均最高温
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="h-0.5 w-3 border-t-2 border-dashed border-slate-100" />
                        月均温
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-sky-400" />
                        月均最低温
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-sm bg-blue-400/75" />
                        月降水量 (mm)
                      </span>
                    </div>

                    {monthlyChartPoints.length === 0 ? (
                      <div className="flex h-64 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-xs text-white/55">
                        暂无逐月统计数据
                      </div>
                    ) : (
                      <div className="h-[290px] w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart
                            data={monthlyChartPoints}
                            margin={{ top: 12, right: 8, left: 4, bottom: 0 }}
                          >
                            <defs>
                              <linearGradient
                                id={`annualPrecipBar-${uid}`}
                                x1="0"
                                y1="0"
                                x2="0"
                                y2="1"
                              >
                                <stop
                                  offset="0%"
                                  stopColor="#38bdf8"
                                  stopOpacity={0.72}
                                />
                                <stop
                                  offset="100%"
                                  stopColor="#2563eb"
                                  stopOpacity={0.22}
                                />
                              </linearGradient>
                            </defs>
                            <CartesianGrid
                              stroke="rgba(255,255,255,0.08)"
                              strokeDasharray="3 4"
                              vertical={false}
                            />
                            <XAxis
                              dataKey="label"
                              tick={{ fill: "rgba(255,255,255,0.68)", fontSize: 11 }}
                              axisLine={{ stroke: "rgba(255,255,255,0.14)" }}
                              tickLine={false}
                            />
                            <YAxis
                              yAxisId="temp"
                              width={44}
                              tick={{ fill: "rgba(255,255,255,0.68)", fontSize: 11 }}
                              axisLine={false}
                              tickLine={false}
                              domain={["dataMin - 3", "dataMax + 3"]}
                              tickFormatter={(v: number) => `${Math.round(v)}°`}
                            />
                            <YAxis
                              yAxisId="precip"
                              orientation="right"
                              width={46}
                              tick={{ fill: "rgba(147,197,253,0.72)", fontSize: 11 }}
                              axisLine={false}
                              tickLine={false}
                              domain={[
                                0,
                                maxMonthlyPrecip > 0
                                  ? Math.ceil(maxMonthlyPrecip * 1.25)
                                  : 20,
                              ]}
                              tickFormatter={(v: number) => `${Math.round(v)}`}
                            />
                            <Tooltip
                              content={
                                <MonthlyClimateTooltip
                                  tempUnitLabel={tempUnitLabel}
                                />
                              }
                              cursor={{ fill: "rgba(255,255,255,0.05)" }}
                            />
                            <Bar
                              yAxisId="precip"
                              dataKey="totalPrecipMm"
                              name="月降水量"
                              fill={`url(#annualPrecipBar-${uid})`}
                              radius={[6, 6, 0, 0]}
                              maxBarSize={24}
                              isAnimationActive={chartAnimations}
                            />
                            <Line
                              yAxisId="temp"
                              type="monotone"
                              dataKey="avgTempMax"
                              name="月均最高"
                              stroke="#fb923c"
                              strokeWidth={2.3}
                              isAnimationActive={chartAnimations}
                              dot={{ r: 3, fill: "#fb923c", strokeWidth: 0 }}
                              activeDot={{ r: 5, fill: "#fb923c", stroke: "#ffffff", strokeWidth: 2 }}
                            />
                            <Line
                              yAxisId="temp"
                              type="monotone"
                              dataKey="avgTempMean"
                              name="月均温"
                              stroke="#f1f5f9"
                              strokeWidth={1.8}
                              strokeDasharray="4 3"
                              isAnimationActive={chartAnimations}
                              dot={{ r: 2.5, fill: "#f8fafc", strokeWidth: 0 }}
                              activeDot={{ r: 4.5, fill: "#ffffff", stroke: "#38bdf8", strokeWidth: 1.5 }}
                            />
                            <Line
                              yAxisId="temp"
                              type="monotone"
                              dataKey="avgTempMin"
                              name="月均最低"
                              stroke="#38bdf8"
                              strokeWidth={2.3}
                              isAnimationActive={chartAnimations}
                              dot={{ r: 3, fill: "#38bdf8", strokeWidth: 0 }}
                              activeDot={{ r: 5, fill: "#38bdf8", stroke: "#ffffff", strokeWidth: 2 }}
                            />
                          </ComposedChart>
                        </ResponsiveContainer>
                      </div>
                    )}
                  </GlassCard>
                </div>

                {/* Right Column: Side-by-Side WeatherWrappedPoster + PNG Export */}
                <div className="lg:col-span-5">
                  <WeatherWrappedPoster
                    report={annualReport}
                    temperatureUnit={settings.temperatureUnit}
                    windSpeedUnit={settings.windSpeedUnit}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default TimeMachinePage;
