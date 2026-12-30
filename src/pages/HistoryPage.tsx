import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Calendar,
  CalendarDays,
  CalendarRange,
  Clock,
  CloudRain,
  Database,
  Droplets,
  Gauge,
  GitCompareArrows,
  HardDrive,
  History,
  Info,
  Plus,
  RefreshCw,
  Snowflake,
  Sunrise,
  Sunset,
  Thermometer,
  Wind,
} from "lucide-react";
import { WeatherIcon } from "@/animations/WeatherIcon";
import {
  computeHistoricalSummary,
  HistoryCompareChart,
  HistoryPrecipChart,
  HistoryTempChart,
  HistoryWindChart,
} from "@/charts/HistoryCharts";
import {
  EmptyState,
  ErrorState,
  GlassBadge,
  GlassButton,
  GlassCard,
  GlassToggle,
  LoadingState,
} from "@/components/GlassPrimitives";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type {
  HistoricalWeatherDay,
  HistoricalWeatherResponse,
  LocalWeatherRecord,
} from "@/types/weather";
import {
  formatPressure,
  formatTemperature,
  formatWindSpeed,
} from "@/utils/units";
import { getWmoInfo } from "@/utils/wmo";

type RangePreset = "single" | "7d" | "30d" | "custom";
type ComparePreset = "prev_period" | "prev_month" | "last_year" | "custom";
type ProvenanceTab = "all" | "reanalysis" | "local";

const OPEN_METEO_ARCHIVE_DELAY_DAYS = 5;
const MAX_RANGE_DAYS = 366;

const EXPLICIT_REANALYSIS_BADGE =
  "数据来源：Open-Meteo Historical Weather API（再分析气象模型估算，非当地气象站实测值）";
const EXPLICIT_LOCAL_RECORDS_BADGE =
  "数据来源：本机运行期间自动记录的实时天气快照（SQLite weather_records）";

function formatLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getTodayIso(): string {
  return formatLocalIsoDate(new Date());
}

function parseIsoParts(iso: string): [number, number, number] | null {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(d)) {
    return null;
  }
  return [y, mo, d];
}

function formatUtcIsoDate(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function shiftIsoDate(iso: string, deltaDays: number): string {
  const parts = parseIsoParts(iso);
  if (!parts) return iso;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  return formatUtcIsoDate(dt);
}

function shiftIsoMonth(iso: string, deltaMonths: number): string {
  const parts = parseIsoParts(iso);
  if (!parts) return iso;
  const [y, mo, d] = parts;
  const targetFirst = new Date(Date.UTC(y, mo - 1 + deltaMonths, 1));
  const lastDayOfTarget = new Date(
    Date.UTC(targetFirst.getUTCFullYear(), targetFirst.getUTCMonth() + 1, 0)
  ).getUTCDate();
  const clampedDay = Math.min(d, lastDayOfTarget);
  return formatUtcIsoDate(
    new Date(
      Date.UTC(
        targetFirst.getUTCFullYear(),
        targetFirst.getUTCMonth(),
        clampedDay
      )
    )
  );
}

function shiftIsoYear(iso: string, deltaYears: number): string {
  return shiftIsoMonth(iso, deltaYears * 12);
}

function diffDaysInclusive(startIso: string, endIso: string): number {
  const s = parseIsoParts(startIso);
  const e = parseIsoParts(endIso);
  if (!s || !e) return 0;
  const sMs = Date.UTC(s[0], s[1] - 1, s[2]);
  const eMs = Date.UTC(e[0], e[1] - 1, e[2]);
  return Math.floor((eMs - sMs) / 86_400_000) + 1;
}

function computeCompareRange(
  startIso: string,
  endIso: string,
  preset: Exclude<ComparePreset, "custom">
): { start: string; end: string } {
  const spanDays = Math.max(1, diffDaysInclusive(startIso, endIso));
  switch (preset) {
    case "prev_period": {
      const end = shiftIsoDate(startIso, -1);
      const start = shiftIsoDate(end, -(spanDays - 1));
      return { start, end };
    }
    case "prev_month": {
      return {
        start: shiftIsoMonth(startIso, -1),
        end: shiftIsoMonth(endIso, -1),
      };
    }
    case "last_year": {
      return {
        start: shiftIsoYear(startIso, -1),
        end: shiftIsoYear(endIso, -1),
      };
    }
  }
}

function formatDateWeekday(isoDate: string): string {
  const parts = parseIsoParts(isoDate);
  if (!parts) return isoDate;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return weekdays[dt.getUTCDay()];
}

function formatTimeShort(isoOrLocal: string | null | undefined): string {
  if (!isoOrLocal) return "--";
  const m = isoOrLocal.match(/T(\d{2}:\d{2})/);
  if (m) return m[1];
  return isoOrLocal;
}

function formatRecordedTimestamp(iso: string, timezone?: string): string {
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    return new Intl.DateTimeFormat("zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: timezone && timezone !== "auto" ? timezone : undefined,
    }).format(dt);
  } catch {
    return iso.replace("T", " ").slice(0, 16);
  }
}

function formatRangeLabel(start: string, end: string): string {
  return start === end ? start : `${start} ~ ${end}`;
}

