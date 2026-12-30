import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  Bell,
  BellOff,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Globe2,
  History,
  Info,
  Layers,
  MapPin,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
} from "lucide-react";
import {
  EmptyState,
  ErrorState,
  GlassBadge,
  GlassButton,
  GlassCard,
  GlassToggle,
  LoadingState,
} from "@/components/GlassPrimitives";
import { weatherIpc } from "@/services/ipc";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type { AlertSeverity, WeatherAlert } from "@/types/weather";
import { formatUpdatedTime } from "@/utils/units";

const SEVERITY_OPTIONS: Array<{
  value: AlertSeverity;
  labelZh: string;
  shortDesc: string;
  activeClass: string;
  dotClass: string;
}> = [
  {
    value: "Extreme",
    labelZh: "极端",
    shortDesc: "Extreme",
    activeClass: "border-rose-400/55 bg-rose-500/30 text-rose-100 shadow-sm",
    dotClass: "bg-rose-400",
  },
  {
    value: "Severe",
    labelZh: "严重",
    shortDesc: "Severe",
    activeClass: "border-orange-400/55 bg-orange-500/30 text-orange-100 shadow-sm",
    dotClass: "bg-orange-400",
  },
  {
    value: "Moderate",
    labelZh: "中等",
    shortDesc: "Moderate",
    activeClass: "border-amber-300/55 bg-amber-400/25 text-amber-100 shadow-sm",
    dotClass: "bg-amber-400",
  },
  {
    value: "Minor",
    labelZh: "轻微",
    shortDesc: "Minor",
    activeClass: "border-sky-300/55 bg-sky-400/25 text-sky-100 shadow-sm",
    dotClass: "bg-sky-400",
  },
];

const SEVERITY_RANK: Record<string, number> = {
  Extreme: 0,
  Severe: 1,
  Moderate: 2,
  Minor: 3,
  Unknown: 4,
};

interface SeverityStyle {
  labelZh: string;
  cardBorder: string;
  cardBg: string;
  accentBar: string;
  badgeClass: string;
  iconColor: string;
  Icon: React.ComponentType<{ className?: string }>;
}

function getSeverityStyle(severity: string): SeverityStyle {
  switch (severity) {
    case "Extreme":
      return {
        labelZh: "极端预警 · Extreme",
        cardBorder: "border-rose-400/50",
        cardBg: "bg-gradient-to-br from-rose-950/55 via-rose-900/25 to-slate-950/40",
        accentBar: "bg-rose-500",
        badgeClass: "border-rose-400/50 bg-rose-500/30 text-rose-100",
        iconColor: "text-rose-300",
        Icon: AlertOctagon,
      };
    case "Severe":
      return {
        labelZh: "严重预警 · Severe",
        cardBorder: "border-orange-400/45",
        cardBg: "bg-gradient-to-br from-orange-950/50 via-orange-900/22 to-slate-950/40",
        accentBar: "bg-orange-500",
        badgeClass: "border-orange-400/45 bg-orange-500/28 text-orange-100",
        iconColor: "text-orange-300",
        Icon: ShieldAlert,
      };
    case "Moderate":
      return {
        labelZh: "中等预警 · Moderate",
        cardBorder: "border-amber-300/45",
        cardBg: "bg-gradient-to-br from-amber-950/42 via-amber-900/18 to-slate-950/40",
        accentBar: "bg-amber-400",
        badgeClass: "border-amber-300/45 bg-amber-400/22 text-amber-100",
        iconColor: "text-amber-300",
        Icon: AlertTriangle,
      };
    case "Minor":
      return {
        labelZh: "轻微预警 · Minor",
        cardBorder: "border-sky-300/40",
        cardBg: "bg-gradient-to-br from-sky-950/45 via-sky-900/18 to-slate-950/40",
        accentBar: "bg-sky-400",
        badgeClass: "border-sky-300/45 bg-sky-400/22 text-sky-100",
        iconColor: "text-sky-300",
        Icon: Info,
      };
    default:
      return {
        labelZh: "气象提示 · Unknown",
        cardBorder: "border-white/20",
        cardBg: "bg-white/[0.08]",
        accentBar: "bg-slate-400",
        badgeClass: "border-white/20 bg-white/15 text-white/85",
        iconColor: "text-slate-300",
        Icon: Info,
      };
  }
}

