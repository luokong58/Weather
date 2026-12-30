import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  AlertTriangle,
  Calendar as CalendarIcon,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudSun,
  Droplets,
  FileText,
  Globe,
  Link2,
  Lock,
  MapPin,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Sun,
  Sunrise,
  Sunset,
  Thermometer,
  Trash2,
  Upload,
  Wind,
  X,
} from "lucide-react";
import { WeatherIcon } from "@/animations/WeatherIcon";
import {
  EmptyState,
  ErrorState,
  GlassBadge,
  GlassButton,
  GlassCard,
  GlassToggle,
  LoadingState,
} from "@/components/GlassPrimitives";
import { useV2Store } from "@/stores/useV2Store";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type {
  CalendarEventItem,
  CalendarSource,
  IcsImportResult,
  NewCalendarEventInput,
  NewCalendarSourceInput,
} from "@/types/v2";
import type { DailyForecastPoint, HourlyForecastPoint } from "@/types/weather";
import {
  formatCityHour,
  formatTemperature,
  formatWindSpeed,
  getUvCategory,
} from "@/utils/units";
import { getWmoInfo } from "@/utils/wmo";

type CalendarViewMode = "month" | "week" | "day";
type ConnectorProvider = "ics" | "outlook" | "google";

const WEEKDAY_HEADERS_ZH = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
const MAX_ICS_UPLOAD_BYTES = 10 * 1024 * 1024;

interface RiskVisualMeta {
  key: "low" | "medium" | "high" | "unknown";
  label: string;
  tone: "success" | "warning" | "danger" | "default";
  dotClass: string;
  pillClass: string;
  cardClass: string;
}

function formatLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getTodayIso(): string {
  return formatLocalIsoDate(new Date());
}

function parseIsoDateParts(iso: string): [number, number, number] | null {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    return null;
  }
  return [y, m, d];
}

function formatUtcIsoDate(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function shiftIsoDate(iso: string, deltaDays: number): string {
  const parts = parseIsoDateParts(iso);
  if (!parts) return iso;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  return formatUtcIsoDate(dt);
}

function shiftIsoMonth(iso: string, deltaMonths: number): string {
  const parts = parseIsoDateParts(iso);
  if (!parts) return iso;
  const [y, mo, d] = parts;
  const firstOfTarget = new Date(Date.UTC(y, mo - 1 + deltaMonths, 1));
  const lastDay = new Date(
    Date.UTC(firstOfTarget.getUTCFullYear(), firstOfTarget.getUTCMonth() + 1, 0)
  ).getUTCDate();
  const clampedDay = Math.min(d, lastDay);
  return formatUtcIsoDate(
    new Date(
      Date.UTC(
        firstOfTarget.getUTCFullYear(),
        firstOfTarget.getUTCMonth(),
        clampedDay
      )
    )
  );
}

/** Returns 0 for Monday .. 6 for Sunday. */
function getMondayBasedWeekday(iso: string): number {
  const parts = parseIsoDateParts(iso);
  if (!parts) return 0;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return (dt.getUTCDay() + 6) % 7;
}

function getWeekdayLabelZh(iso: string): string {
  return WEEKDAY_HEADERS_ZH[getMondayBasedWeekday(iso)] ?? "";
}

function getWeekDates(anchorIso: string): string[] {
  const offset = getMondayBasedWeekday(anchorIso);
  const monday = shiftIsoDate(anchorIso, -offset);
  return Array.from({ length: 7 }, (_, i) => shiftIsoDate(monday, i));
}

interface MonthCellItem {
  date: string;
  dayNumber: number;
  inCurrentMonth: boolean;
}

function getMonthGridCells(anchorIso: string): MonthCellItem[] {
  const parts = parseIsoDateParts(anchorIso);
  if (!parts) return [];
  const [year, month] = parts;
  const firstIso = `${year}-${String(month).padStart(2, "0")}-01`;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const startOffset = getMondayBasedWeekday(firstIso);
  const totalSlots = startOffset + daysInMonth <= 35 ? 35 : 42;
  const gridStartIso = shiftIsoDate(firstIso, -startOffset);

  const cells: MonthCellItem[] = [];
  for (let i = 0; i < totalSlots; i += 1) {
    const date = shiftIsoDate(gridStartIso, i);
    const cellParts = parseIsoDateParts(date);
    cells.push({
      date,
      dayNumber: cellParts ? cellParts[2] : 1,
      inCurrentMonth: cellParts ? cellParts[0] === year && cellParts[1] === month : false,
    });
  }
  return cells;
}

function formatCalendarTitle(
  viewMode: CalendarViewMode,
  selectedDate: string,
  weekDates: string[]
): string {
  const parts = parseIsoDateParts(selectedDate);
  if (!parts) return selectedDate;
  const [y, m, d] = parts;

  if (viewMode === "month") {
    return `${y}年${m}月`;
  }
  if (viewMode === "week" && weekDates.length === 7) {
    const startParts = parseIsoDateParts(weekDates[0]);
    const endParts = parseIsoDateParts(weekDates[6]);
    if (startParts && endParts) {
      if (startParts[0] === endParts[0] && startParts[1] === endParts[1]) {
        return `${startParts[0]}年${startParts[1]}月${startParts[2]}日 – ${endParts[2]}日`;
      }
      if (startParts[0] === endParts[0]) {
        return `${startParts[0]}年${startParts[1]}月${startParts[2]}日 – ${endParts[1]}月${endParts[2]}日`;
      }
      return `${startParts[0]}年${startParts[1]}月${startParts[2]}日 – ${endParts[0]}年${endParts[1]}月${endParts[2]}日`;
    }
  }
  return `${y}年${m}月${d}日 · ${getWeekdayLabelZh(selectedDate)}`;
}

function formatShortMonthDay(iso: string): string {
  const parts = parseIsoDateParts(iso);
  if (!parts) return iso;
  return `${parts[1]}/${parts[2]}`;
}

function formatSyncedTimestamp(iso?: string | null, timezone?: string): string {
  if (!iso) return "尚未同步";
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

function extractEventLocalDateTime(
  rawIso: string,
  timezone?: string
): { date: string; time: string } {
  const trimmed = rawIso.trim();
  const hasExplicitOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed);

  if (hasExplicitOffset) {
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      try {
        const tz = timezone && timezone !== "auto" ? timezone : undefined;
        const fmt = new Intl.DateTimeFormat("en-CA", {
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
          timeZone: tz,
        });
        const parts = fmt.formatToParts(parsed);
        const map = new Map(parts.map((p) => [p.type, p.value]));
        const y = map.get("year");
        const mo = map.get("month");
        const d = map.get("day");
        const rawHour = map.get("hour") ?? "00";
        const h = rawHour === "24" ? "00" : rawHour;
        const mi = map.get("minute") ?? "00";
        if (y && mo && d) {
          return { date: `${y}-${mo}-${d}`, time: `${h}:${mi}` };
        }
      } catch {
        // Fall back to local date formatting below
      }
      return {
        date: formatLocalIsoDate(parsed),
        time: `${String(parsed.getHours()).padStart(2, "0")}:${String(
          parsed.getMinutes()
        ).padStart(2, "0")}`,
      };
    }
  }

  const m = trimmed.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/);
  if (m) {
    return { date: m[1], time: m[2] ?? "00:00" };
  }
  return { date: trimmed.slice(0, 10), time: "00:00" };
}

function getEventDatesInRange(
  event: CalendarEventItem,
  rangeStart: string,
  rangeEnd: string,
  timezone?: string
): string[] {
  let startDate: string;
  let endDate: string;

  if (event.allDay) {
    startDate = event.startAt.trim().slice(0, 10);
    const rawEnd = event.endAt.trim();
    const endPrefix = rawEnd.slice(0, 10);
    const endsAtMidnight = /T00:00(?::00)?(?:Z|[+-]\d{2}:?\d{2})?$/i.test(rawEnd);
    if (endsAtMidnight && endPrefix > startDate) {
      endDate = shiftIsoDate(endPrefix, -1);
    } else {
      endDate = endPrefix >= startDate ? endPrefix : startDate;
    }
  } else {
    const startParts = extractEventLocalDateTime(event.startAt, timezone);
    const endParts = extractEventLocalDateTime(event.endAt, timezone);
    startDate = startParts.date;
    if (endParts.date > startParts.date && endParts.time === "00:00") {
      endDate = shiftIsoDate(endParts.date, -1);
    } else {
      endDate = endParts.date >= startParts.date ? endParts.date : startParts.date;
    }
  }

  if (!parseIsoDateParts(startDate)) return [];
  const effectiveStart = startDate < rangeStart ? rangeStart : startDate;
  const effectiveEnd = endDate > rangeEnd ? rangeEnd : endDate;
  if (effectiveStart > effectiveEnd) return [];

  const dates: string[] = [];
  let cursor = effectiveStart;
  let guard = 0;
  while (cursor <= effectiveEnd && guard < 62) {
    dates.push(cursor);
    cursor = shiftIsoDate(cursor, 1);
    guard += 1;
  }
  return dates;
}

function formatEventTimeRange(event: CalendarEventItem, timezone?: string): string {
  if (event.allDay) return "全天";
  const start = extractEventLocalDateTime(event.startAt, timezone);
  const end = extractEventLocalDateTime(event.endAt, timezone);
  if (start.date === end.date) {
    return start.time === end.time ? start.time : `${start.time} – ${end.time}`;
  }
  return `${start.time} – ${formatShortMonthDay(end.date)} ${end.time}`;
}

function getEventSortKey(event: CalendarEventItem, timezone?: string): string {
  if (event.allDay) return `0-${event.startAt}`;
  const start = extractEventLocalDateTime(event.startAt, timezone);
  return `1-${start.date}T${start.time}`;
}

function getRiskVisualMeta(riskLevel?: string | null): RiskVisualMeta {
  const norm = (riskLevel ?? "").trim().toLowerCase();
  if (norm === "low") {
    return {
      key: "low",
      label: "低风险 · 适宜出行",
      tone: "success",
      dotClass: "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]",
      pillClass:
        "border-emerald-300/30 bg-emerald-500/18 text-emerald-50 hover:bg-emerald-500/28",
      cardClass: "border-emerald-300/28 bg-emerald-500/[0.09]",
    };
  }
  if (norm === "medium") {
    return {
      key: "medium",
      label: "中等风险 · 注意防护",
      tone: "warning",
      dotClass: "bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.9)]",
      pillClass:
        "border-amber-300/35 bg-amber-500/20 text-amber-50 hover:bg-amber-500/30",
      cardClass: "border-amber-300/32 bg-amber-500/[0.11]",
    };
  }
  if (norm === "high") {
    return {
      key: "high",
      label: "高风险 · 建议调整",
      tone: "danger",
      dotClass: "bg-rose-400 shadow-[0_0_6px_rgba(251,113,133,0.95)]",
      pillClass:
        "border-rose-300/40 bg-rose-500/24 text-rose-50 hover:bg-rose-500/34",
      cardClass: "border-rose-300/38 bg-rose-500/[0.13]",
    };
  }
  return {
    key: "unknown",
    label: "超出预报窗口",
    tone: "default",
    dotClass: "bg-white/45",
    pillClass:
      "border-white/18 bg-white/[0.10] text-white/90 hover:bg-white/[0.18]",
    cardClass: "border-white/14 bg-white/[0.06]",
  };
}

function getCompactRiskLabel(riskLevel?: string | null): string {
  const norm = (riskLevel ?? "").trim().toLowerCase();
  if (norm === "low") return "低风险";
  if (norm === "medium") return "中风险";
  if (norm === "high") return "高风险";
  return "待评估";
}