export const HistoryPage: React.FC = () => {
  const isTauri = useWeatherStore((s) => s.isTauri);
  const cities = useWeatherStore((s) => s.cities);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const settings = useWeatherStore((s) => s.settings);
  const historyByKey = useWeatherStore((s) => s.historyByKey);
  const fetchHistory = useWeatherStore((s) => s.fetchHistory);
  const setActiveTab = useWeatherStore((s) => s.setActiveTab);
  const showToast = useWeatherStore((s) => s.showToast);

  const todayIso = useMemo(() => getTodayIso(), []);
  const safeArchiveEndIso = useMemo(
    () => shiftIsoDate(todayIso, -OPEN_METEO_ARCHIVE_DELAY_DAYS),
    [todayIso]
  );

  // Primary range state (default: last 7 days ending 5 days ago)
  const [preset, setPreset] = useState<RangePreset>("7d");
  const [startDate, setStartDate] = useState<string>(() =>
    shiftIsoDate(safeArchiveEndIso, -6)
  );
  const [endDate, setEndDate] = useState<string>(() => safeArchiveEndIso);

  // Compare mode state
  const [compareEnabled, setCompareEnabled] = useState<boolean>(false);
  const [comparePreset, setComparePreset] =
    useState<ComparePreset>("prev_period");
  const [compareStart, setCompareStart] = useState<string>(() =>
    shiftIsoDate(safeArchiveEndIso, -13)
  );
  const [compareEnd, setCompareEnd] = useState<string>(() =>
    shiftIsoDate(safeArchiveEndIso, -7)
  );

  // View tab (defaults to "all" so both provenance sections are prominently distinct)
  const [provenanceTab, setProvenanceTab] = useState<ProvenanceTab>("all");

  // Independent loading/error states so Compare Mode never hides Period A
  const [primaryLoading, setPrimaryLoading] = useState<boolean>(false);
  const [primaryError, setPrimaryError] = useState<string | null>(null);
  const [compareLoading, setCompareLoading] = useState<boolean>(false);
  const [compareError, setCompareError] = useState<string | null>(null);

  const activeCity = useMemo(
    () => cities.find((c) => c.id === activeCityId) ?? null,
    [cities, activeCityId]
  );

  const primaryValidationError = useMemo(() => {
    if (!startDate || !endDate) return "请选择有效的起始与结束日期";
    if (startDate > endDate) return "开始日期不能晚于结束日期";
    if (endDate > todayIso) return "历史查询结束日期不能晚于今天";
    if (diffDaysInclusive(startDate, endDate) > MAX_RANGE_DAYS) {
      return `单次查询区间不能超过 ${MAX_RANGE_DAYS} 天`;
    }
    return null;
  }, [startDate, endDate, todayIso]);

  const compareValidationError = useMemo(() => {
    if (!compareEnabled) return null;
    if (!compareStart || !compareEnd) return "请选择有效的对比时间区间";
    if (compareStart > compareEnd) return "对比开始日期不能晚于结束日期";
    if (compareEnd > todayIso) return "对比结束日期不能晚于今天";
    if (diffDaysInclusive(compareStart, compareEnd) > MAX_RANGE_DAYS) {
      return `对比区间不能超过 ${MAX_RANGE_DAYS} 天`;
    }
    return null;
  }, [compareEnabled, compareStart, compareEnd, todayIso]);

  const includesRecentFiveDays = useMemo(() => {
    const primaryRecent = Boolean(endDate && endDate > safeArchiveEndIso);
    const compareRecent = Boolean(
      compareEnabled && compareEnd && compareEnd > safeArchiveEndIso
    );
    return primaryRecent || compareRecent;
  }, [endDate, compareEnabled, compareEnd, safeArchiveEndIso]);

  // Resolve cached responses from store
  const primaryKey =
    activeCityId !== null ? `${activeCityId}:${startDate}:${endDate}` : "";
  const compareKey =
    activeCityId !== null ? `${activeCityId}:${compareStart}:${compareEnd}` : "";

  const primaryData: HistoricalWeatherResponse | undefined = useMemo(() => {
    if (activeCityId === null) return undefined;
    const exact = historyByKey[primaryKey];
    if (exact) return exact;
    // Graceful non-Tauri browser preview fallback if test harness injected another date range
    if (!isTauri) {
      const prefix = `${activeCityId}:`;
      const matchedKey = Object.keys(historyByKey).find((k) =>
        k.startsWith(prefix)
      );
      if (matchedKey) return historyByKey[matchedKey];
    }
    return undefined;
  }, [activeCityId, historyByKey, primaryKey, isTauri]);

  const compareData: HistoricalWeatherResponse | undefined = useMemo(() => {
    if (!compareEnabled || activeCityId === null) return undefined;
    return historyByKey[compareKey];
  }, [compareEnabled, activeCityId, historyByKey, compareKey]);

  // Apply primary preset
  const handleSelectPreset = useCallback(
    (nextPreset: RangePreset) => {
      setPreset(nextPreset);
      let nextStart = startDate;
      let nextEnd = endDate;

      if (nextPreset === "single") {
        nextStart = safeArchiveEndIso;
        nextEnd = safeArchiveEndIso;
      } else if (nextPreset === "7d") {
        nextEnd = safeArchiveEndIso;
        nextStart = shiftIsoDate(safeArchiveEndIso, -6);
      } else if (nextPreset === "30d") {
        nextEnd = safeArchiveEndIso;
        nextStart = shiftIsoDate(safeArchiveEndIso, -29);
      }

      if (nextPreset !== "custom") {
        setStartDate(nextStart);
        setEndDate(nextEnd);
        if (comparePreset !== "custom") {
          const cmp = computeCompareRange(nextStart, nextEnd, comparePreset);
          setCompareStart(cmp.start);
          setCompareEnd(cmp.end);
        }
      }
    },
    [startDate, endDate, safeArchiveEndIso, comparePreset]
  );

  // Keep non-custom compare preset synced whenever Period A changes
  const handlePrimaryStartChange = useCallback(
    (val: string) => {
      setStartDate(val);
      if (preset === "single") {
        setEndDate(val);
        if (comparePreset !== "custom" && val) {
          const cmp = computeCompareRange(val, val, comparePreset);
          setCompareStart(cmp.start);
          setCompareEnd(cmp.end);
        }
      } else {
        setPreset("custom");
        if (comparePreset !== "custom" && val && endDate && val <= endDate) {
          const cmp = computeCompareRange(val, endDate, comparePreset);
          setCompareStart(cmp.start);
          setCompareEnd(cmp.end);
        }
      }
    },
    [preset, comparePreset, endDate]
  );

  const handlePrimaryEndChange = useCallback(
    (val: string) => {
      setEndDate(val);
      setPreset("custom");
      if (comparePreset !== "custom" && startDate && val && startDate <= val) {
        const cmp = computeCompareRange(startDate, val, comparePreset);
        setCompareStart(cmp.start);
        setCompareEnd(cmp.end);
      }
    },
    [comparePreset, startDate]
  );

  const handleSelectComparePreset = useCallback(
    (nextCmp: ComparePreset) => {
      setComparePreset(nextCmp);
      if (nextCmp !== "custom" && !primaryValidationError) {
        const cmp = computeCompareRange(startDate, endDate, nextCmp);
        setCompareStart(cmp.start);
        setCompareEnd(cmp.end);
      }
    },
    [primaryValidationError, startDate, endDate]
  );

  // Load primary historical range
  const loadPrimary = useCallback(
    async (forceRefresh = false) => {
      if (activeCityId === null || primaryValidationError) return;
      if (!isTauri) {
        if (forceRefresh) {
          showToast("历史气象在线查询需要在 Windows 桌面客户端运行", "info");
        }
        return;
      }

      if (!forceRefresh && useWeatherStore.getState().historyByKey[primaryKey]) {
        setPrimaryError(null);
        return;
      }

      setPrimaryLoading(true);
      setPrimaryError(null);
      const resp = await fetchHistory(
        activeCityId,
        startDate,
        endDate,
        forceRefresh
      );
      setPrimaryLoading(false);
      if (!resp) {
        setPrimaryError(
          useWeatherStore.getState().historyError ||
            "获取历史气象数据失败，请稍后重试"
        );
      }
    },
    [
      activeCityId,
      primaryValidationError,
      isTauri,
      primaryKey,
      fetchHistory,
      startDate,
      endDate,
      showToast,
    ]
  );

  // Load compare historical range
  const loadCompare = useCallback(
    async (forceRefresh = false) => {
      if (
        !compareEnabled ||
        activeCityId === null ||
        compareValidationError
      ) {
        return;
      }
      if (!isTauri) return;

      if (!forceRefresh && useWeatherStore.getState().historyByKey[compareKey]) {
        setCompareError(null);
        return;
      }

      setCompareLoading(true);
      setCompareError(null);
      const resp = await fetchHistory(
        activeCityId,
        compareStart,
        compareEnd,
        forceRefresh
      );
      setCompareLoading(false);
      if (!resp) {
        setCompareError(
          useWeatherStore.getState().historyError ||
            "获取对比区间历史数据失败，请稍后重试"
        );
      }
    },
    [
      compareEnabled,
      activeCityId,
      compareValidationError,
      isTauri,
      compareKey,
      fetchHistory,
      compareStart,
      compareEnd,
    ]
  );

  // Auto-fetch primary range when city or valid date range changes
  useEffect(() => {
    void loadPrimary(false);
  }, [loadPrimary]);

  // Auto-fetch compare range when compare mode is toggled on or compare dates change
  useEffect(() => {
    if (compareEnabled) {
      void loadCompare(false);
    }
  }, [compareEnabled, loadCompare]);

  const handleForceRefresh = useCallback(async () => {
    await loadPrimary(true);
    if (compareEnabled) {
      await loadCompare(true);
    }
  }, [loadPrimary, loadCompare, compareEnabled]);

  const historicalDays: HistoricalWeatherDay[] = useMemo(
    () => primaryData?.historicalDays ?? [],
    [primaryData]
  );

  const localRecords: LocalWeatherRecord[] = useMemo(() => {
    const records = primaryData?.localRecords ?? [];
    return [...records].sort((a, b) =>
      b.recordedAt.localeCompare(a.recordedAt)
    );
  }, [primaryData]);

  const summary = useMemo(
    () => computeHistoricalSummary(historicalDays),
    [historicalDays]
  );

  const chartAnimations =
    settings.animationsEnabled &&
    !settings.reduceMotion &&
    !settings.lowPowerMode;

  if (!activeCity) {
    return (
      <div className="mx-auto max-w-4xl py-6">
        <EmptyState
          title="尚未选择查询城市"
          description="请先在城市管理中添加或选择一个城市，以查询历史天气再分析模型数据与本机运行快照。"
          action={
            <GlassButton
              variant="primary"
              size="sm"
              onClick={() => setActiveTab("cities")}
            >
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
  const periodALabel = formatRangeLabel(
    primaryData?.startDate ?? startDate,
    primaryData?.endDate ?? endDate
  );
  const periodBLabel = formatRangeLabel(
    compareData?.startDate ?? compareStart,
    compareData?.endDate ?? compareEnd
  );

  const showReanalysis = provenanceTab === "all" || provenanceTab === "reanalysis";
  const showLocalRecords = provenanceTab === "all" || provenanceTab === "local";

  return (
    <div className="mx-auto max-w-5xl space-y-4 pb-6">
      {/* Header & Query Controls Card */}
      <GlassCard elevated className="space-y-4 p-4">
        {/* Top Row: Title + City + Actions */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl border border-white/20 bg-gradient-to-br from-sky-500/35 via-indigo-500/25 to-violet-500/30 shadow-inner">
              <History className="h-[18px] w-[18px] text-sky-200" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-lg font-semibold tracking-tight text-white">
                  历史天气中心
                </h1>
                <span className="text-sm font-medium text-white/75">
                  · {cityDisplayName}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-white/58">
                {citySubLabel && <span>{citySubLabel}</span>}
                <span className="tabular-nums">· 区间 {periodALabel}</span>
                {primaryData?.fromCache && (
                  <GlassBadge tone="default" className="text-[10px] py-0">
                    SQLite 缓存命中
                  </GlassBadge>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2 rounded-xl border border-violet-300/25 bg-violet-500/12 px-3 py-1.5">
              <GitCompareArrows className="h-3.5 w-3.5 text-violet-200" />
              <GlassToggle
                checked={compareEnabled}
                onChange={(checked) => {
                  setCompareEnabled(checked);
                  if (checked && comparePreset !== "custom" && !primaryValidationError) {
                    const cmp = computeCompareRange(
                      startDate,
                      endDate,
                      comparePreset
                    );
                    setCompareStart(cmp.start);
                    setCompareEnd(cmp.end);
                  }
                }}
                label="历史天气对比"
              />
            </div>

            <GlassButton
              size="sm"
              variant="default"
              loading={primaryLoading || compareLoading}
              disabled={Boolean(primaryValidationError)}
              onClick={() => void handleForceRefresh()}
              title="强制从数据源重新拉取当前区间"
            >
              {!(primaryLoading || compareLoading) && (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>刷新数据</span>
            </GlassButton>
          </div>
        </div>

        {/* Range Presets & Date Inputs */}
        <div className="flex flex-col gap-3 rounded-2xl border border-white/12 bg-black/22 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {/* Quick Preset Pills */}
            <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-white/12 bg-white/[0.06] p-1">
              {(
                [
                  { id: "single", label: "单日查询", icon: Calendar },
                  { id: "7d", label: "近 7 天", icon: CalendarDays },
                  { id: "30d", label: "近 30 天", icon: CalendarRange },
                  { id: "custom", label: "自定义区间", icon: CalendarRange },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = preset === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectPreset(item.id)}
                    className={[
                      "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-all",
                      active
                        ? "bg-sky-400/28 text-white border border-sky-300/40 shadow-sm"
                        : "border border-transparent text-white/70 hover:bg-white/10 hover:text-white",
                    ].join(" ")}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Date Picker Controls */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {preset === "single" ? (
                <label className="flex items-center gap-2 text-white/70">
                  <span>查询日期</span>
                  <input
                    type="date"
                    value={startDate}
                    max={todayIso}
                    onChange={(e) => handlePrimaryStartChange(e.target.value)}
                    className="glass-input px-2.5 py-1.5 text-xs tabular-nums [color-scheme:dark]"
                  />
                </label>
              ) : (
                <>
                  <label className="flex items-center gap-1.5 text-white/70">
                    <span>开始</span>
                    <input
                      type="date"
                      value={startDate}
                      max={todayIso}
                      onChange={(e) => handlePrimaryStartChange(e.target.value)}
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
                      onChange={(e) => handlePrimaryEndChange(e.target.value)}
                      className="glass-input px-2.5 py-1.5 text-xs tabular-nums [color-scheme:dark]"
                    />
                  </label>
                </>
              )}
            </div>
          </div>

          {/* Compare Mode Range Selector */}
          {compareEnabled && (
            <div className="flex flex-col gap-2.5 border-t border-white/10 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-200">
                    <span className="h-2 w-2 rounded-full bg-violet-400" />
                    对比区间 B
                  </span>
                  <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-violet-300/20 bg-violet-500/10 p-0.5">
                    {(
                      [
                        { id: "prev_period", label: "上一周期" },
                        { id: "prev_month", label: "上月同期" },
                        { id: "last_year", label: "去年同期" },
                        { id: "custom", label: "自定义" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleSelectComparePreset(opt.id)}
                        className={[
                          "rounded-lg px-2 py-1 text-[11px] font-medium transition-colors",
                          comparePreset === opt.id
                            ? "bg-violet-400/35 text-white"
                            : "text-violet-100/70 hover:bg-white/10 hover:text-white",
                        ].join(" ")}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label className="flex items-center gap-1.5 text-white/70">
                    <span>开始</span>
                    <input
                      type="date"
                      value={compareStart}
                      max={todayIso}
                      onChange={(e) => {
                        setCompareStart(e.target.value);
                        setComparePreset("custom");
                      }}
                      className="glass-input px-2.5 py-1 text-xs tabular-nums [color-scheme:dark]"
                    />
                  </label>
                  <span className="text-white/45">至</span>
                  <label className="flex items-center gap-1.5 text-white/70">
                    <span>结束</span>
                    <input
                      type="date"
                      value={compareEnd}
                      max={todayIso}
                      onChange={(e) => {
                        setCompareEnd(e.target.value);
                        setComparePreset("custom");
                      }}
                      className="glass-input px-2.5 py-1 text-xs tabular-nums [color-scheme:dark]"
                    />
                  </label>
                </div>
              </div>

              {compareValidationError && (
                <div className="flex items-center gap-1.5 text-xs text-rose-300">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>{compareValidationError}</span>
                </div>
              )}
            </div>
          )}

          {/* Validation error or Open-Meteo 5-day archive availability helper note */}
          {primaryValidationError && (
            <div className="flex items-center gap-1.5 rounded-xl border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-100">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" />
              <span>{primaryValidationError}</span>
            </div>
          )}

          {includesRecentFiveDays && !primaryValidationError && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-300/30 bg-amber-400/12 px-3 py-2 text-xs leading-relaxed text-amber-100">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <div>
                <strong>Open-Meteo 归档延迟提示：</strong>
                历史再分析归档 API 通常存在约 {OPEN_METEO_ARCHIVE_DELAY_DAYS}{" "}
                天数据发布延迟（建议截止日期为{" "}
                <span className="font-semibold tabular-nums">
                  {safeArchiveEndIso}
                </span>{" "}
                及以前）。您选择的区间包含最近 5 天，对应日期的再分析模型值可能暂缺；下方「本机运行期间本地观测快照」不受此延迟限制。
              </div>
            </div>
          )}
        </div>

        {/* Section 3.8 Dual-Source View Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-white/12 bg-white/[0.06] p-1">
            {(
              [
                {
                  id: "all",
                  label: "双源分栏总览",
                  count: null,
                },
                {
                  id: "reanalysis",
                  label: "Open-Meteo 再分析模型",
                  count: historicalDays.length,
                },
                {
                  id: "local",
                  label: "本地观测快照记录",
                  count: localRecords.length,
                },
              ] as const
            ).map((tab) => {
              const active = provenanceTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setProvenanceTab(tab.id)}
                  className={[
                    "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-all",
                    active
                      ? "bg-white/20 text-white shadow-sm"
                      : "text-white/68 hover:bg-white/10 hover:text-white",
                  ].join(" ")}
                >
                  <span>{tab.label}</span>
                  {tab.count !== null && (
                    <span className="rounded-full bg-black/25 px-1.5 py-0.5 text-[10.5px] tabular-nums text-white/85">
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <span className="text-[11px] text-white/55">
            再分析模型估算与本机实测快照严格分离展示
          </span>
        </div>
      </GlassCard>

      {/* Primary loading / error states */}
      {primaryLoading && !primaryData ? (
        <LoadingState
          message={`正在加载 ${cityDisplayName} (${periodALabel}) 的历史天气与本地观测记录...`}
        />
      ) : primaryError && !primaryData ? (
        <ErrorState
          title="历史天气加载失败"
          message={primaryError}
          onRetry={() => void loadPrimary(true)}
        />
      ) : (
        <div className="space-y-5">
          {primaryError && primaryData && (
            <ErrorState
              compact
              title="刷新历史数据时发生错误（展示已缓存内容）"
              message={primaryError}
              onRetry={() => void loadPrimary(true)}
            />
          )}

          {/* =============================================================== */}
          {/* SECTION 1: Open-Meteo Historical Reanalysis Model Data          */}
          {/* =============================================================== */}
          {showReanalysis && (
            <section
              aria-label="Open-Meteo 历史气象再分析模型数据"
              className="space-y-4"
            >
              {/* Explicit Data Provenance Banner */}
              <div className="rounded-2xl border border-sky-300/30 bg-gradient-to-r from-sky-500/18 via-indigo-500/14 to-slate-900/40 p-3.5 backdrop-blur-md">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-white">
                    <Database className="h-4 w-4 text-sky-300 shrink-0" />
                    <span>Open-Meteo 历史气象再分析模型数据</span>
                  </div>
                  <GlassBadge tone="info" className="max-w-full whitespace-normal text-left">
                    {EXPLICIT_REANALYSIS_BADGE}
                  </GlassBadge>
                </div>
                {primaryData?.disclaimer && (
                  <p className="mt-1.5 text-[11.5px] leading-relaxed text-sky-100/75">
                    {primaryData.disclaimer}
                  </p>
                )}
              </div>

              {/* Compare Mode Card */}
              {compareEnabled && (
                <GlassCard
                  elevated
                  title="历史区间对比分析 (Compare Mode)"
                  subtitle={`区间 A (${periodALabel}) 对比 区间 B (${periodBLabel})`}
                  icon={<GitCompareArrows className="h-3.5 w-3.5 text-violet-300" />}
                  className="border-violet-300/28"
                >
                  {compareLoading && !compareData ? (
                    <LoadingState
                      compact
                      message={`正在拉取对比区间 B (${periodBLabel}) 的历史数据...`}
                    />
                  ) : compareError && !compareData ? (
                    <ErrorState
                      compact
                      title="对比区间数据加载失败"
                      message={compareError}
                      onRetry={() => void loadCompare(true)}
                    />
                  ) : compareData ? (
                    <HistoryCompareChart
                      periodALabel={periodALabel}
                      periodBLabel={periodBLabel}
                      periodADays={historicalDays}
                      periodBDays={compareData.historicalDays}
                      temperatureUnit={settings.temperatureUnit}
                      windSpeedUnit={settings.windSpeedUnit}
                      animationsEnabled={chartAnimations}
                    />
                  ) : (
                    <div className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-5 text-center text-xs text-white/60">
                      {compareValidationError
                        ? compareValidationError
                        : "正在等待对比区间数据加载..."}
                    </div>
                  )}
                </GlassCard>
              )}

              {historicalDays.length === 0 ? (
                <EmptyState
                  title="当前区间暂无 Open-Meteo 历史再分析数据"
                  description={
                    includesRecentFiveDays
                      ? `所选区间位于近 ${OPEN_METEO_ARCHIVE_DELAY_DAYS} 天内，Open-Meteo Archive 归档尚未就绪。建议将结束日期调整至 ${safeArchiveEndIso} 或更早。`
                      : "未检索到该日期范围内的再分析记录，请点击「刷新数据」重试或调整查询日期。"
                  }
                  action={
                    includesRecentFiveDays ? (
                      <GlassButton
                        size="sm"
                        variant="primary"
                        onClick={() => handleSelectPreset("7d")}
                      >
                        <CalendarDays className="h-3.5 w-3.5" />
                        <span>一键切换至推荐近 7 天 ({safeArchiveEndIso} 截止)</span>
                      </GlassButton>
                    ) : (
                      <GlassButton
                        size="sm"
                        variant="default"
                        onClick={() => void loadPrimary(true)}
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>重新拉取</span>
                      </GlassButton>
                    )
                  }
                />
              ) : (
                <>
                  {/* Summary KPI Cards */}
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <GlassCard className="p-3.5">
                      <div className="flex items-center gap-1.5 text-xs text-white/60">
                        <Thermometer className="h-3.5 w-3.5 text-orange-300" />
                        <span>平均高 / 低温</span>
                      </div>
                      <div className="mt-1.5 text-xl font-bold tabular-nums text-white">
                        {formatTemperature(
                          summary.avgHighC,
                          settings.temperatureUnit
                        )}{" "}
                        <span className="text-sm font-normal text-white/50">
                          /
                        </span>{" "}
                        <span className="text-sky-200">
                          {formatTemperature(
                            summary.avgLowC,
                            settings.temperatureUnit
                          )}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] tabular-nums text-white/55">
                        极值{" "}
                        {formatTemperature(
                          summary.maxHighC,
                          settings.temperatureUnit,
                          true
                        )}{" "}
                        ~{" "}
                        {formatTemperature(
                          summary.minLowC,
                          settings.temperatureUnit,
                          true
                        )}
                      </div>
                    </GlassCard>

                    <GlassCard className="p-3.5">
                      <div className="flex items-center gap-1.5 text-xs text-white/60">
                        <Thermometer className="h-3.5 w-3.5 text-slate-200" />
                        <span>区间日均气温</span>
                      </div>
                      <div className="mt-1.5 text-xl font-bold tabular-nums text-white">
                        {formatTemperature(
                          summary.avgMeanC,
                          settings.temperatureUnit,
                          true
                        )}
                      </div>
                      <div className="mt-1 text-[11px] tabular-nums text-white/55">
                        统计样本共 {summary.dayCount} 天
                      </div>
                    </GlassCard>

                    <GlassCard className="p-3.5">
                      <div className="flex items-center gap-1.5 text-xs text-white/60">
                        <Droplets className="h-3.5 w-3.5 text-sky-400" />
                        <span>区间累计降水</span>
                      </div>
                      <div className="mt-1.5 text-xl font-bold tabular-nums text-sky-200">
                        {summary.totalPrecipMm.toFixed(1)}{" "}
                        <span className="text-xs font-normal text-white/60">
                          mm
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] tabular-nums text-white/55">
                        降水日数 {summary.rainyDays} 天
                        {summary.totalSnowCm > 0.05
                          ? ` · 降雪 ${summary.totalSnowCm.toFixed(1)} cm`
                          : ""}
                      </div>
                    </GlassCard>

                    <GlassCard className="p-3.5">
                      <div className="flex items-center gap-1.5 text-xs text-white/60">
                        <Wind className="h-3.5 w-3.5 text-teal-300" />
                        <span>区间最大风速</span>
                      </div>
                      <div className="mt-1.5 text-xl font-bold tabular-nums text-teal-200">
                        {formatWindSpeed(
                          summary.maxWindKmh,
                          settings.windSpeedUnit
                        )}
                      </div>
                      <div className="mt-1 text-[11px] tabular-nums text-white/55">
                        日均最大{" "}
                        {formatWindSpeed(
                          summary.avgMaxWindKmh,
                          settings.windSpeedUnit
                        )}
                      </div>
                    </GlassCard>
                  </div>

                  {/* Charts */}
                  <GlassCard className="p-4">
                    <HistoryTempChart
                      days={historicalDays}
                      temperatureUnit={settings.temperatureUnit}
                      animationsEnabled={chartAnimations}
                    />
                  </GlassCard>

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <GlassCard className="p-4">
                      <HistoryPrecipChart
                        days={historicalDays}
                        animationsEnabled={chartAnimations}
                      />
                    </GlassCard>

                    <GlassCard className="p-4">
                      <HistoryWindChart
                        days={historicalDays}
                        windSpeedUnit={settings.windSpeedUnit}
                        animationsEnabled={chartAnimations}
                      />
                    </GlassCard>
                  </div>

                  {/* Clean Day-by-Day Summary List */}
                  <GlassCard
                    title="逐日再分析明细"
                    subtitle={`共 ${historicalDays.length} 天 · Open-Meteo 再分析模型每日汇总`}
                    icon={<CalendarDays className="h-3.5 w-3.5 text-sky-300" />}
                    className="p-4"
                  >
                    <div className="max-h-[340px] space-y-1.5 overflow-y-auto pr-1 weather-scroll">
                      {historicalDays.map((day) => {
                        const wmo = getWmoInfo(day.weatherCode, true);
                        const precip = day.precipitationSum ?? 0;
                        const snow = day.snowfallSum ?? 0;
                        return (
                          <div
                            key={day.date}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.045] px-3.5 py-2.5 text-xs transition-colors hover:bg-white/[0.09]"
                          >
                            <div className="flex min-w-[158px] items-center gap-2.5">
                              <WeatherIcon
                                weatherCode={day.weatherCode ?? 0}
                                isDay={true}
                                size={22}
                                animated={false}
                              />
                              <div>
                                <div className="flex items-center gap-1.5 font-medium text-white/95 tabular-nums">
                                  <span>{day.date}</span>
                                  <span className="text-[11px] font-normal text-white/55">
                                    {formatDateWeekday(day.date)}
                                  </span>
                                </div>
                                <div className="text-[11px] text-white/60">
                                  {wmo.labelZh}
                                </div>
                              </div>
                            </div>

                            {/* Temperatures */}
                            <div className="flex items-center gap-3 tabular-nums">
                              <div className="text-right">
                                <span className="text-sky-300">
                                  {formatTemperature(
                                    day.tempMin,
                                    settings.temperatureUnit
                                  )}
                                </span>
                                <span className="mx-1 text-white/35">/</span>
                                <span className="text-white/75">
                                  {formatTemperature(
                                    day.tempMean,
                                    settings.temperatureUnit
                                  )}
                                </span>
                                <span className="mx-1 text-white/35">/</span>
                                <span className="font-semibold text-orange-300">
                                  {formatTemperature(
                                    day.tempMax,
                                    settings.temperatureUnit
                                  )}
                                </span>
                              </div>
                            </div>

                            {/* Precip + Wind + Sun */}
                            <div className="flex flex-wrap items-center gap-3 text-[11px] text-white/72 tabular-nums">
                              <span className="inline-flex items-center gap-1">
                                <CloudRain className="h-3.5 w-3.5 text-sky-400" />
                                {precip.toFixed(1)} mm
                              </span>
                              {snow > 0.05 && (
                                <span className="inline-flex items-center gap-1 text-cyan-200">
                                  <Snowflake className="h-3.5 w-3.5" />
                                  {snow.toFixed(1)} cm
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1">
                                <Wind className="h-3.5 w-3.5 text-teal-300" />
                                {formatWindSpeed(
                                  day.windSpeedMax,
                                  settings.windSpeedUnit
                                )}
                              </span>
                              {(day.sunrise || day.sunset) && (
                                <span className="hidden items-center gap-2 text-white/55 md:inline-flex">
                                  <span className="inline-flex items-center gap-0.5">
                                    <Sunrise className="h-3 w-3 text-amber-300/80" />
                                    {formatTimeShort(day.sunrise)}
                                  </span>
                                  <span className="inline-flex items-center gap-0.5">
                                    <Sunset className="h-3 w-3 text-orange-300/80" />
                                    {formatTimeShort(day.sunset)}
                                  </span>
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </GlassCard>
                </>
              )}
            </section>
          )}

          {/* =============================================================== */}
          {/* SECTION 2: Local Runtime Weather Snapshots (SQLite)             */}
          {/* =============================================================== */}
          {showLocalRecords && (
            <section
              aria-label="软件运行期间本地观测缓存记录"
              className="space-y-3"
            >
              {/* Distinct Explicit Local Records Provenance Banner */}
              <div className="rounded-2xl border border-emerald-300/30 bg-gradient-to-r from-emerald-500/18 via-teal-500/12 to-slate-900/40 p-3.5 backdrop-blur-md">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-white">
                    <HardDrive className="h-4 w-4 text-emerald-300 shrink-0" />
                    <span>软件运行期间本地观测缓存记录</span>
                    <GlassBadge tone="success" className="tabular-nums">
                      {localRecords.length} 条快照
                    </GlassBadge>
                  </div>
                  <GlassBadge
                    tone="success"
                    className="max-w-full whitespace-normal text-left"
                  >
                    {EXPLICIT_LOCAL_RECORDS_BADGE}
                  </GlassBadge>
                </div>
                <p className="mt-1.5 text-[11.5px] leading-relaxed text-emerald-100/75">
                  每次软件在前台或后台自动刷新实时天气时，都会将当时观测快照写入本地 SQLite 数据库（weather_records），与上方的 Open-Meteo 历史再分析模型数据完全独立存储与展示。
                </p>
              </div>

              {localRecords.length === 0 ? (
                <GlassCard className="p-6 text-center">
                  <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl border border-emerald-300/25 bg-emerald-400/12 text-emerald-200">
                    <HardDrive className="h-5 w-5" />
                  </div>
                  <h3 className="mt-3 text-sm font-semibold text-white/92">
                    该时间区间内暂无本地观测快照
                  </h3>
                  <p className="mx-auto mt-1 max-w-lg text-xs leading-relaxed text-white/62">
                    查询区间{" "}
                    <span className="font-medium text-white/80 tabular-nums">
                      {periodALabel}
                    </span>{" "}
                    在本地 SQLite{" "}
                    <code className="rounded bg-white/10 px-1 py-0.5 font-mono text-[11px] text-emerald-200">
                      weather_records
                    </code>{" "}
                    表中尚无记录。本地快照仅在软件运行并刷新实时天气时实时沉淀；如果您想查看今天刚刚记录的快照，可将自定义查询的结束日期调整至今日（{todayIso}）。
                  </p>
                </GlassCard>
              ) : (
                <GlassCard className="p-4">
                  <div className="max-h-[340px] space-y-2 overflow-y-auto pr-1 weather-scroll">
                    {localRecords.map((rec) => {
                      const wmo =
                        rec.weatherCode !== null && rec.weatherCode !== undefined
                          ? getWmoInfo(rec.weatherCode, true)
                          : null;
                      return (
                        <div
                          key={rec.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300/15 bg-emerald-950/20 px-3.5 py-2.5 text-xs transition-colors hover:bg-emerald-950/32"
                        >
                          {/* Timestamp & Weather */}
                          <div className="flex min-w-[200px] items-center gap-2.5">
                            {rec.weatherCode !== null &&
                            rec.weatherCode !== undefined ? (
                              <WeatherIcon
                                weatherCode={rec.weatherCode}
                                isDay={true}
                                size={22}
                                animated={false}
                              />
                            ) : (
                              <Clock className="h-4 w-4 text-emerald-300/75 shrink-0" />
                            )}
                            <div>
                              <div className="font-medium text-white/95 tabular-nums">
                                {formatRecordedTimestamp(
                                  rec.recordedAt,
                                  activeCity.timezone
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 text-[11px] text-white/60">
                                {wmo && <span>{wmo.labelZh}</span>}
                                <span className="rounded bg-emerald-400/15 px-1.5 py-0.5 text-[10px] text-emerald-200/90">
                                  {rec.dataSource || "local_runtime_cache"}
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Measurements */}
                          <div className="flex flex-wrap items-center gap-3.5 tabular-nums text-[11.5px]">
                            <div className="flex items-center gap-1 text-white">
                              <Thermometer className="h-3.5 w-3.5 text-amber-300" />
                              <span className="text-sm font-semibold">
                                {formatTemperature(
                                  rec.temperature,
                                  settings.temperatureUnit,
                                  true
                                )}
                              </span>
                              {rec.apparentTemperature !== null &&
                                rec.apparentTemperature !== undefined && (
                                  <span className="text-[11px] text-white/55">
                                    (体感{" "}
                                    {formatTemperature(
                                      rec.apparentTemperature,
                                      settings.temperatureUnit
                                    )}
                                    )
                                  </span>
                                )}
                            </div>

                            <span className="inline-flex items-center gap-1 text-sky-200/90">
                              <Droplets className="h-3.5 w-3.5 text-sky-400" />
                              湿度{" "}
                              {rec.humidity !== null && rec.humidity !== undefined
                                ? `${Math.round(rec.humidity)}%`
                                : "--"}
                            </span>

                            <span className="inline-flex items-center gap-1 text-teal-200/90">
                              <Wind className="h-3.5 w-3.5 text-teal-300" />
                              {formatWindSpeed(
                                rec.windSpeed,
                                settings.windSpeedUnit
                              )}
                            </span>

                            <span className="inline-flex items-center gap-1 text-white/75">
                              <Gauge className="h-3.5 w-3.5 text-indigo-300" />
                              {formatPressure(rec.pressure)}
                            </span>

                            {rec.precipitation !== null &&
                              rec.precipitation !== undefined &&
                              rec.precipitation > 0 && (
                                <span className="inline-flex items-center gap-1 text-sky-300">
                                  <CloudRain className="h-3.5 w-3.5" />
                                  {rec.precipitation.toFixed(1)} mm
                                </span>
                              )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </GlassCard>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
};

export default HistoryPage;