function formatAlertTimestamp(
  iso: string | null | undefined,
  timezone?: string
): string | null {
  if (!iso) return null;
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    return new Intl.DateTimeFormat("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: timezone && timezone !== "auto" ? timezone : undefined,
    }).format(dt);
  } catch {
    return iso;
  }
}

const LIVE_PROVIDER_DIRECTORY: Array<{
  id: string;
  label: string;
  coverage: string;
}> = [
  { id: "cma", label: "中国气象局 CMA", coverage: "中国内地实时预警 (NMC)" },
  { id: "nws", label: "美国国家气象局 NWS", coverage: "美国本土及海外领地" },
  {
    id: "meteoalarm",
    label: "欧洲气象预警网 MeteoAlarm",
    coverage: "覆盖 35+ 欧洲国家 CAP 1.2",
  },
  { id: "jma", label: "日本气象厅 JMA", coverage: "日本全国 47 个都道府县" },
];

interface DemoAlertCityPreset {
  key: string;
  providerBadge: string;
  name: string;
  localName: string;
  country: string;
  countryCode: string;
  admin1: string;
  latitude: number;
  longitude: number;
  timezone: string;
}

const DEMO_ALERT_CITIES: DemoAlertCityPreset[] = [
  {
    key: "cma",
    providerBadge: "CMA",
    name: "Beijing",
    localName: "北京",
    country: "中国",
    countryCode: "CN",
    admin1: "Beijing",
    latitude: 39.9042,
    longitude: 116.4074,
    timezone: "Asia/Shanghai",
  },
  {
    key: "nws",
    providerBadge: "NWS",
    name: "New York",
    localName: "纽约",
    country: "United States",
    countryCode: "US",
    admin1: "New York",
    latitude: 40.7128,
    longitude: -74.006,
    timezone: "America/New_York",
  },
  {
    key: "meteoalarm",
    providerBadge: "MeteoAlarm",
    name: "Berlin",
    localName: "柏林",
    country: "Germany",
    countryCode: "DE",
    admin1: "Berlin",
    latitude: 52.52,
    longitude: 13.405,
    timezone: "Europe/Berlin",
  },
  {
    key: "jma",
    providerBadge: "JMA",
    name: "Tokyo",
    localName: "东京",
    country: "Japan",
    countryCode: "JP",
    admin1: "Tokyo",
    latitude: 35.6762,
    longitude: 139.6503,
    timezone: "Asia/Tokyo",
  },
];

function resolveAlertProviderLabel(provider?: string): string {
  const normalized = (provider ?? "").trim();
  const lower = normalized.toLowerCase();
  if (
    lower === "cma" ||
    lower.includes("cma") ||
    lower.includes("nmc") ||
    normalized.includes("中国气象局") ||
    normalized.includes("中央气象台")
  ) {
    return "中国气象局 CMA";
  }
  if (
    lower === "nws" ||
    lower.includes("nws") ||
    lower.includes("national weather service") ||
    normalized.includes("美国国家气象局")
  ) {
    return "美国国家气象局 NWS";
  }
  if (
    lower === "meteoalarm" ||
    lower.includes("meteoalarm") ||
    normalized.includes("欧洲气象预警")
  ) {
    return "欧洲气象预警网 MeteoAlarm";
  }
  if (
    lower === "jma" ||
    lower.includes("jma") ||
    normalized.includes("日本气象厅")
  ) {
    return "日本气象厅 JMA";
  }
  return normalized || "官方气象预警源";
}

function resolveProviderBadgeLabel(
  supported: boolean,
  providerName?: string
): string {
  if (!supported) {
    return "当前地区暂不支持";
  }
  return resolveAlertProviderLabel(providerName);
}

interface AlertCardItemProps {
  alert: WeatherAlert;
  timezone: string;
  isResolved?: boolean;
  defaultExpanded?: boolean;
  onOpenSource: (url: string) => void;
}