function getProviderMeta(provider: string): {
  label: string;
  shortLabel: string;
  badgeClass: string;
} {
  switch (provider.toLowerCase()) {
    case "local":
      return {
        label: "本地日历",
        shortLabel: "本地",
        badgeClass: "border-sky-300/30 bg-sky-400/18 text-sky-100",
      };
    case "outlook":
      return {
        label: "Microsoft Outlook",
        shortLabel: "Outlook",
        badgeClass: "border-blue-300/35 bg-blue-500/22 text-blue-100",
      };
    case "google":
      return {
        label: "Google Calendar",
        shortLabel: "Google",
        badgeClass: "border-indigo-300/35 bg-indigo-500/22 text-indigo-100",
      };
    case "ics":
    default:
      return {
        label: "ICS 订阅",
        shortLabel: "ICS",
        badgeClass: "border-teal-300/30 bg-teal-500/20 text-teal-100",
      };
  }
}

function getAuthStatusMeta(status: string): {
  label: string;
  tone: "success" | "warning" | "danger" | "default";
} {
  switch (status.toLowerCase()) {
    case "connected":
      return { label: "已连接", tone: "success" };
    case "revoked":
      return { label: "已撤销", tone: "danger" };
    case "unconfigured":
      return { label: "未配置", tone: "warning" };
    case "error":
      return { label: "同步异常", tone: "danger" };
    default:
      return { label: status || "未知状态", tone: "default" };
  }
}

function maskSubscriptionUrl(url?: string | null): string {
  if (!url) return "未配置订阅地址";
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split("/").filter(Boolean);
    const maskedSegments = segments.map((seg) =>
      seg.length > 18 ? `${seg.slice(0, 6)}…${seg.slice(-4)}` : seg
    );
    const path = maskedSegments.length > 0 ? `/${maskedSegments.join("/")}` : "";
    return `${parsed.origin}${path}${parsed.search ? "?…" : ""}`;
  } catch {
    return url.length > 48 ? `${url.slice(0, 28)}…${url.slice(-10)}` : url;
  }
}

const CONNECTOR_OPTIONS: Array<{
  id: ConnectorProvider;
  title: string;
  shortTitle: string;
  placeholderName: string;
  placeholderUrl: string;
  guide: string;
}> = [
  {
    id: "ics",
    title: "ICS 订阅链接",
    shortTitle: "ICS 订阅",
    placeholderName: "团队公共 ICS 日历",
    placeholderUrl: "https://example.com/calendar/public.ics",
    guide:
      "支持任何标准 RFC 5545 (.ics) 只读订阅地址（以 https:// 或 http:// 开头；若为 webcal:// 请替换为 https://）。",
  },
  {
    id: "outlook",
    title: "Microsoft Outlook（只读 ICS/日历订阅）",
    shortTitle: "Outlook",
    placeholderName: "Outlook 工作日程",
    placeholderUrl: "https://outlook.live.com/owa/calendar/.../calendar.ics",
    guide:
      "请在 Outlook 网页版「设置 → 日历 → 共享日历 → 发布日历」中复制只读 ICS 链接。Weather 仅作单向只读拉取，绝不请求写入权限。",
  },
  {
    id: "google",
    title: "Google Calendar（只读私有 ICS 地址）",
    shortTitle: "Google Calendar",
    placeholderName: "Google 个人日历",
    placeholderUrl: "https://calendar.google.com/calendar/ical/.../basic.ics",
    guide:
      "请在 Google Calendar「设置 → 集成日历」中复制「iCal 格式的私密地址 (.ics)」。Weather 仅作单向只读拉取，绝不请求账号写入权限。",
  },
];

export const CalendarPage: React.FC = () => {
  const isTauri = useWeatherStore((s) => s.isTauri);
  const cities = useWeatherStore((s) => s.cities);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const weatherByCity = useWeatherStore((s) => s.weatherByCity);
  const settings = useWeatherStore((s) => s.settings);
  const showToast = useWeatherStore((s) => s.showToast);

  const calendarSources = useV2Store((s) => s.calendarSources);
  const calendarEvents = useV2Store((s) => s.calendarEvents);
  const calendarLoading = useV2Store((s) => s.calendarLoading);
  const calendarError = useV2Store((s) => s.calendarError);
  const loadCalendarSources = useV2Store((s) => s.loadCalendarSources);
  const addCalendarSource = useV2Store((s) => s.addCalendarSource);
  const syncCalendarSource = useV2Store((s) => s.syncCalendarSource);
  const revokeCalendarSource = useV2Store((s) => s.revokeCalendarSource);
  const deleteCalendarSource = useV2Store((s) => s.deleteCalendarSource);
  const importIcsContent = useV2Store((s) => s.importIcsContent);
  const loadCalendarEvents = useV2Store((s) => s.loadCalendarEvents);
  const addCalendarEvent = useV2Store((s) => s.addCalendarEvent);
  const deleteCalendarEvent = useV2Store((s) => s.deleteCalendarEvent);

  const todayIso = useMemo(() => getTodayIso(), []);
  const [viewMode, setViewMode] = useState<CalendarViewMode>("month");
  const [selectedDate, setSelectedDate] = useState<string>(todayIso);

  // Modal / Drawer visibility
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [icsDrawerOpen, setIcsDrawerOpen] = useState(false);
  const [connectorsDrawerOpen, setConnectorsDrawerOpen] = useState(false);

  // Create Local Event form state
  const [eventTitle, setEventTitle] = useState("");
  const [eventDate, setEventDate] = useState(todayIso);
  const [eventStartTime, setEventStartTime] = useState("09:00");
  const [eventEndTime, setEventEndTime] = useState("10:00");
  const [eventAllDay, setEventAllDay] = useState(false);
  const [eventLocation, setEventLocation] = useState("");
  const [eventDescription, setEventDescription] = useState("");
  const [eventCityId, setEventCityId] = useState<number | null>(activeCityId);
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [createFormError, setCreateFormError] = useState<string | null>(null);

  // ICS Import state
  const [icsSourceName, setIcsSourceName] = useState("ICS 导入日程");
  const [icsText, setIcsText] = useState("");
  const [icsFileName, setIcsFileName] = useState<string | null>(null);
  const [icsImporting, setIcsImporting] = useState(false);
  const [icsResult, setIcsResult] = useState<IcsImportResult | null>(null);
  const [icsLocalError, setIcsLocalError] = useState<string | null>(null);
  const icsFileInputRef = useRef<HTMLInputElement | null>(null);

  // External Connectors state
  const [connectorProvider, setConnectorProvider] =
    useState<ConnectorProvider>("ics");
  const [connectorName, setConnectorName] = useState("");
  const [connectorUrl, setConnectorUrl] = useState("");
  const [connectorAdding, setConnectorAdding] = useState(false);
  const [connectorFormError, setConnectorFormError] = useState<string | null>(
    null
  );
  const [busySourceId, setBusySourceId] = useState<number | null>(null);
  const [deletingEventId, setDeletingEventId] = useState<number | null>(null);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);

  const activeCity = useMemo(
    () => cities.find((c) => c.id === activeCityId) ?? null,
    [cities, activeCityId]
  );

  const bundle = activeCityId !== null ? weatherByCity[activeCityId] : undefined;
  const activeTimezone =
    bundle?.timezone && bundle.timezone !== "auto"
      ? bundle.timezone
      : activeCity?.timezone && activeCity.timezone !== "auto"
      ? activeCity.timezone
      : undefined;

  const shouldAnimate =
    settings.animationsEnabled &&
    !settings.reduceMotion &&
    !settings.lowPowerMode;

  const tempUnit = settings.temperatureUnit;
  const windUnit = settings.windSpeedUnit;

  // Compute grid/range bounds from viewMode + selectedDate
  const monthCells = useMemo(
    () => getMonthGridCells(selectedDate),
    [selectedDate]
  );
  const weekDates = useMemo(() => getWeekDates(selectedDate), [selectedDate]);

  const { rangeStart, rangeEnd } = useMemo(() => {
    if (viewMode === "month" && monthCells.length > 0) {
      return {
        rangeStart: monthCells[0].date,
        rangeEnd: monthCells[monthCells.length - 1].date,
      };
    }
    if (viewMode === "week" && weekDates.length === 7) {
      return { rangeStart: weekDates[0], rangeEnd: weekDates[6] };
    }
    return { rangeStart: selectedDate, rangeEnd: selectedDate };
  }, [viewMode, monthCells, weekDates, selectedDate]);

  const viewTitle = useMemo(
    () => formatCalendarTitle(viewMode, selectedDate, weekDates),
    [viewMode, selectedDate, weekDates]
  );

  // Keep modal default city synced when activeCityId changes
  useEffect(() => {
    setEventCityId(activeCityId);
  }, [activeCityId]);

  // Initial calendar sources fetch
  useEffect(() => {
    void loadCalendarSources();
  }, [loadCalendarSources]);

  // Load events whenever visible date range or active city changes
  useEffect(() => {
    let active = true;
    void loadCalendarEvents(rangeStart, rangeEnd, activeCityId).finally(() => {
      if (active) {
        setHasLoadedOnce(true);
      }
    });
    return () => {
      active = false;
    };
  }, [loadCalendarEvents, rangeStart, rangeEnd, activeCityId]);

  // Close active modal/drawer on Escape key
  useEffect(() => {
    if (!createModalOpen && !icsDrawerOpen && !connectorsDrawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setCreateModalOpen(false);
        setIcsDrawerOpen(false);
        setConnectorsDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [createModalOpen, icsDrawerOpen, connectorsDrawerOpen]);

  // Map daily forecasts by YYYY-MM-DD
  const dailyByDate = useMemo(() => {
    const map = new Map<string, DailyForecastPoint>();
    for (const day of bundle?.daily ?? []) {
      map.set(day.date.slice(0, 10), day);
    }
    return map;
  }, [bundle]);

  // Map hourly forecasts for selectedDate (for Day View hourly strip)
  const selectedDayHourly = useMemo<HourlyForecastPoint[]>(() => {
    if (!bundle?.hourly) return [];
    return bundle.hourly.filter((pt) => pt.time.startsWith(selectedDate));
  }, [bundle, selectedDate]);

  // Group events by date across visible range
  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEventItem[]>();
    for (const ev of calendarEvents) {
      const covered = getEventDatesInRange(
        ev,
        rangeStart,
        rangeEnd,
        activeTimezone
      );
      for (const dateIso of covered) {
        const list = map.get(dateIso);
        if (list) {
          list.push(ev);
        } else {
          map.set(dateIso, [ev]);
        }
      }
    }
    for (const [key, list] of map.entries()) {
      list.sort((a, b) => {
        const ka = getEventSortKey(a, activeTimezone);
        const kb = getEventSortKey(b, activeTimezone);
        if (ka !== kb) return ka.localeCompare(kb);
        return a.id - b.id;
      });
      map.set(key, list);
    }
    return map;
  }, [calendarEvents, rangeStart, rangeEnd, activeTimezone]);

  const selectedDayEvents = useMemo(
    () => eventsByDate.get(selectedDate) ?? [],
    [eventsByDate, selectedDate]
  );

  const selectedDayForecast = dailyByDate.get(selectedDate) ?? null;

  const connectedSourceCount = useMemo(
    () =>
      calendarSources.filter(
        (src) => src.authStatus.toLowerCase() === "connected"
      ).length,
    [calendarSources]
  );

  const selectedDayRiskCounts = useMemo(() => {
    let high = 0;
    let medium = 0;
    let low = 0;
    for (const ev of selectedDayEvents) {
      const lvl = (ev.weatherLink?.riskLevel ?? "").toLowerCase();
      if (lvl === "high") high += 1;
      else if (lvl === "medium") medium += 1;
      else if (lvl === "low") low += 1;
    }
    return { high, medium, low };
  }, [selectedDayEvents]);

  // Navigation handlers
  const handleNavigate = useCallback(
    (direction: -1 | 0 | 1) => {
      if (direction === 0) {
        setSelectedDate(todayIso);
        return;
      }
      setSelectedDate((prev) => {
        if (viewMode === "month") return shiftIsoMonth(prev, direction);
        if (viewMode === "week") return shiftIsoDate(prev, direction * 7);
        return shiftIsoDate(prev, direction);
      });
    },
    [todayIso, viewMode]
  );

  const handleRefreshAll = useCallback(async () => {
    await Promise.all([
      loadCalendarSources(),
      loadCalendarEvents(rangeStart, rangeEnd, activeCityId),
    ]);
  }, [loadCalendarSources, loadCalendarEvents, rangeStart, rangeEnd, activeCityId]);

  // Open Create Modal pre-filled with a specific date
  const openCreateModalForDate = useCallback(
    (targetDate?: string) => {
      setEventTitle("");
      setEventDate(targetDate ?? selectedDate);
      setEventStartTime("09:00");
      setEventEndTime("10:00");
      setEventAllDay(false);
      setEventLocation("");
      setEventDescription("");
      setEventCityId(activeCityId);
      setCreateFormError(null);
      setCreateModalOpen(true);
    },
    [selectedDate, activeCityId]
  );

  const handleCreateEventSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = eventTitle.trim();
    if (!trimmedTitle) {
      setCreateFormError("请输入日程标题");
      return;
    }
    if (!eventDate) {
      setCreateFormError("请选择日程日期");
      return;
    }
    if (!eventAllDay && eventEndTime < eventStartTime) {
      setCreateFormError("结束时间不能早于开始时间");
      return;
    }

    setCreateFormError(null);
    setCreateSubmitting(true);

    const resolvedTz =
      activeTimezone ||
      Intl.DateTimeFormat().resolvedOptions().timeZone ||
      "Asia/Shanghai";

    const input: NewCalendarEventInput = {
      title: trimmedTitle,
      description: eventDescription.trim() || null,
      location: eventLocation.trim() || null,
      startAt: eventAllDay
        ? `${eventDate}T00:00:00`
        : `${eventDate}T${eventStartTime}:00`,
      endAt: eventAllDay
        ? `${eventDate}T23:59:59`
        : `${eventDate}T${eventEndTime}:00`,
      timezone: resolvedTz,
      allDay: eventAllDay,
      cityId: eventCityId,
    };

    try {
      await addCalendarEvent(input, rangeStart, rangeEnd);
      setSelectedDate(eventDate);
      setCreateModalOpen(false);
      showToast(
        isTauri
          ? `已创建日程「${trimmedTitle}」并完成天气风险评估`
          : "浏览器预览模式无法写入本地数据库，请在桌面端创建日程",
        isTauri ? "success" : "info"
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === "string"
          ? err
          : "创建日程失败，请重试";
      setCreateFormError(msg);
    } finally {
      setCreateSubmitting(false);
    }
  };

  const handleDeleteEvent = async (ev: CalendarEventItem) => {
    setDeletingEventId(ev.id);
    try {
      await deleteCalendarEvent(ev.id, rangeStart, rangeEnd, activeCityId);
      showToast(
        isTauri
          ? `已删除日程「${ev.title}」`
          : "浏览器预览模式无法修改本地数据库",
        isTauri ? "info" : "warning"
      );
    } catch {
      showToast("删除日程失败，请稍后重试", "error");
    } finally {
      setDeletingEventId(null);
    }
  };

  // ICS File Upload via FileReader
  const handleIcsFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIcsLocalError(null);
    setIcsResult(null);

    if (file.size > MAX_ICS_UPLOAD_BYTES) {
      setIcsLocalError("所选 ICS 文件超过 10 MB 上限，请选择更小的日历文件。");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === "string" ? reader.result : "";
      if (!content.trim()) {
        setIcsLocalError("读取到的 ICS 文件内容为空，请确认文件是否完整。");
        return;
      }
      setIcsText(content);
      setIcsFileName(file.name);
      const baseName = file.name.replace(/\.ics$/i, "").trim();
      if (baseName) {
        setIcsSourceName(baseName);
      }
    };
    reader.onerror = () => {
      setIcsLocalError("读取本地 .ics 文件失败，请检查文件权限后重试。");
    };
    reader.readAsText(file, "UTF-8");
  };

  const handleImportIcsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedIcs = icsText.trim();
    if (!trimmedIcs) {
      setIcsLocalError("请先上传 .ics 文件或粘贴原始 ICS 日历内容");
      return;
    }

    const sourceLabel = icsSourceName.trim() || "ICS 导入日程";
    setIcsLocalError(null);
    setIcsResult(null);
    setIcsImporting(true);

    try {
      const result = await importIcsContent(sourceLabel, trimmedIcs, activeCityId);
      if (result) {
        setIcsResult(result);
        await loadCalendarEvents(rangeStart, rangeEnd, activeCityId);
        showToast(
          `ICS 导入完成：新增/更新 ${result.importedCount} 条，跳过 ${result.skippedCount} 条`,
          result.warnings.length > 0 ? "warning" : "success"
        );
      } else if (!isTauri) {
        setIcsLocalError("当前为浏览器预览模式，ICS 导入与天气评估需要在 Windows 桌面客户端运行。");
      } else {
        setIcsLocalError(
          useV2Store.getState().calendarError ||
            "ICS 导入失败：请检查文件内容是否包含有效的 VCALENDAR / VEVENT 结构。"
        );
      }
    } finally {
      setIcsImporting(false);
    }
  };

  // External Connector Handlers
  const handleAddConnectorSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = connectorName.trim();
    const trimmedUrl = connectorUrl.trim();

    if (!trimmedName) {
      setConnectorFormError("请输入外部日历源名称");
      return;
    }

    if (trimmedUrl) {
      const lower = trimmedUrl.toLowerCase();
      if (lower.startsWith("webcal://") || lower.startsWith("webcals://")) {
        setConnectorFormError(
          "请将订阅地址前缀 webcal:// 替换为 https:// 后再保存。"
        );
        return;
      }
      if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
        setConnectorFormError(
          "只读订阅链接必须以 https:// 或 http:// 开头。"
        );
        return;
      }
    }

    setConnectorFormError(null);
    setConnectorAdding(true);

    const payload: NewCalendarSourceInput = {
      name: trimmedName,
      provider: connectorProvider,
      sourceUrl: trimmedUrl || null,
    };

    try {
      const created = await addCalendarSource(payload);
      if (created) {
        setConnectorName("");
        setConnectorUrl("");
        showToast(
          trimmedUrl
            ? `已添加只读连接器「${created.name}」，点击「同步」即可拉取日程`
            : `已保存未配置连接器「${created.name}」`,
          "success"
        );
      } else if (!isTauri) {
        setConnectorFormError("浏览器预览模式无法保存连接器，请在桌面客户端中操作。");
      } else {
        setConnectorFormError(
          useV2Store.getState().calendarError || "添加外部日历连接器失败"
        );
      }
    } finally {
      setConnectorAdding(false);
    }
  };

  const handleSyncSource = async (source: CalendarSource) => {
    setBusySourceId(source.id);
    try {
      const res = await syncCalendarSource(source.id, activeCityId);
      if (res) {
        await loadCalendarEvents(rangeStart, rangeEnd, activeCityId);
        showToast(
          `「${source.name}」同步完成：导入 ${res.importedCount} 条，跳过 ${res.skippedCount} 条`,
          res.warnings.length > 0 ? "warning" : "success"
        );
      } else if (isTauri) {
        const errText = useV2Store.getState().calendarError;
        showToast(errText || `同步「${source.name}」失败`, "error");
      } else {
        showToast("外部日历同步仅在桌面客户端可用", "info");
      }
    } finally {
      setBusySourceId(null);
    }
  };

  const handleRevokeSource = async (source: CalendarSource) => {
    setBusySourceId(source.id);
    try {
      await revokeCalendarSource(source.id);
      showToast(
        isTauri
          ? `已撤销「${source.name}」只读授权，远程订阅凭据已清除`
          : "浏览器预览模式无法修改本地连接器状态",
        isTauri ? "warning" : "info"
      );
    } catch {
      showToast(`撤销「${source.name}」授权失败`, "error");
    } finally {
      setBusySourceId(null);
    }
  };

  const handleDeleteSource = async (source: CalendarSource) => {
    setBusySourceId(source.id);
    try {
      await deleteCalendarSource(source.id);
      await loadCalendarEvents(rangeStart, rangeEnd, activeCityId);
      showToast(
        isTauri
          ? `已删除日历源「${source.name}」`
          : "浏览器预览模式无法删除日历源",
        isTauri ? "info" : "warning"
      );
    } catch {
      showToast(`删除日历源「${source.name}」失败`, "error");
    } finally {
      setBusySourceId(null);
    }
  };

  const activeConnectorMeta =
    CONNECTOR_OPTIONS.find((opt) => opt.id === connectorProvider) ??
    CONNECTOR_OPTIONS[0];

  return (
    <div className="mx-auto max-w-[1120px] space-y-4 pb-6">
      {/* 1. Top Controls Bar */}
      <GlassCard elevated className="space-y-3.5 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          {/* Title & Active City Context */}
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-white/20 bg-gradient-to-br from-sky-400/35 via-blue-500/25 to-indigo-500/35 shadow-inner">
              <CalendarDays className="h-5 w-5 text-sky-200" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-lg font-semibold tracking-tight text-white sm:text-xl">
                  天气日历
                </h1>
                {activeCity ? (
                  <GlassBadge tone="info" className="text-[11px]">
                    <MapPin className="h-3 w-3 text-sky-300" />
                    <span>{activeCity.localName || activeCity.name}</span>
                    {bundle && (
                      <span className="tabular-nums text-white/90">
                        ·{" "}
                        {formatTemperature(
                          bundle.current.temperature2m,
                          tempUnit
                        )}
                      </span>
                    )}
                  </GlassBadge>
                ) : (
                  <GlassBadge tone="warning" className="text-[11px]">
                    未绑定城市 · 仅展示日程
                  </GlassBadge>
                )}
                <GlassBadge tone="success" className="text-[11px]">
                  <ShieldCheck className="h-3 w-3 text-emerald-300" />
                  <span>外部源只读保护</span>
                </GlassBadge>
              </div>
              <p className="mt-0.5 text-xs text-white/60">
                日程自动联动未来 16 天逐小时/每日气象预报，识别降水、大风与极端温度风险
              </p>
            </div>
          </div>

          {/* Primary Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <GlassButton
              variant="primary"
              size="sm"
              onClick={() => openCreateModalForDate(selectedDate)}
            >
              <span>+ 新建日程</span>
            </GlassButton>

            <GlassButton
              variant="default"
              size="sm"
              onClick={() => {
                setIcsLocalError(null);
                setIcsDrawerOpen(true);
              }}
            >
              <Upload className="h-3.5 w-3.5 text-sky-200" />
              <span>导入 ICS</span>
            </GlassButton>

            <GlassButton
              variant="default"
              size="sm"
              onClick={() => {
                setConnectorFormError(null);
                setConnectorsDrawerOpen(true);
              }}
            >
              <Link2 className="h-3.5 w-3.5 text-emerald-200" />
              <span>外部日历连接器</span>
              {calendarSources.length > 0 && (
                <span className="rounded-full bg-white/16 px-1.5 py-0.5 text-[10px] tabular-nums text-white/90">
                  {connectedSourceCount}/{calendarSources.length}
                </span>
              )}
            </GlassButton>

            <GlassButton
              variant="ghost"
              size="sm"
              loading={calendarLoading}
              onClick={() => void handleRefreshAll()}
              title="刷新日历源与日程"
              className="px-2.5"
            >
              {!calendarLoading && <RefreshCw className="h-3.5 w-3.5" />}
            </GlassButton>
          </div>
        </div>

        {/* Navigation & View Mode Segmented Control Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
          {/* Date Navigation + Active Formatted Title */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-xl border border-white/15 bg-black/22 p-0.5">
              <button
                type="button"
                onClick={() => handleNavigate(-1)}
                aria-label="上一周期"
                title="上一周期"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-white/75 transition-colors hover:bg-white/12 hover:text-white"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => handleNavigate(0)}
                className="h-7 rounded-lg px-2.5 text-xs font-medium text-white/85 transition-colors hover:bg-white/12 hover:text-white"
              >
                今天
              </button>
              <button
                type="button"
                onClick={() => handleNavigate(1)}
                aria-label="下一周期"
                title="下一周期"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-white/75 transition-colors hover:bg-white/12 hover:text-white"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <h2 className="px-1 text-base font-semibold tracking-tight text-white tabular-nums">
              {viewTitle}
            </h2>

            {calendarLoading && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-300/25 bg-sky-400/12 px-2.5 py-0.5 text-[11px] text-sky-100">
                <span className="h-2 w-2 animate-pulse rounded-full bg-sky-300" />
                正在同步日程...
              </span>
            )}
          </div>

          {/* Segmented View Switcher: Month / Week / Day */}
          <div
            role="tablist"
            aria-label="日历视图切换"
            className="inline-flex items-center rounded-xl border border-white/15 bg-black/25 p-1"
          >
            {(
              [
                { id: "month", label: "月视图 (Month)" },
                { id: "week", label: "周视图 (Week)" },
                { id: "day", label: "日视图 (Day)" },
              ] as const
            ).map((item) => {
              const active = viewMode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setViewMode(item.id)}
                  className={[
                    "rounded-lg px-3 py-1.5 text-xs font-medium transition-all",
                    active
                      ? "border border-sky-300/40 bg-sky-400/28 text-white shadow-sm"
                      : "border border-transparent text-white/70 hover:bg-white/10 hover:text-white",
                  ].join(" ")}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>
      </GlassCard>

      {/* Global Calendar Error Banner */}
      {calendarError && (
        <ErrorState
          compact
          title="天气日历加载或同步异常"
          message={calendarError}
          onRetry={() => void handleRefreshAll()}
        />
      )}

      {/* Initial Loading State vs Main Calendar View Area */}
      {!hasLoadedOnce && calendarLoading && calendarEvents.length === 0 ? (
        <LoadingState message="正在加载日程与天气风险评估..." />
      ) : (
      <AnimatePresence mode="wait" initial={false}>
        {viewMode === "month" && (
          <motion.div
            key="view-month"
            initial={shouldAnimate ? { opacity: 0, y: 6 } : false}
            animate={{ opacity: 1, y: 0 }}
            exit={shouldAnimate ? { opacity: 0, y: -4 } : { opacity: 0 }}
            transition={{ duration: shouldAnimate ? 0.16 : 0.01 }}
            className="space-y-4"
          >
            <GlassCard className="p-3 sm:p-4">
              {/* Risk Legend + Forecast Range Hint */}
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-white/65">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-emerald-400" />
                    低风险
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-amber-400" />
                    中风险
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-rose-400" />
                    高风险
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-white/45" />
                    超出预报窗
                  </span>
                </div>
                <span className="tabular-nums">
                  当前视图共 {calendarEvents.length} 条日程
                  {bundle ? ` · 已叠加 ${bundle.daily.length} 天天气预报` : ""}
                </span>
              </div>

              {/* Weekday Column Headers */}
              <div className="mb-1.5 grid grid-cols-7 gap-1.5">
                {WEEKDAY_HEADERS_ZH.map((dayName, idx) => (
                  <div
                    key={dayName}
                    className={[
                      "py-1.5 text-center text-[11px] font-semibold tracking-wide",
                      idx >= 5 ? "text-sky-200/80" : "text-white/65",
                    ].join(" ")}
                  >
                    {dayName}
                  </div>
                ))}
              </div>

              {/* 7-Column Month Grid */}
              <div className="grid grid-cols-7 gap-1.5">
                {monthCells.map((cell) => {
                  const forecast = dailyByDate.get(cell.date);
                  const dayEvents = eventsByDate.get(cell.date) ?? [];
                  const isToday = cell.date === todayIso;
                  const isSelected = cell.date === selectedDate;
                  const precipProb =
                    forecast?.precipitationProbabilityMax !== null &&
                    forecast?.precipitationProbabilityMax !== undefined &&
                    Number.isFinite(forecast.precipitationProbabilityMax)
                      ? Math.round(forecast.precipitationProbabilityMax)
                      : null;

                  return (
                    <div
                      key={cell.date}
                      role="button"
                      tabIndex={0}
                      aria-label={`${cell.date}，${dayEvents.length} 条日程`}
                      aria-pressed={isSelected}
                      onClick={() => setSelectedDate(cell.date)}
                      onDoubleClick={() => {
                        setSelectedDate(cell.date);
                        setViewMode("day");
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedDate(cell.date);
                        }
                      }}
                      className={[
                        "group flex min-h-[104px] cursor-pointer flex-col justify-between rounded-2xl border p-2 text-left transition-all duration-150",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80",
                        isSelected
                          ? "border-sky-300/75 bg-sky-400/18 shadow-[0_0_0_1px_rgba(125,211,252,0.35),0_8px_22px_rgba(14,165,233,0.18)]"
                          : isToday
                          ? "border-sky-300/40 bg-white/[0.11] hover:border-sky-300/60 hover:bg-white/[0.15]"
                          : cell.inCurrentMonth
                          ? "border-white/12 bg-white/[0.045] hover:border-white/25 hover:bg-white/[0.09]"
                          : "border-white/[0.06] bg-black/15 opacity-55 hover:opacity-80",
                      ].join(" ")}
                    >
                      {/* Cell Header: Date Number + Forecast Icon & H/L */}
                      <div className="flex items-start justify-between gap-1">
                        <div className="flex items-center gap-1">
                          <span
                            className={[
                              "flex h-6 min-w-[24px] items-center justify-center rounded-full px-1 text-xs font-semibold tabular-nums",
                              isToday
                                ? "bg-sky-400 text-slate-950 shadow-sm"
                                : isSelected
                                ? "bg-white/22 text-white"
                                : cell.inCurrentMonth
                                ? "text-white/92"
                                : "text-white/55",
                            ].join(" ")}
                          >
                            {cell.dayNumber}
                          </span>
                          {isToday && (
                            <span className="hidden text-[9px] font-medium text-sky-200 xl:inline">
                              今
                            </span>
                          )}
                        </div>

                        {forecast && (
                          <div
                            className="flex items-center gap-1 text-right"
                            title={`${getWmoInfo(forecast.weatherCode, true).labelZh} · 最高 ${formatTemperature(
                              forecast.temperature2mMax,
                              tempUnit
                            )} / 最低 ${formatTemperature(
                              forecast.temperature2mMin,
                              tempUnit
                            )}${precipProb !== null ? ` · 降水 ${precipProb}%` : ""}`}
                          >
                            <WeatherIcon
                              weatherCode={forecast.weatherCode}
                              isDay={true}
                              size={18}
                              animated={false}
                            />
                            <div className="leading-none tabular-nums">
                              <div className="text-[10px] font-semibold text-white/95">
                                {formatTemperature(
                                  forecast.temperature2mMax,
                                  tempUnit
                                )}
                              </div>
                              <div className="text-[9px] text-white/58">
                                {formatTemperature(
                                  forecast.temperature2mMin,
                                  tempUnit
                                )}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Event Pills with Weather Risk Dots */}
                      <div className="mt-1.5 flex-1 space-y-1">
                        {dayEvents.slice(0, 3).map((ev) => {
                          const risk = getRiskVisualMeta(
                            ev.weatherLink?.riskLevel
                          );
                          return (
                            <div
                              key={`${cell.date}-${ev.id}`}
                              title={`${ev.title} (${formatEventTimeRange(
                                ev,
                                activeTimezone
                              )})${
                                ev.weatherLink?.summary
                                  ? ` · ${ev.weatherLink.summary}`
                                  : ""
                              }`}
                              className={[
                                "flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] leading-tight transition-colors",
                                risk.pillClass,
                              ].join(" ")}
                            >
                              <span
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${risk.dotClass}`}
                              />
                              <span className="truncate font-medium">
                                {ev.title}
                              </span>
                            </div>
                          );
                        })}

                        {dayEvents.length > 3 && (
                          <div className="px-1 text-[10px] font-medium text-sky-200/85 tabular-nums">
                            +{dayEvents.length - 3} 更多日程
                          </div>
                        )}
                      </div>

                      {/* Subtle Precip Prob Footer when high chance */}
                      {precipProb !== null && precipProb >= 35 && (
                        <div className="mt-1 flex items-center justify-end gap-0.5 text-[9px] text-sky-200/85 tabular-nums">
                          <Droplets className="h-2.5 w-2.5 text-sky-300" />
                          <span>{precipProb}%</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </GlassCard>

            {/* Selected Day Quick Agenda Preview under Month Grid */}
            <GlassCard className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <CalendarIcon className="h-4 w-4 text-sky-300" />
                  <h3 className="text-sm font-semibold text-white tabular-nums">
                    已选日期：{selectedDate}（{getWeekdayLabelZh(selectedDate)}）
                  </h3>
                  {selectedDayForecast && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/14 bg-white/[0.08] px-2.5 py-0.5 text-xs text-white/90 tabular-nums">
                      <WeatherIcon
                        weatherCode={selectedDayForecast.weatherCode}
                        isDay={true}
                        size={16}
                        animated={false}
                      />
                      <span>
                        {getWmoInfo(selectedDayForecast.weatherCode, true).labelZh}
                      </span>
                      <span>
                        {formatTemperature(
                          selectedDayForecast.temperature2mMin,
                          tempUnit
                        )}{" "}
                        ~{" "}
                        {formatTemperature(
                          selectedDayForecast.temperature2mMax,
                          tempUnit
                        )}
                      </span>
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <GlassButton
                    size="sm"
                    variant="default"
                    onClick={() => openCreateModalForDate(selectedDate)}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>添加当日日程</span>
                  </GlassButton>
                  <GlassButton
                    size="sm"
                    variant="primary"
                    onClick={() => setViewMode("day")}
                  >
                    <span>进入日视图详情</span>
                  </GlassButton>
                </div>
              </div>

              {selectedDayEvents.length === 0 ? (
                <p className="mt-3 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-3 text-xs text-white/60">
                  {selectedDate} 暂无安排日程。点击右上角「添加当日日程」创建本地日程，或导入外部 ICS 文件。
                </p>
              ) : (
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {selectedDayEvents.map((ev) => {
                    const risk = getRiskVisualMeta(ev.weatherLink?.riskLevel);
                    return (
                      <div
                        key={ev.id}
                        className={`flex items-start justify-between gap-2.5 rounded-xl border p-3 ${risk.cardClass}`}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${risk.dotClass}`}
                            />
                            <span className="truncate text-xs font-semibold text-white">
                              {ev.title}
                            </span>
                            <GlassBadge tone={risk.tone} className="text-[10px]">
                              {getCompactRiskLabel(ev.weatherLink?.riskLevel)}
                            </GlassBadge>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/65 tabular-nums">
                            <span>
                              {formatEventTimeRange(ev, activeTimezone)}
                            </span>
                            {ev.location && (
                              <span className="inline-flex items-center gap-0.5 truncate">
                                <MapPin className="h-3 w-3 shrink-0 text-white/50" />
                                {ev.location}
                              </span>
                            )}
                          </div>
                          {ev.weatherLink?.summary && (
                            <p className="line-clamp-2 text-[11px] leading-relaxed text-white/75">
                              {ev.weatherLink.summary}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => setViewMode("day")}
                          className="shrink-0 rounded-lg border border-white/15 bg-white/[0.08] px-2 py-1 text-[11px] text-white/80 transition-colors hover:bg-white/[0.16] hover:text-white"
                        >
                          详情
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </GlassCard>
          </motion.div>
        )}

        {viewMode === "week" && (
          <motion.div
            key="view-week"
            initial={shouldAnimate ? { opacity: 0, y: 6 } : false}
            animate={{ opacity: 1, y: 0 }}
            exit={shouldAnimate ? { opacity: 0, y: -4 } : { opacity: 0 }}
            transition={{ duration: shouldAnimate ? 0.16 : 0.01 }}
          >
            <GlassCard className="p-3 sm:p-4">
              <div className="overflow-x-auto weather-scroll pb-1">
                <div className="grid min-w-[780px] grid-cols-7 gap-2">
                  {weekDates.map((dateIso) => {
                    const forecast = dailyByDate.get(dateIso);
                    const dayEvents = eventsByDate.get(dateIso) ?? [];
                    const isToday = dateIso === todayIso;
                    const isSelected = dateIso === selectedDate;
                    const precipProb =
                      forecast?.precipitationProbabilityMax !== null &&
                      forecast?.precipitationProbabilityMax !== undefined &&
                      Number.isFinite(forecast.precipitationProbabilityMax)
                        ? Math.round(forecast.precipitationProbabilityMax)
                        : null;

                    return (
                      <div
                        key={dateIso}
                        className={[
                          "flex min-h-[420px] flex-col rounded-2xl border transition-all",
                          isSelected
                            ? "border-sky-300/65 bg-sky-400/[0.11]"
                            : isToday
                            ? "border-sky-300/35 bg-white/[0.08]"
                            : "border-white/12 bg-white/[0.04]",
                        ].join(" ")}
                      >
                        {/* Day Weather Card Header */}
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => setSelectedDate(dateIso)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setSelectedDate(dateIso);
                            }
                          }}
                          className="cursor-pointer border-b border-white/10 p-2.5 transition-colors hover:bg-white/[0.06]"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[11px] font-medium text-white/65">
                              {getWeekdayLabelZh(dateIso)}
                            </span>
                            <div className="flex items-center gap-1">
                              {isToday && (
                                <span className="rounded-full bg-sky-400/25 px-1.5 py-0.5 text-[9px] font-semibold text-sky-100">
                                  今日
                                </span>
                              )}
                              <button
                                type="button"
                                title={`在 ${dateIso} 新建日程`}
                                aria-label={`在 ${dateIso} 新建日程`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openCreateModalForDate(dateIso);
                                }}
                                className="flex h-5 w-5 items-center justify-center rounded-md text-white/55 transition-colors hover:bg-white/15 hover:text-white"
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                            </div>
                          </div>

                          <div className="mt-0.5 text-sm font-semibold text-white tabular-nums">
                            {formatShortMonthDay(dateIso)}
                          </div>

                          {forecast ? (
                            <div className="mt-2 rounded-xl border border-white/10 bg-black/20 p-2">
                              <div className="flex items-center justify-between gap-1">
                                <WeatherIcon
                                  weatherCode={forecast.weatherCode}
                                  isDay={true}
                                  size={26}
                                  animated={false}
                                />
                                <div className="text-right tabular-nums">
                                  <div className="text-xs font-semibold text-white">
                                    {formatTemperature(
                                      forecast.temperature2mMax,
                                      tempUnit
                                    )}
                                  </div>
                                  <div className="text-[10px] text-white/58">
                                    {formatTemperature(
                                      forecast.temperature2mMin,
                                      tempUnit
                                    )}
                                  </div>
                                </div>
                              </div>
                              <div className="mt-1.5 flex items-center justify-between gap-1 text-[10px]">
                                <span className="truncate text-white/75">
                                  {getWmoInfo(forecast.weatherCode, true).labelZh}
                                </span>
                                <span className="inline-flex shrink-0 items-center gap-0.5 text-sky-200 tabular-nums">
                                  <Droplets className="h-2.5 w-2.5 text-sky-300" />
                                  {precipProb !== null ? `${precipProb}%` : "--"}
                                </span>
                              </div>
                            </div>
                          ) : (
                            <div className="mt-2 rounded-xl border border-white/[0.08] bg-black/15 px-2 py-2.5 text-center text-[10px] text-white/45">
                              超出预报窗口
                            </div>
                          )}
                        </div>

                        {/* Timed & All-Day Event Cards Column */}
                        <div className="flex-1 space-y-2 p-2">
                          {dayEvents.length === 0 ? (
                            <div className="flex h-full min-h-[120px] flex-col items-center justify-center rounded-xl border border-dashed border-white/10 px-2 py-4 text-center">
                              <span className="text-[11px] text-white/40">
                                暂无日程
                              </span>
                            </div>
                          ) : (
                            dayEvents.map((ev) => {
                              const risk = getRiskVisualMeta(
                                ev.weatherLink?.riskLevel
                              );
                              const link = ev.weatherLink;
                              return (
                                <div
                                  key={`${dateIso}-${ev.id}`}
                                  role="button"
                                  tabIndex={0}
                                  onClick={() => {
                                    setSelectedDate(dateIso);
                                    setViewMode("day");
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" || e.key === " ") {
                                      e.preventDefault();
                                      setSelectedDate(dateIso);
                                      setViewMode("day");
                                    }
                                  }}
                                  className={`cursor-pointer space-y-1.5 rounded-xl border p-2 transition-all hover:brightness-110 ${risk.cardClass}`}
                                >
                                  <div className="flex items-center justify-between gap-1 text-[10px] text-white/70 tabular-nums">
                                    <span className="truncate font-medium">
                                      {formatEventTimeRange(ev, activeTimezone)}
                                    </span>
                                    <span
                                      className={`h-2 w-2 shrink-0 rounded-full ${risk.dotClass}`}
                                    />
                                  </div>

                                  <div className="line-clamp-2 text-xs font-semibold leading-snug text-white">
                                    {ev.title}
                                  </div>

                                  {ev.location && (
                                    <div className="flex items-center gap-1 text-[10px] text-white/60">
                                      <MapPin className="h-2.5 w-2.5 shrink-0" />
                                      <span className="truncate">
                                        {ev.location}
                                      </span>
                                    </div>
                                  )}

                                  {/* Weather Analysis Badge */}
                                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                    <GlassBadge
                                      tone={risk.tone}
                                      className="px-1.5 py-0.5 text-[9px]"
                                    >
                                      {getCompactRiskLabel(link?.riskLevel)}
                                    </GlassBadge>
                                    {link?.tempExpected !== null &&
                                      link?.tempExpected !== undefined && (
                                        <span className="rounded-full bg-black/25 px-1.5 py-0.5 text-[9px] text-white/85 tabular-nums">
                                          {formatTemperature(
                                            link.tempExpected,
                                            tempUnit
                                          )}
                                        </span>
                                      )}
                                    {link?.precipProbability !== null &&
                                      link?.precipProbability !== undefined && (
                                        <span className="rounded-full bg-sky-500/20 px-1.5 py-0.5 text-[9px] text-sky-100 tabular-nums">
                                          {Math.round(link.precipProbability)}%
                                        </span>
                                      )}
                                  </div>

                                  {link?.summary && (
                                    <p className="line-clamp-2 text-[10px] leading-relaxed text-white/70">
                                      {link.summary}
                                    </p>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </GlassCard>
          </motion.div>
        )}

        {viewMode === "day" && (
          <motion.div
            key="view-day"
            initial={shouldAnimate ? { opacity: 0, y: 6 } : false}
            animate={{ opacity: 1, y: 0 }}
            exit={shouldAnimate ? { opacity: 0, y: -4 } : { opacity: 0 }}
            transition={{ duration: shouldAnimate ? 0.16 : 0.01 }}
            className="space-y-4"
          >
            {/* Day View Weather Summary Card */}
            <GlassCard elevated className="p-4 sm:p-5">
              {selectedDayForecast ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3.5">
                      <WeatherIcon
                        weatherCode={selectedDayForecast.weatherCode}
                        isDay={true}
                        size={54}
                        animated={shouldAnimate}
                      />
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-lg font-semibold text-white">
                            {
                              getWmoInfo(selectedDayForecast.weatherCode, true)
                                .labelZh
                            }
                          </h3>
                          <span className="text-base font-semibold text-sky-200 tabular-nums">
                            {formatTemperature(
                              selectedDayForecast.temperature2mMin,
                              tempUnit
                            )}{" "}
                            ~{" "}
                            {formatTemperature(
                              selectedDayForecast.temperature2mMax,
                              tempUnit
                            )}
                          </span>
                          {selectedDate === todayIso && (
                            <GlassBadge tone="info">今日天气</GlassBadge>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-white/65">
                          {activeCity
                            ? `${activeCity.localName || activeCity.name} · `
                            : ""}
                          {selectedDate}（{getWeekdayLabelZh(selectedDate)}）
                          {activeTimezone ? ` · ${activeTimezone}` : ""}
                        </p>
                      </div>
                    </div>

                    {/* Key Day Weather Metrics */}
                    <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                      <div className="flex items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.07] px-3 py-2">
                        <Droplets className="h-3.5 w-3.5 text-sky-300" />
                        <span className="text-white/65">降水概率</span>
                        <strong className="text-sky-100">
                          {selectedDayForecast.precipitationProbabilityMax !==
                            null &&
                          selectedDayForecast.precipitationProbabilityMax !==
                            undefined
                            ? `${Math.round(
                                selectedDayForecast.precipitationProbabilityMax
                              )}%`
                            : "--"}
                        </strong>
                        {selectedDayForecast.precipitationSum !== null &&
                          selectedDayForecast.precipitationSum !== undefined && (
                            <span className="text-white/55">
                              ({selectedDayForecast.precipitationSum.toFixed(1)}{" "}
                              mm)
                            </span>
                          )}
                      </div>

                      <div className="flex items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.07] px-3 py-2">
                        <Wind className="h-3.5 w-3.5 text-teal-300" />
                        <span className="text-white/65">最大风速</span>
                        <strong className="text-white">
                          {formatWindSpeed(
                            selectedDayForecast.windSpeed10mMax,
                            windUnit
                          )}
                        </strong>
                      </div>

                      {selectedDayForecast.uvIndexMax !== null &&
                        selectedDayForecast.uvIndexMax !== undefined && (
                          <div className="flex items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.07] px-3 py-2">
                            <Sun className="h-3.5 w-3.5 text-amber-300" />
                            <span className="text-white/65">紫外线</span>
                            <strong
                              style={{
                                color: getUvCategory(
                                  selectedDayForecast.uvIndexMax
                                ).color,
                              }}
                            >
                              {selectedDayForecast.uvIndexMax.toFixed(1)} (
                              {
                                getUvCategory(selectedDayForecast.uvIndexMax)
                                  .label
                              }
                              )
                            </strong>
                          </div>
                        )}

                      {(selectedDayForecast.sunrise ||
                        selectedDayForecast.sunset) && (
                        <div className="flex items-center gap-2 rounded-xl border border-white/12 bg-white/[0.07] px-3 py-2 text-white/80">
                          <span className="inline-flex items-center gap-1">
                            <Sunrise className="h-3.5 w-3.5 text-amber-300" />
                            {selectedDayForecast.sunrise
                              ? formatCityHour(selectedDayForecast.sunrise)
                              : "--:--"}
                          </span>
                          <span className="text-white/30">/</span>
                          <span className="inline-flex items-center gap-1">
                            <Sunset className="h-3.5 w-3.5 text-orange-300" />
                            {selectedDayForecast.sunset
                              ? formatCityHour(selectedDayForecast.sunset)
                              : "--:--"}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Hourly Weather Ribbon when available for this date */}
                  {selectedDayHourly.length > 0 && (
                    <div className="border-t border-white/10 pt-3">
                      <div className="mb-2 flex items-center justify-between text-[11px] text-white/60">
                        <span className="inline-flex items-center gap-1.5 font-medium text-white/80">
                          <Clock className="h-3.5 w-3.5 text-sky-300" />
                          当日逐小时天气参考
                        </span>
                        <span>用于精确匹配定时日程天气风险</span>
                      </div>
                      <div className="flex gap-2 overflow-x-auto weather-scroll pb-1">
                        {selectedDayHourly.map((pt) => (
                          <div
                            key={pt.time}
                            className="flex w-[64px] shrink-0 flex-col items-center gap-1 rounded-xl border border-white/10 bg-black/20 px-2 py-2 text-center tabular-nums"
                          >
                            <span className="text-[10px] text-white/65">
                              {formatCityHour(pt.time)}
                            </span>
                            <WeatherIcon
                              weatherCode={pt.weatherCode}
                              isDay={pt.isDay}
                              size={22}
                              animated={false}
                            />
                            <span className="text-xs font-semibold text-white">
                              {formatTemperature(pt.temperature2m, tempUnit)}
                            </span>
                            <span className="text-[10px] text-sky-200/85">
                              {pt.precipitationProbability !== null &&
                              pt.precipitationProbability !== undefined
                                ? `${Math.round(pt.precipitationProbability)}%`
                                : "--"}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/14 bg-white/[0.08] text-white/65">
                      <CloudSun className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-white">
                        当日气象预报暂不可用
                      </h3>
                      <p className="mt-0.5 text-xs text-white/60">
                        {activeCity
                          ? `${selectedDate} 超出当前 16 天可靠预报窗口或早于今日，日程仍可正常管理。`
                          : "请先在城市管理中添加关注城市，以自动启用日程天气分析。"}
                      </p>
                    </div>
                  </div>
                  <GlassButton
                    size="sm"
                    variant="default"
                    onClick={() => handleNavigate(0)}
                  >
                    回到今天
                  </GlassButton>
                </div>
              )}
            </GlassCard>

            {/* Full Day Event Schedule & Detailed Weather Links */}
            <GlassCard className="p-4 sm:p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-white">
                    当日日程清单（{selectedDayEvents.length} 项）
                  </h3>
                  {selectedDayRiskCounts.high > 0 && (
                    <GlassBadge tone="danger">
                      高风险 {selectedDayRiskCounts.high}
                    </GlassBadge>
                  )}
                  {selectedDayRiskCounts.medium > 0 && (
                    <GlassBadge tone="warning">
                      中风险 {selectedDayRiskCounts.medium}
                    </GlassBadge>
                  )}
                  {selectedDayRiskCounts.low > 0 && (
                    <GlassBadge tone="success">
                      低风险 {selectedDayRiskCounts.low}
                    </GlassBadge>
                  )}
                </div>

                <GlassButton
                  size="sm"
                  variant="primary"
                  onClick={() => openCreateModalForDate(selectedDate)}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>新建当日日程</span>
                </GlassButton>
              </div>

              {selectedDayEvents.length === 0 ? (
                <EmptyState
                  title={`${selectedDate} 暂无日程安排`}
                  description="创建本地日程或导入外部只读 ICS 日历后，系统将自动匹配当日气象预报并评估出行天气风险。"
                  action={
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <GlassButton
                        size="sm"
                        variant="primary"
                        onClick={() => openCreateModalForDate(selectedDate)}
                      >
                        <span>+ 新建日程</span>
                      </GlassButton>
                      <GlassButton
                        size="sm"
                        variant="default"
                        onClick={() => setIcsDrawerOpen(true)}
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>导入 ICS</span>
                      </GlassButton>
                    </div>
                  }
                />
              ) : (
                <div className="space-y-3">
                  {selectedDayEvents.map((ev) => {
                    const link = ev.weatherLink;
                    const risk = getRiskVisualMeta(link?.riskLevel);
                    const providerMeta = getProviderMeta(ev.provider);
                    const isDeleting = deletingEventId === ev.id;

                    return (
                      <div
                        key={ev.id}
                        className={`rounded-2xl border p-4 transition-all ${risk.cardClass}`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          {/* Left: Time + Title + Metadata */}
                          <div className="min-w-0 flex-1 space-y-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-black/25 px-2 py-0.5 text-xs font-semibold text-white tabular-nums">
                                <Clock className="h-3 w-3 text-sky-300" />
                                {formatEventTimeRange(ev, activeTimezone)}
                              </span>

                              <span
                                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium ${providerMeta.badgeClass}`}
                              >
                                {ev.sourceName || providerMeta.shortLabel}
                              </span>

                              <GlassBadge tone={risk.tone}>
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${risk.dotClass}`}
                                />
                                <span>{risk.label}</span>
                              </GlassBadge>
                            </div>

                            <h4 className="text-base font-semibold text-white">
                              {ev.title}
                            </h4>

                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-white/70">
                              {ev.location && (
                                <span className="inline-flex items-center gap-1.5">
                                  <MapPin className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                                  <span>{ev.location}</span>
                                </span>
                              )}
                              {ev.timezone && (
                                <span className="inline-flex items-center gap-1 text-white/55">
                                  <Globe className="h-3 w-3 shrink-0" />
                                  <span>{ev.timezone}</span>
                                </span>
                              )}
                            </div>

                            {ev.description && (
                              <p className="whitespace-pre-line rounded-xl border border-white/10 bg-black/18 px-3 py-2 text-xs leading-relaxed text-white/78">
                                {ev.description}
                              </p>
                            )}
                          </div>

                          {/* Right: Delete Action */}
                          <div className="shrink-0">
                            <GlassButton
                              size="sm"
                              variant="danger"
                              loading={isDeleting}
                              aria-label={`删除日程 ${ev.title}`}
                              onClick={() => void handleDeleteEvent(ev)}
                            >
                              {!isDeleting && <Trash2 className="h-3.5 w-3.5" />}
                              <span>删除</span>
                            </GlassButton>
                          </div>
                        </div>

                        {/* Full Weather Link Analysis Box */}
                        <div className="mt-3 rounded-xl border border-white/12 bg-black/24 p-3">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="flex min-w-0 flex-1 items-start gap-2.5">
                              {link?.weatherCode !== null &&
                              link?.weatherCode !== undefined ? (
                                <WeatherIcon
                                  weatherCode={link.weatherCode}
                                  isDay={true}
                                  size={28}
                                  animated={false}
                                />
                              ) : (
                                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white/65">
                                  <CloudSun className="h-4 w-4" />
                                </span>
                              )}

                              <div className="min-w-0">
                                <div className="text-[11px] font-medium text-white/60">
                                  日程气象风险评估
                                  {link?.dataSource
                                    ? ` · 数据源 ${link.dataSource}`
                                    : ""}
                                </div>
                                <p className="mt-0.5 text-xs leading-relaxed text-white/92">
                                  {link?.summary ||
                                    "暂未生成天气关联评估，请确认已添加关注城市并刷新日程。"}
                                </p>
                              </div>
                            </div>

                            {/* Expected Temp / Precip / Wind Metrics */}
                            {link && (
                              <div className="flex flex-wrap items-center gap-2 text-[11px] tabular-nums">
                                <span className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-white/[0.07] px-2.5 py-1 text-white/90">
                                  <Thermometer className="h-3 w-3 text-amber-300" />
                                  <span>预期气温</span>
                                  <strong>
                                    {formatTemperature(
                                      link.tempExpected,
                                      tempUnit,
                                      true
                                    )}
                                  </strong>
                                </span>

                                <span className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-white/[0.07] px-2.5 py-1 text-sky-100">
                                  <Droplets className="h-3 w-3 text-sky-300" />
                                  <span>降水概率</span>
                                  <strong>
                                    {link.precipProbability !== null &&
                                    link.precipProbability !== undefined &&
                                    Number.isFinite(link.precipProbability)
                                      ? `${Math.round(link.precipProbability)}%`
                                      : "--"}
                                  </strong>
                                </span>

                                <span className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-white/[0.07] px-2.5 py-1 text-teal-100">
                                  <Wind className="h-3 w-3 text-teal-300" />
                                  <span>风速</span>
                                  <strong>
                                    {formatWindSpeed(link.windSpeed, windUnit)}
                                  </strong>
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </GlassCard>
          </motion.div>
        )}
      </AnimatePresence>
      )}

      {/* Compact Connected Sources Overview Bar */}
      <GlassCard className="p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/90">
              <Lock className="h-3.5 w-3.5 text-emerald-300" />
              已配置日历源（只读安全沙箱）
            </span>
            <GlassBadge tone="success" className="text-[10px]">
              只读权限 (Read-Only · 最小权限)
            </GlassBadge>
          </div>

          <GlassButton
            size="sm"
            variant="ghost"
            onClick={() => setConnectorsDrawerOpen(true)}
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>管理全部连接器</span>
          </GlassButton>
        </div>

        {calendarSources.length === 0 ? (
          <p className="mt-2 text-xs text-white/55">
            当前尚未检测到外部订阅源。您可以直接新建本地日程、导入 .ics 文件，或点击「外部日历连接器」添加只读 Outlook / Google / ICS 订阅。
          </p>
        ) : (
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {calendarSources.map((src) => {
              const pMeta = getProviderMeta(src.provider);
              const auth = getAuthStatusMeta(src.authStatus);
              return (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => setConnectorsDrawerOpen(true)}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/12 bg-white/[0.06] px-2.5 py-1.5 text-xs transition-colors hover:border-white/25 hover:bg-white/[0.12]"
                >
                  <span
                    className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${pMeta.badgeClass}`}
                  >
                    {pMeta.shortLabel}
                  </span>
                  <span className="max-w-[140px] truncate font-medium text-white/90">
                    {src.name}
                  </span>
                  <GlassBadge tone={auth.tone} className="px-1.5 py-0 text-[10px]">
                    {auth.label}
                  </GlassBadge>
                </button>
              );
            })}
          </div>
        )}
      </GlassCard>

      {/* ====================================================================
          3. Create Local Event Modal
         ==================================================================== */}
      <AnimatePresence>
        {createModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: shouldAnimate ? 0.16 : 0.01 }}
            onClick={() => setCreateModalOpen(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-sm"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="create-event-modal-title"
              initial={
                shouldAnimate ? { opacity: 0, scale: 0.96, y: 10 } : false
              }
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={
                shouldAnimate
                  ? { opacity: 0, scale: 0.96, y: 8 }
                  : { opacity: 0 }
              }
              transition={{ duration: shouldAnimate ? 0.18 : 0.01 }}
              onClick={(e) => e.stopPropagation()}
              className="glass-card-elevated max-h-[88vh] w-full max-w-lg overflow-y-auto weather-scroll p-5 text-white"
            >
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-400/22 text-sky-200">
                    <Plus className="h-4 w-4" />
                  </span>
                  <div>
                    <h2
                      id="create-event-modal-title"
                      className="text-base font-semibold text-white"
                    >
                      新建本地日程
                    </h2>
                    <p className="text-[11px] text-white/60">
                      保存后将自动结合城市气象预报评估出行风险
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="关闭新建日程窗口"
                  onClick={() => setCreateModalOpen(false)}
                  className="rounded-lg p-1.5 text-white/65 transition-colors hover:bg-white/12 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form
                noValidate
                onSubmit={(e) => void handleCreateEventSubmit(e)}
                className="space-y-3.5"
              >
                {createFormError && (
                  <div className="flex items-center gap-2 rounded-xl border border-rose-400/35 bg-rose-500/18 px-3 py-2 text-xs text-rose-100">
                    <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" />
                    <span>{createFormError}</span>
                  </div>
                )}

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-white/85">
                    日程标题 <span className="text-rose-300">*</span>
                  </span>
                  <input
                    type="text"
                    required
                    value={eventTitle}
                    onChange={(e) => setEventTitle(e.target.value)}
                    placeholder="例如：滨江晨跑 / 客户户外考察 / 机场接机"
                    className="glass-input w-full px-3 py-2 text-xs"
                  />
                </label>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-white/85">
                      日期 <span className="text-rose-300">*</span>
                    </span>
                    <input
                      type="date"
                      required
                      value={eventDate}
                      onChange={(e) => setEventDate(e.target.value)}
                      className="glass-input w-full px-3 py-2 text-xs tabular-nums [color-scheme:dark]"
                    />
                  </label>

                  {cities.length > 0 && (
                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-white/85">
                        关联天气城市
                      </span>
                      <select
                        value={eventCityId ?? ""}
                        onChange={(e) =>
                          setEventCityId(
                            e.target.value ? Number(e.target.value) : null
                          )
                        }
                        className="glass-input w-full px-3 py-2 text-xs [color-scheme:dark]"
                      >
                        <option value="">不指定城市</option>
                        {cities.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.localName || c.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>

                <div className="rounded-xl border border-white/12 bg-white/[0.05] px-3 py-2.5">
                  <GlassToggle
                    checked={eventAllDay}
                    onChange={setEventAllDay}
                    label="全天日程"
                    description="开启后将基于当日综合每日预报进行风险评估"
                  />
                </div>

                {!eventAllDay && (
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-white/85">
                        开始时间
                      </span>
                      <input
                        type="time"
                        required
                        value={eventStartTime}
                        onChange={(e) => setEventStartTime(e.target.value)}
                        className="glass-input w-full px-3 py-2 text-xs tabular-nums [color-scheme:dark]"
                      />
                    </label>

                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-white/85">
                        结束时间
                      </span>
                      <input
                        type="time"
                        required
                        value={eventEndTime}
                        onChange={(e) => setEventEndTime(e.target.value)}
                        className="glass-input w-full px-3 py-2 text-xs tabular-nums [color-scheme:dark]"
                      />
                    </label>
                  </div>
                )}

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-white/85">
                    地点（可选）
                  </span>
                  <input
                    type="text"
                    value={eventLocation}
                    onChange={(e) => setEventLocation(e.target.value)}
                    placeholder="例如：世纪公园 1 号门 / 虹桥枢纽"
                    className="glass-input w-full px-3 py-2 text-xs"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-white/85">
                    备注描述（可选）
                  </span>
                  <textarea
                    rows={3}
                    value={eventDescription}
                    onChange={(e) => setEventDescription(e.target.value)}
                    placeholder="填写出行备忘、装备提示或会议详情..."
                    className="glass-input w-full resize-none px-3 py-2 text-xs leading-relaxed"
                  />
                </label>

                <div className="flex items-center justify-end gap-2 border-t border-white/10 pt-3">
                  <GlassButton
                    variant="ghost"
                    size="sm"
                    onClick={() => setCreateModalOpen(false)}
                  >
                    取消
                  </GlassButton>
                  <GlassButton
                    type="submit"
                    variant="primary"
                    size="sm"
                    loading={createSubmitting}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>保存并评估天气</span>
                  </GlassButton>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ====================================================================
          4. ICS Import Drawer / Modal
         ==================================================================== */}
      <AnimatePresence>
        {icsDrawerOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: shouldAnimate ? 0.16 : 0.01 }}
            onClick={() => setIcsDrawerOpen(false)}
            className="fixed inset-0 z-50 flex justify-end bg-slate-950/65 backdrop-blur-sm"
          >
            <motion.aside
              role="dialog"
              aria-modal="true"
              aria-labelledby="ics-import-drawer-title"
              initial={shouldAnimate ? { x: "100%" } : false}
              animate={{ x: 0 }}
              exit={shouldAnimate ? { x: "100%" } : { opacity: 0 }}
              transition={{ duration: shouldAnimate ? 0.2 : 0.01, ease: "easeOut" }}
              onClick={(e) => e.stopPropagation()}
              className="glass-shell flex h-full w-full max-w-xl flex-col bg-slate-950/88 text-white"
            >
              {/* Drawer Header */}
              <div className="flex items-center justify-between gap-3 border-b border-white/12 px-5 py-4">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-400/20 text-sky-200">
                    <FileText className="h-4 w-4" />
                  </span>
                  <div>
                    <h2
                      id="ics-import-drawer-title"
                      className="text-base font-semibold text-white"
                    >
                      导入 ICS 日历文件 / 文本
                    </h2>
                    <p className="text-[11px] text-white/60">
                      纯本地 RFC 5545 解析，支持时区与全天日程转换
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="关闭 ICS 导入面板"
                  onClick={() => setIcsDrawerOpen(false)}
                  className="rounded-lg p-1.5 text-white/65 transition-colors hover:bg-white/12 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Drawer Body */}
              <form
                noValidate
                onSubmit={(e) => void handleImportIcsSubmit(e)}
                className="flex-1 space-y-4 overflow-y-auto weather-scroll p-5"
              >
                <div className="flex items-start gap-2.5 rounded-xl border border-emerald-300/28 bg-emerald-500/12 p-3 text-xs leading-relaxed text-emerald-100">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                  <div>
                    <strong>只读本地导入：</strong>导入的 ICS 日程仅存储在本地 SQLite 数据库中用于天气联动评估，不会回写至原日历服务。
                  </div>
                </div>

                {/* Source Name Input */}
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-white/85">
                    日历源名称
                  </span>
                  <input
                    type="text"
                    value={icsSourceName}
                    onChange={(e) => setIcsSourceName(e.target.value)}
                    placeholder="例如：2026 出差日程 / 家庭日历导出"
                    className="glass-input w-full px-3 py-2 text-xs"
                  />
                </label>

                {/* Method 1: Upload .ics file */}
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-white/85">
                    方式一：上传本地 .ics 文件
                  </span>
                  <div className="rounded-2xl border border-dashed border-white/22 bg-white/[0.05] p-4 text-center transition-colors hover:border-sky-300/45 hover:bg-white/[0.08]">
                    <input
                      ref={icsFileInputRef}
                      id="calendar-ics-file-input"
                      type="file"
                      accept=".ics,text/calendar"
                      onChange={handleIcsFileChange}
                      className="sr-only"
                    />
                    <Upload className="mx-auto h-6 w-6 text-sky-300" />
                    <p className="mt-2 text-xs font-medium text-white/90">
                      {icsFileName
                        ? `已载入文件：${icsFileName}`
                        : "点击选择 .ics / iCalendar 文件"}
                    </p>
                    <p className="mt-0.5 text-[11px] text-white/55">
                      支持 Outlook、Google Calendar、Apple Calendar 导出的标准 .ics 文件（最大 10 MB）
                    </p>
                    <div className="mt-3 flex justify-center gap-2">
                      <GlassButton
                        size="sm"
                        variant="default"
                        onClick={() => icsFileInputRef.current?.click()}
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>{icsFileName ? "重新选择文件" : "选择 .ics 文件"}</span>
                      </GlassButton>
                      {icsFileName && (
                        <GlassButton
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setIcsFileName(null);
                            setIcsText("");
                            setIcsResult(null);
                            if (icsFileInputRef.current) {
                              icsFileInputRef.current.value = "";
                            }
                          }}
                        >
                          清空
                        </GlassButton>
                      )}
                    </div>
                  </div>
                </div>

                {/* Method 2: Paste raw ICS text */}
                <label className="block space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-white/85">
                      方式二：直接粘贴原始 .ics 文本
                    </span>
                    <span className="text-[11px] text-white/50 tabular-nums">
                      {icsText.length > 0 ? `${icsText.length} 字符` : "等待输入"}
                    </span>
                  </div>
                  <textarea
                    rows={8}
                    value={icsText}
                    onChange={(e) => {
                      setIcsText(e.target.value);
                      setIcsLocalError(null);
                    }}
                    placeholder={
                      "BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:sample-001\nSUMMARY:户外徒步活动\nDTSTART:20261230T090000Z\nDTEND:20261230T120000Z\nEND:VEVENT\nEND:VCALENDAR"
                    }
                    className="glass-input w-full font-mono text-[11px] leading-relaxed px-3 py-2.5"
                  />
                </label>

                {/* Parser Error Display */}
                {icsLocalError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-rose-400/38 bg-rose-500/18 p-3 text-xs text-rose-100"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
                    <div className="leading-relaxed">{icsLocalError}</div>
                  </div>
                )}

                {/* Import Summary Result Panel */}
                {icsResult && (
                  <div className="space-y-3 rounded-2xl border border-emerald-300/32 bg-emerald-500/12 p-4">
                    <div className="flex items-center gap-2 text-xs font-semibold text-emerald-100">
                      <CheckCircle2 className="h-4 w-4 text-emerald-300" />
                      <span>ICS 解析与导入已完成</span>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 text-center tabular-nums">
                      <div className="rounded-xl border border-emerald-300/25 bg-black/22 px-3 py-2.5">
                        <div className="text-lg font-bold text-emerald-200">
                          {icsResult.importedCount}
                        </div>
                        <div className="text-[11px] text-white/65">
                          成功导入 / 更新日程
                        </div>
                      </div>
                      <div className="rounded-xl border border-amber-300/25 bg-black/22 px-3 py-2.5">
                        <div className="text-lg font-bold text-amber-200">
                          {icsResult.skippedCount}
                        </div>
                        <div className="text-[11px] text-white/65">
                          跳过条目
                        </div>
                      </div>
                    </div>

                    {icsResult.warnings.length > 0 && (
                      <div className="space-y-1.5 rounded-xl border border-amber-300/30 bg-amber-500/14 p-3">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-100">
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-300" />
                          <span>
                            解析器提示与警告（{icsResult.warnings.length} 条）
                          </span>
                        </div>
                        <ul className="max-h-36 list-disc space-y-1 overflow-y-auto weather-scroll pl-4 text-[11px] leading-relaxed text-amber-100/90">
                          {icsResult.warnings.map((w, idx) => (
                            <li key={idx}>{w}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 border-t border-white/10 pt-3">
                  <GlassButton
                    variant="ghost"
                    size="sm"
                    onClick={() => setIcsDrawerOpen(false)}
                  >
                    关闭
                  </GlassButton>
                  <GlassButton
                    type="submit"
                    variant="primary"
                    size="sm"
                    loading={icsImporting}
                    disabled={!icsText.trim()}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>开始解析并导入</span>
                  </GlassButton>
                </div>
              </form>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ====================================================================
          5. Read-Only External Calendar Connectors Drawer
         ==================================================================== */}
      <AnimatePresence>
        {connectorsDrawerOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: shouldAnimate ? 0.16 : 0.01 }}
            onClick={() => setConnectorsDrawerOpen(false)}
            className="fixed inset-0 z-50 flex justify-end bg-slate-950/65 backdrop-blur-sm"
          >
            <motion.aside
              role="dialog"
              aria-modal="true"
              aria-labelledby="connectors-drawer-title"
              initial={shouldAnimate ? { x: "100%" } : false}
              animate={{ x: 0 }}
              exit={shouldAnimate ? { x: "100%" } : { opacity: 0 }}
              transition={{ duration: shouldAnimate ? 0.2 : 0.01, ease: "easeOut" }}
              onClick={(e) => e.stopPropagation()}
              className="glass-shell flex h-full w-full max-w-2xl flex-col bg-slate-950/90 text-white"
            >
              {/* Drawer Header */}
              <div className="flex items-center justify-between gap-3 border-b border-white/12 px-5 py-4">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-400/20 text-emerald-200">
                    <Link2 className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2
                        id="connectors-drawer-title"
                        className="text-base font-semibold text-white"
                      >
                        外部日历连接器
                      </h2>
                      <GlassBadge tone="success">
                        <ShieldCheck className="h-3 w-3 text-emerald-300" />
                        <span>只读权限 (Read-Only · 最小权限)</span>
                      </GlassBadge>
                    </div>
                    <p className="text-[11px] text-white/60">
                      安全订阅外部日程并自动联动气象风险评估，支持随时一键撤销授权
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="关闭外部日历连接器面板"
                  onClick={() => setConnectorsDrawerOpen(false)}
                  className="rounded-lg p-1.5 text-white/65 transition-colors hover:bg-white/12 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Drawer Scrollable Content */}
              <div className="flex-1 space-y-5 overflow-y-auto weather-scroll p-5">
                {/* Explicit Privacy & Least-Privilege Guarantee */}
                <div className="rounded-2xl border border-emerald-300/30 bg-emerald-500/12 p-3.5 text-xs leading-relaxed text-emerald-100">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                    <div className="space-y-1">
                      <div className="font-semibold text-emerald-50">
                        隐私与最小权限承诺（零写入保证）
                      </div>
                      <p className="text-emerald-100/90">
                        Weather <strong>绝不请求任何外部日历的写入、修改或删除权限</strong>。所有 Outlook、Google Calendar 与 ICS 连接均严格限定为{" "}
                        <code className="rounded bg-black/30 px-1 py-0.5 text-[11px]">
                          read_only
                        </code>{" "}
                        单向只读订阅；点击「撤销授权 (Revoke)」可立即停用同步并清除本地保存的订阅链接凭据。
                      </p>
                    </div>
                  </div>
                </div>

                {/* Existing Calendar Sources List */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-white/65">
                      已添加的日历源（{calendarSources.length}）
                    </h3>
                    <GlassButton
                      size="sm"
                      variant="ghost"
                      onClick={() => void loadCalendarSources()}
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>刷新列表</span>
                    </GlassButton>
                  </div>

                  {calendarSources.length === 0 ? (
                    <EmptyState
                      title="暂未配置日历源"
                      description="在下方选择 ICS、Microsoft Outlook 或 Google Calendar 添加只读外部订阅连接器。"
                    />
                  ) : (
                    <div className="space-y-2.5">
                      {calendarSources.map((source) => {
                        const isLocal =
                          source.provider.toLowerCase() === "local";
                        const isRevoked =
                          source.authStatus.toLowerCase() === "revoked";
                        const isUnconfigured =
                          source.authStatus.toLowerCase() === "unconfigured";
                        const providerMeta = getProviderMeta(source.provider);
                        const authMeta = getAuthStatusMeta(source.authStatus);
                        const isBusy = busySourceId === source.id;

                        return (
                          <div
                            key={source.id}
                            className="rounded-2xl border border-white/14 bg-white/[0.06] p-3.5 space-y-2.5"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${providerMeta.badgeClass}`}
                                  >
                                    {providerMeta.label}
                                  </span>
                                  <span className="truncate text-sm font-semibold text-white">
                                    {source.name}
                                  </span>
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5">
                                  <GlassBadge
                                    tone="success"
                                    className="text-[10px]"
                                  >
                                    <ShieldCheck className="h-3 w-3 text-emerald-300" />
                                    <span>只读权限 (Read-Only · 最小权限)</span>
                                  </GlassBadge>
                                  <GlassBadge
                                    tone={authMeta.tone}
                                    className="text-[10px]"
                                  >
                                    {authMeta.label}
                                  </GlassBadge>
                                </div>
                              </div>

                              {/* Action Buttons */}
                              <div className="flex flex-wrap items-center gap-1.5">
                                {!isLocal && (
                                  <GlassButton
                                    size="sm"
                                    variant="default"
                                    loading={isBusy}
                                    disabled={isRevoked || isUnconfigured}
                                    title={
                                      isRevoked
                                        ? "已撤销授权，无法同步"
                                        : isUnconfigured
                                        ? "尚未配置只读订阅链接"
                                        : "立即拉取最新只读日程"
                                    }
                                    onClick={() => void handleSyncSource(source)}
                                  >
                                    {!isBusy && (
                                      <RefreshCw className="h-3 w-3" />
                                    )}
                                    <span>同步</span>
                                  </GlassButton>
                                )}

                                {!isLocal && (
                                  <GlassButton
                                    size="sm"
                                    variant="default"
                                    disabled={isBusy || isRevoked}
                                    title="撤销只读授权并清除本地保存的订阅链接"
                                    onClick={() =>
                                      void handleRevokeSource(source)
                                    }
                                    className="border-amber-300/30 bg-amber-500/18 text-amber-100 hover:bg-amber-500/28"
                                  >
                                    <ShieldOff className="h-3 w-3" />
                                    <span>撤销授权 (Revoke)</span>
                                  </GlassButton>
                                )}

                                <GlassButton
                                  size="sm"
                                  variant="danger"
                                  disabled={isBusy || isLocal}
                                  title={
                                    isLocal
                                      ? "本地默认日历源受系统保护不可删除"
                                      : "删除该日历源及其关联日程"
                                  }
                                  onClick={() =>
                                    void handleDeleteSource(source)
                                  }
                                >
                                  <Trash2 className="h-3 w-3" />
                                  <span>删除</span>
                                </GlassButton>
                              </div>
                            </div>

                            {/* Source Metadata & Sync Status */}
                            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2 text-[11px] text-white/60 tabular-nums">
                              <span className="truncate">
                                {isLocal
                                  ? "本地 SQLite 专属日程存储"
                                  : `订阅地址：${maskSubscriptionUrl(
                                      source.sourceUrl
                                    )}`}
                              </span>
                              <span className="shrink-0">
                                上次同步：
                                {isLocal
                                  ? "本地实时"
                                  : formatSyncedTimestamp(
                                      source.lastSyncedAt,
                                      activeTimezone
                                    )}
                              </span>
                            </div>

                            {source.lastError && (
                              <div className="flex items-start gap-1.5 rounded-xl border border-rose-400/30 bg-rose-500/14 px-2.5 py-1.5 text-[11px] text-rose-100">
                                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" />
                                <span>{source.lastError}</span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Add Read-Only Connector Form */}
                <div className="rounded-2xl border border-white/15 bg-black/28 p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">
                      添加只读外部日历连接器
                    </h3>
                    <GlassBadge tone="info" className="text-[10px]">
                      仅支持只读 ICS 订阅
                    </GlassBadge>
                  </div>

                  {/* Provider Selector */}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {CONNECTOR_OPTIONS.map((opt) => {
                      const active = connectorProvider === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setConnectorProvider(opt.id);
                            setConnectorFormError(null);
                          }}
                          className={[
                            "rounded-xl border px-3 py-2.5 text-left transition-all",
                            active
                              ? "border-sky-300/60 bg-sky-400/22 text-white shadow-sm"
                              : "border-white/12 bg-white/[0.05] text-white/75 hover:border-white/25 hover:bg-white/[0.10]",
                          ].join(" ")}
                        >
                          <div className="text-xs font-semibold leading-snug">
                            {opt.shortTitle}
                          </div>
                          <div className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-white/60">
                            {opt.title}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Dynamic Provider Privacy & Setup Hint */}
                  <div className="rounded-xl border border-white/10 bg-white/[0.05] px-3 py-2.5 text-[11px] leading-relaxed text-white/75">
                    <strong className="text-sky-200">
                      {activeConnectorMeta.title}：
                    </strong>
                    {activeConnectorMeta.guide}
                  </div>

                  <form
                    noValidate
                    onSubmit={(e) => void handleAddConnectorSubmit(e)}
                    className="space-y-3"
                  >
                    {connectorFormError && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400/35 bg-rose-500/18 px-3 py-2 text-xs text-rose-100">
                        <div className="flex items-center gap-2">
                          <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" />
                          <span>{connectorFormError}</span>
                        </div>
                        {/^webcals?:\/\//i.test(connectorUrl.trim()) && (
                          <button
                            type="button"
                            onClick={() => {
                              setConnectorUrl((prev) =>
                                prev.trim().replace(/^webcals?:\/\//i, "https://")
                              );
                              setConnectorFormError(null);
                            }}
                            className="rounded-lg border border-sky-300/40 bg-sky-400/20 px-2 py-1 text-[11px] font-medium text-sky-100 transition-colors hover:bg-sky-400/30"
                          >
                            自动转为 https://
                          </button>
                        )}
                      </div>
                    )}

                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-white/85">
                        连接器名称 <span className="text-rose-300">*</span>
                      </span>
                      <input
                        type="text"
                        required
                        value={connectorName}
                        onChange={(e) => setConnectorName(e.target.value)}
                        placeholder={activeConnectorMeta.placeholderName}
                        className="glass-input w-full px-3 py-2 text-xs"
                      />
                    </label>

                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-white/85">
                        只读 ICS 订阅链接（HTTPS）
                      </span>
                      <input
                        type="text"
                        inputMode="url"
                        value={connectorUrl}
                        onChange={(e) => setConnectorUrl(e.target.value)}
                        placeholder={activeConnectorMeta.placeholderUrl}
                        className="glass-input w-full px-3 py-2 text-xs"
                      />
                      <span className="block text-[11px] text-white/50">
                        留空将以「未配置」状态保存；填入有效 https:// 链接后即可立即同步。
                      </span>
                    </label>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-200/90">
                        <Lock className="h-3.5 w-3.5 shrink-0" />
                        Weather 永不申请日历写入权限
                      </span>
                      <GlassButton
                        type="submit"
                        variant="primary"
                        size="sm"
                        loading={connectorAdding}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>添加只读连接器</span>
                      </GlassButton>
                    </div>
                  </form>
                </div>
              </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default CalendarPage;