const AlertCardItem: React.FC<AlertCardItemProps> = ({
  alert,
  timezone,
  isResolved = false,
  defaultExpanded = false,
  onOpenSource,
}) => {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const style = getSeverityStyle(alert.severity);
  const SeverityIcon = style.Icon;

  const timeEntries = useMemo(() => {
    const list: Array<{ label: string; value: string }> = [];
    const eff = formatAlertTimestamp(alert.effectiveAt, timezone);
    const onset = formatAlertTimestamp(alert.onsetAt, timezone);
    const exp = formatAlertTimestamp(alert.expiresAt, timezone);
    const ends = formatAlertTimestamp(alert.endsAt, timezone);

    if (eff) list.push({ label: "生效时间", value: eff });
    if (onset && onset !== eff) list.push({ label: "预计开始", value: onset });
    if (exp) list.push({ label: "过期时间", value: exp });
    if (ends && ends !== exp) list.push({ label: "预计结束", value: ends });
    return list;
  }, [alert.effectiveAt, alert.onsetAt, alert.expiresAt, alert.endsAt, timezone]);

  const notifiedTime = useMemo(
    () => formatAlertTimestamp(alert.notifiedAt, timezone),
    [alert.notifiedAt, timezone]
  );

  const hasDetails = Boolean(
    (alert.description && alert.description.trim().length > 0) ||
      (alert.instruction && alert.instruction.trim().length > 0)
  );

  return (
    <div
      className={[
        "relative overflow-hidden rounded-2xl border backdrop-blur-xl transition-all duration-200",
        isResolved
          ? "border-white/12 bg-white/[0.05] opacity-85"
          : `${style.cardBorder} ${style.cardBg} shadow-[0_12px_32px_rgba(0,0,0,0.28)]`,
      ].join(" ")}
    >
      {/* Left Severity Accent Bar */}
      <div
        className={`absolute inset-y-0 left-0 w-1.5 ${
          isResolved ? "bg-slate-400/50" : style.accentBar
        }`}
        aria-hidden="true"
      />

      <div className="py-4 pl-5 pr-4">
        {/* Top Meta Row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                isResolved
                  ? "border-white/15 bg-white/10 text-white/70"
                  : style.badgeClass
              }`}
            >
              <SeverityIcon className="h-3.5 w-3.5 shrink-0" />
              <span>{style.labelZh}</span>
            </span>

            {isResolved && (
              <GlassBadge tone="default" className="text-white/70">
                已解除
              </GlassBadge>
            )}

            {alert.urgency && alert.urgency !== "Unknown" && (
              <span className="rounded-full border border-white/12 bg-white/[0.08] px-2 py-0.5 text-[10.5px] text-white/72">
                紧迫度: {alert.urgency}
              </span>
            )}

            {alert.certainty && alert.certainty !== "Unknown" && (
              <span className="rounded-full border border-white/12 bg-white/[0.08] px-2 py-0.5 text-[10.5px] text-white/72">
                确定性: {alert.certainty}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {alert.notifiedAt ? (
              <GlassBadge
                tone="success"
                className="tabular-nums"
              >
                <Bell className="h-3 w-3" />
                <span>
                  {notifiedTime ? `已推送通知 · ${notifiedTime}` : "已推送通知"}
                </span>
              </GlassBadge>
            ) : (
              <GlassBadge tone="default" className="text-white/60">
                <BellOff className="h-3 w-3" />
                <span>未触发推送</span>
              </GlassBadge>
            )}

            {alert.sourceUrl && (
              <button
                type="button"
                onClick={() => onOpenSource(alert.sourceUrl!)}
                className="inline-flex items-center gap-1 rounded-full border border-sky-300/30 bg-sky-400/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-100 transition-colors hover:bg-sky-400/28"
              >
                <span>官方来源</span>
                <ExternalLink className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        {/* Event Title & Headline */}
        <div className="mt-3 space-y-1">
          <h3 className="text-base font-semibold tracking-tight text-white">
            {alert.event}
          </h3>
          {alert.headline && alert.headline !== alert.event && (
            <p className="text-[13px] leading-relaxed text-white/85">
              {alert.headline}
            </p>
          )}
        </div>

        {/* Affected Area */}
        {alert.areaDesc && (
          <div className="mt-2.5 flex items-start gap-1.5 text-xs text-white/72">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-white/55" />
            <span className="leading-relaxed">{alert.areaDesc}</span>
          </div>
        )}

        {/* Timestamps Strip */}
        {timeEntries.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {timeEntries.map((item) => (
              <div
                key={item.label}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-black/22 px-2.5 py-1 text-[11px] tabular-nums"
              >
                <Clock className="h-3 w-3 text-white/50" />
                <span className="text-white/58">{item.label}</span>
                <span className="font-medium text-white/90">{item.value}</span>
              </div>
            ))}
          </div>
        )}

        {/* Expandable Description & Instruction */}
        {hasDetails && (
          <div className="mt-3 border-t border-white/10 pt-2.5">
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-sky-200 transition-colors hover:bg-white/10 hover:text-white"
            >
              {expanded ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  <span>收起详细预警内容与防护建议</span>
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  <span>展开详细预警说明与防护建议</span>
                </>
              )}
            </button>

            {expanded && (
              <div className="mt-2.5 space-y-3">
                {alert.description && alert.description.trim().length > 0 && (
                  <div className="rounded-xl border border-white/10 bg-black/25 p-3">
                    <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-white/55">
                      预警详情 (Description)
                    </div>
                    <p className="whitespace-pre-line text-xs leading-relaxed text-white/84">
                      {alert.description.trim()}
                    </p>
                  </div>
                )}

                {alert.instruction && alert.instruction.trim().length > 0 && (
                  <div className="rounded-xl border border-amber-300/30 bg-amber-500/12 p-3">
                    <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-200">
                      <ShieldAlert className="h-3.5 w-3.5" />
                      <span>官方防护建议 (Instruction)</span>
                    </div>
                    <p className="whitespace-pre-line text-xs leading-relaxed text-amber-50/92">
                      {alert.instruction.trim()}
                    </p>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-white/48 tabular-nums">
                  <span>
                    来源标识: {resolveAlertProviderLabel(alert.provider)} (
                    {alert.provider})
                  </span>
                  <span>
                    同步时间:{" "}
                    {formatAlertTimestamp(alert.fetchedAt, timezone) ??
                      alert.fetchedAt}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export const AlertsPage: React.FC = () => {
  const isTauri = useWeatherStore((s) => s.isTauri);
  const cities = useWeatherStore((s) => s.cities);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const alertsByCity = useWeatherStore((s) => s.alertsByCity);
  const alertsLoading = useWeatherStore((s) => s.alertsLoading);
  const alertsError = useWeatherStore((s) => s.alertsError);
  const settings = useWeatherStore((s) => s.settings);

  const fetchAlerts = useWeatherStore((s) => s.fetchAlerts);
  const updateSettings = useWeatherStore((s) => s.updateSettings);
  const addCity = useWeatherStore((s) => s.addCity);
  const selectCity = useWeatherStore((s) => s.selectCity);
  const setActiveTab = useWeatherStore((s) => s.setActiveTab);
  const showToast = useWeatherStore((s) => s.showToast);

  const [addingDemoKey, setAddingDemoKey] = useState<string | null>(null);
  const [resolvedExpanded, setResolvedExpanded] = useState(false);

  const activeCity = useMemo(
    () => cities.find((c) => c.id === activeCityId) ?? null,
    [cities, activeCityId]
  );

  const alertsResp =
    activeCityId !== null ? alertsByCity[activeCityId] : undefined;
  const isLoading =
    activeCityId !== null ? Boolean(alertsLoading[activeCityId]) : false;
  const errorMessage =
    activeCityId !== null ? (alertsError[activeCityId] ?? null) : null;

  // Auto-load alerts when entering AlertsPage or switching cities if not cached yet
  useEffect(() => {
    if (
      activeCityId !== null &&
      isTauri &&
      !alertsResp &&
      !isLoading &&
      !errorMessage
    ) {
      void fetchAlerts(activeCityId, false);
    }
  }, [activeCityId, isTauri, alertsResp, isLoading, errorMessage, fetchAlerts]);

  const sortedActiveAlerts = useMemo(() => {
    if (!alertsResp?.activeAlerts) return [];
    return [...alertsResp.activeAlerts].sort((a, b) => {
      const rankA = SEVERITY_RANK[a.severity] ?? 99;
      const rankB = SEVERITY_RANK[b.severity] ?? 99;
      if (rankA !== rankB) return rankA - rankB;
      return (b.effectiveAt ?? b.fetchedAt).localeCompare(
        a.effectiveAt ?? a.fetchedAt
      );
    });
  }, [alertsResp?.activeAlerts]);

  const sortedResolvedAlerts = useMemo(() => {
    if (!alertsResp?.resolvedAlerts) return [];
    return [...alertsResp.resolvedAlerts].sort((a, b) =>
      (b.endsAt ?? b.expiresAt ?? b.fetchedAt).localeCompare(
        a.endsAt ?? a.expiresAt ?? a.fetchedAt
      )
    );
  }, [alertsResp?.resolvedAlerts]);

  const findExistingDemoCity = useCallback(
    (preset: DemoAlertCityPreset) =>
      cities.find(
        (c) =>
          c.countryCode.toUpperCase() === preset.countryCode &&
          Math.abs(c.latitude - preset.latitude) < 0.25 &&
          Math.abs(c.longitude - preset.longitude) < 0.25
      ) ?? null,
    [cities]
  );

  const handleRefresh = useCallback(() => {
    if (activeCityId === null) return;
    if (!isTauri) {
      showToast("实时预警刷新需要在 Windows 桌面客户端中运行", "info");
      return;
    }
    void fetchAlerts(activeCityId, true);
  }, [activeCityId, isTauri, fetchAlerts, showToast]);

  const handleOpenSource = useCallback(
    async (url: string) => {
      if (!url) return;
      try {
        if (isTauri) {
          await weatherIpc.openExternalUrl(url);
        } else {
          window.open(url, "_blank", "noopener,noreferrer");
        }
      } catch {
        showToast("无法打开官方预警来源链接，请检查默认浏览器设置", "error");
      }
    },
    [isTauri, showToast]
  );

  const handleAddOrSwitchDemoCity = useCallback(
    async (preset: DemoAlertCityPreset) => {
      if (!isTauri) {
        showToast(
          `添加城市并拉取实时 ${preset.providerBadge} 气象预警需要在桌面客户端运行`,
          "warning"
        );
        return;
      }
      setAddingDemoKey(preset.key);
      try {
        const existing = findExistingDemoCity(preset);
        if (existing) {
          await selectCity(existing.id);
          await fetchAlerts(existing.id, true);
          showToast(
            `已切换到${preset.localName}，正在展示实时 ${preset.providerBadge} 官方气象预警`,
            "success"
          );
        } else {
          await addCity({
            name: preset.name,
            localName: preset.localName,
            country: preset.country,
            countryCode: preset.countryCode,
            admin1: preset.admin1,
            latitude: preset.latitude,
            longitude: preset.longitude,
            timezone: preset.timezone,
            isDefault: false,
            isAutoLocated: false,
          });
        }
      } finally {
        setAddingDemoKey(null);
      }
    },
    [
      isTauri,
      findExistingDemoCity,
      selectCity,
      fetchAlerts,
      addCity,
      showToast,
    ]
  );

  if (!activeCity) {
    return (
      <div className="mx-auto max-w-4xl py-6">
        <EmptyState
          title="尚未选择监测城市"
          description="请先在城市管理中添加或选择一个城市，以查看该地区的官方实时气象预警与通知配置。"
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
  const isSupported = alertsResp?.supported ?? false;
  const providerLabel = alertsResp
    ? resolveProviderBadgeLabel(alertsResp.supported, alertsResp.providerName)
    : isLoading
      ? "正在检测预警源..."
      : "待同步预警源";

  return (
    <div className="mx-auto max-w-5xl space-y-4 pb-6">
      {/* Header & Quick Notification Controls */}
      <GlassCard elevated className="space-y-4 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl border border-white/20 bg-gradient-to-br from-rose-500/35 via-amber-500/25 to-sky-500/25 shadow-inner">
                <ShieldAlert className="h-[18px] w-[18px] text-amber-200" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="truncate text-lg font-semibold tracking-tight text-white">
                    气象预警中心
                  </h1>
                  <span className="text-sm font-medium text-white/75">
                    · {cityDisplayName}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-white/58">
                  {citySubLabel && <span>{citySubLabel}</span>}
                  {alertsResp?.fetchedAt && (
                    <span className="tabular-nums">
                      · 更新于{" "}
                      {formatUpdatedTime(
                        alertsResp.fetchedAt,
                        activeCity.timezone
                      )}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <GlassBadge
              tone={
                alertsResp
                  ? isSupported
                    ? "info"
                    : "warning"
                  : "default"
              }
              className="px-3 py-1 text-xs"
            >
              <Globe2 className="h-3.5 w-3.5" />
              <span>{providerLabel}</span>
            </GlassBadge>

            <GlassButton
              size="sm"
              variant="default"
              loading={isLoading}
              onClick={handleRefresh}
              title="手动刷新官方气象预警"
            >
              {!isLoading && <RefreshCw className="h-3.5 w-3.5" />}
              <span>手动刷新</span>
            </GlassButton>
          </div>
        </div>

        {/* Notification Toggle & Minimum Severity Controls */}
        <div className="flex flex-col gap-3 rounded-2xl border border-white/12 bg-black/20 p-3.5 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${
                settings.notificationsEnabled
                  ? "border-emerald-300/35 bg-emerald-400/20 text-emerald-200"
                  : "border-white/15 bg-white/10 text-white/50"
              }`}
            >
              {settings.notificationsEnabled ? (
                <Bell className="h-4 w-4" />
              ) : (
                <BellOff className="h-4 w-4" />
              )}
            </div>
            <GlassToggle
              checked={settings.notificationsEnabled}
              onChange={(checked) =>
                void updateSettings({ notificationsEnabled: checked })
              }
              label="桌面预警通知推送"
              description="新增符合等级阈值且未推送过的预警时发送 Windows 系统通知"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 md:justify-end">
            <span className="text-xs font-medium text-white/65">
              最低推送等级
            </span>
            <div
              role="radiogroup"
              aria-label="最低通知严重等级"
              className={`inline-flex flex-wrap items-center gap-1 rounded-xl border border-white/12 bg-white/[0.06] p-1 transition-opacity ${
                settings.notificationsEnabled ? "opacity-100" : "opacity-55"
              }`}
            >
              {SEVERITY_OPTIONS.map((opt) => {
                const isSelected = settings.alertMinSeverity === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() =>
                      void updateSettings({ alertMinSeverity: opt.value })
                    }
                    className={[
                      "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-all",
                      isSelected
                        ? opt.activeClass
                        : "border-transparent text-white/68 hover:bg-white/10 hover:text-white",
                    ].join(" ")}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${opt.dotClass}`}
                    />
                    <span>{opt.labelZh}</span>
                    <span className="hidden text-[10px] opacity-75 sm:inline">
                      {opt.shortDesc}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </GlassCard>

      {/* Non-destructive error banner when cached response exists */}
      {errorMessage && alertsResp && (
        <ErrorState
          compact
          title="预警同步遇到问题（当前展示上次缓存结果）"
          message={errorMessage}
          onRetry={handleRefresh}
        />
      )}

      {/* Main Content Area */}
      {isLoading && !alertsResp ? (
        <LoadingState message={`正在查询 ${cityDisplayName} 的实时官方气象预警...`} />
      ) : errorMessage && !alertsResp ? (
        <ErrorState
          title="无法获取气象预警数据"
          message={errorMessage}
          onRetry={handleRefresh}
        />
      ) : !alertsResp ? (
        <EmptyState
          title="暂未获取预警数据"
          description="点击右上角「手动刷新」从官方气象预警源同步最新数据。"
          action={
            <GlassButton size="sm" variant="primary" onClick={handleRefresh}>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>立即同步预警</span>
            </GlassButton>
          }
        />
      ) : !alertsResp.supported ? (
        /* Honest Unsupported Region Notice Card */
        <GlassCard elevated className="space-y-4 p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-amber-300/35 bg-amber-400/18 text-amber-200 shadow-[0_8px_24px_rgba(251,191,36,0.16)]">
              <ShieldOff className="h-6 w-6" />
            </div>

            <div className="min-w-0 flex-1 space-y-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold text-white">
                    当前地区暂不支持实时官方气象预警
                  </h2>
                  <GlassBadge tone="warning">无内置官方源</GlassBadge>
                </div>
                <p className="text-xs leading-relaxed text-white/78">
                  {alertsResp.coverageNotice ||
                    `当前城市（${cityDisplayName}）暂未覆盖在免费公开的官方实时气象预警接口范围内。本软件坚持仅展示来自权威官方气象机构的真实预警数据，绝不伪造、猜测或模拟任何虚假告警。`}
                </p>
              </div>

              {/* Unified WeatherAlertProvider Architecture Note */}
              <div className="rounded-2xl border border-white/12 bg-black/22 p-3.5 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-sky-200">
                  <Layers className="h-4 w-4 shrink-0" />
                  <span>已接入的 4 大官方实时预警源 & 统一扩展架构</span>
                </div>
                <p className="text-xs leading-relaxed text-white/70">
                  后端通过统一的{" "}
                  <code className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-sky-200">
                    WeatherAlertProvider
                  </code>{" "}
                  接口解耦区域预警源、SQLite{" "}
                  <code className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-sky-200">
                    weather_alerts
                  </code>{" "}
                  去重持久化与桌面通知管线。当前 Weather v2.0.0 已内置以下 4
                  大权威官方实时预警数据源，并支持继续扩展更多国家/地区适配器：
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {LIVE_PROVIDER_DIRECTORY.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.05] px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="font-medium text-white/90">
                        {item.label}
                      </span>
                      <span className="text-white/58">{item.coverage}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* One-Click Experience Live Official Providers */}
              <div className="space-y-2.5 rounded-2xl border border-sky-300/25 bg-sky-400/12 p-3.5">
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-white">
                    一键切换或添加已覆盖城市，立即体验实时官方气象预警
                  </div>
                  <div className="text-[11px] text-white/68">
                    支持中国气象局 CMA、美国国家气象局 NWS、欧洲 MeteoAlarm 与日本气象厅 JMA 实时数据拉取：
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {DEMO_ALERT_CITIES.map((preset) => {
                    const existing = findExistingDemoCity(preset);
                    return (
                      <GlassButton
                        key={preset.key}
                        variant={preset.key === "cma" ? "primary" : "default"}
                        size="sm"
                        loading={addingDemoKey === preset.key}
                        disabled={addingDemoKey !== null && addingDemoKey !== preset.key}
                        onClick={() => void handleAddOrSwitchDemoCity(preset)}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>
                          {existing
                            ? `切换到${preset.localName} (${preset.providerBadge})`
                            : `添加${preset.localName} (${preset.providerBadge})`}
                        </span>
                      </GlassButton>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </GlassCard>
      ) : (
        /* Supported Region: Active Alerts + Collapsible Resolved Alerts */
        <div className="space-y-4">
          {/* Coverage & Status Summary Strip */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <GlassCard className="p-3.5">
              <div className="text-xs text-white/60">当前生效预警</div>
              <div className="mt-1 flex items-baseline gap-2 tabular-nums">
                <span
                  className={`text-2xl font-bold ${
                    sortedActiveAlerts.length > 0
                      ? "text-rose-300"
                      : "text-emerald-300"
                  }`}
                >
                  {sortedActiveAlerts.length}
                </span>
                <span className="text-xs text-white/60">条</span>
              </div>
            </GlassCard>

            <GlassCard className="p-3.5">
              <div className="text-xs text-white/60">历史已解除记录</div>
              <div className="mt-1 flex items-baseline gap-2 tabular-nums">
                <span className="text-2xl font-bold text-white/90">
                  {sortedResolvedAlerts.length}
                </span>
                <span className="text-xs text-white/60">条</span>
              </div>
            </GlassCard>

            <GlassCard className="p-3.5">
              <div className="text-xs text-white/60">预警数据来源</div>
              <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-sky-200">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300" />
                <span className="truncate">{providerLabel}</span>
              </div>
              {alertsResp.coverageNotice && (
                <p className="mt-0.5 truncate text-[11px] text-white/55">
                  {alertsResp.coverageNotice}
                </p>
              )}
            </GlassCard>
          </div>

          {/* Active Alerts Section */}
          {sortedActiveAlerts.length === 0 ? (
            <GlassCard
              elevated
              className="border-emerald-400/35 bg-gradient-to-br from-emerald-950/45 via-emerald-900/18 to-slate-950/35 p-7 text-center"
            >
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-emerald-300/35 bg-emerald-400/20 text-emerald-200 shadow-[0_0_28px_rgba(52,211,153,0.24)]">
                <ShieldCheck className="h-7 w-7" />
              </div>
              <h2 className="mt-3.5 text-base font-semibold text-emerald-50">
                当前无生效气象预警
              </h2>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-emerald-100/72">
                {providerLabel} 目前未对 {cityDisplayName} 发布生效中的灾害性天气预警。
                系统将按照自动刷新周期持续监测，一旦出现新的官方预警将第一时间更新并按您的等级设定推送通知。
              </p>
            </GlassCard>
          ) : (
            <section className="space-y-3" aria-label="当前生效气象预警">
              <div className="flex items-center justify-between px-1">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-white/95">
                  <AlertTriangle className="h-4 w-4 text-amber-300" />
                  <span>生效中的官方预警</span>
                  <GlassBadge tone="danger" className="tabular-nums">
                    {sortedActiveAlerts.length}
                  </GlassBadge>
                </h2>
                <span className="text-[11px] text-white/55">
                  按严重等级优先排序
                </span>
              </div>

              <div className="space-y-3">
                {sortedActiveAlerts.map((alert, index) => (
                  <AlertCardItem
                    key={alert.alertUid || alert.id}
                    alert={alert}
                    timezone={activeCity.timezone}
                    defaultExpanded={index === 0 && sortedActiveAlerts.length === 1}
                    onOpenSource={(url) => void handleOpenSource(url)}
                  />
                ))}
              </div>
            </section>
          )}

          {/* Collapsible Resolved Alerts History */}
          <GlassCard className="p-0 overflow-hidden">
            <button
              type="button"
              onClick={() => setResolvedExpanded((prev) => !prev)}
              aria-expanded={resolvedExpanded}
              className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-white/[0.06]"
            >
              <div className="flex items-center gap-2.5">
                <History className="h-4 w-4 text-white/65" />
                <span className="text-sm font-medium text-white/90">
                  已解除的预警
                </span>
                <GlassBadge tone="default" className="tabular-nums">
                  {sortedResolvedAlerts.length}
                </GlassBadge>
              </div>
              <div className="flex items-center gap-1.5 text-xs text-white/60">
                <span>{resolvedExpanded ? "收起记录" : "展开查看"}</span>
                {resolvedExpanded ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </div>
            </button>

            {resolvedExpanded && (
              <div className="border-t border-white/10 p-4">
                {sortedResolvedAlerts.length === 0 ? (
                  <div className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-5 text-center text-xs text-white/58">
                    本机 SQLite 暂未记录该城市的历史已解除预警。当某条生效预警过期或被官方取消后，将自动归档至此列表以便回溯。
                  </div>
                ) : (
                  <div className="space-y-3">
                    {sortedResolvedAlerts.map((alert) => (
                      <AlertCardItem
                        key={`resolved-${alert.alertUid || alert.id}`}
                        alert={alert}
                        timezone={activeCity.timezone}
                        isResolved
                        onOpenSource={(url) => void handleOpenSource(url)}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </GlassCard>
        </div>
      )}
    </div>
  );
};

export default AlertsPage;
