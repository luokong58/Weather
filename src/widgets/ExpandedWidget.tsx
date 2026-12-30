import { useEffect, useMemo, useRef, useState } from "react";
import type React from "react";
import {
  Activity,
  AlertTriangle,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  CloudSun,
  Droplets,
  Gauge,
  GripHorizontal,
  History,
  Lock,
  MapPin,
  Maximize2,
  Minimize2,
  Navigation,
  Pin,
  PinOff,
  Plus,
  Radar,
  RefreshCw,
  Settings,
  Sparkles,
  Sun,
  Unlock,
  Wind,
  X,
} from "lucide-react";
import { WeatherIcon } from "@/animations/WeatherIcon";
import { DailyRangeBar } from "@/charts/DailyRangeBar";
import {
  ErrorState,
  GlassBadge,
  GlassButton,
  GlassCard,
  LoadingState,
} from "@/components/GlassPrimitives";
import {
  startWindowResize,
  useDirectDragHandle,
} from "@/hooks/useWindowInteraction";
import { isTauriRuntime, weatherIpc } from "@/services/ipc";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type { DetailTab, HourlyForecastPoint } from "@/types/weather";
import {
  formatCityDayLabel,
  formatCityHour,
  formatPressure,
  formatTemperature,
  formatUpdatedTime,
  formatVisibility,
  formatWindDirection,
  formatWindSpeed,
  getAqiCategory,
  getUvCategory,
} from "@/utils/units";
import { getWmoInfo } from "@/utils/wmo";

export interface ExpandedWidgetProps {
  onContextMenu: (e: React.MouseEvent) => void;
}

const QUICK_NAV_ITEMS: Array<{
  tab: DetailTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { tab: "forecast", label: "预报", icon: CalendarDays },
  { tab: "radar", label: "雷达", icon: Radar },
  { tab: "alerts", label: "预警", icon: AlertTriangle },
  { tab: "history", label: "历史", icon: History },
  { tab: "ai", label: "AI助手", icon: Sparkles },
  { tab: "settings", label: "设置", icon: Settings },
];

function selectNext24Hours(
  hourly: HourlyForecastPoint[],
  currentTime: string
): HourlyForecastPoint[] {
  if (hourly.length === 0) return [];
  const currentPrefix = currentTime.slice(0, 13);
  const startIdx = hourly.findIndex(
    (pt) => pt.time.slice(0, 13) >= currentPrefix
  );
  const resolvedStart = startIdx >= 0 ? startIdx : 0;
  return hourly.slice(resolvedStart, resolvedStart + 24);
}

function estimateDewPointC(
  tempC: number,
  relativeHumidity: number
): number | null {
  if (
    !Number.isFinite(tempC) ||
    !Number.isFinite(relativeHumidity) ||
    relativeHumidity <= 0
  ) {
    return null;
  }
  const rh = Math.min(100, Math.max(1, relativeHumidity));
  const a = 17.27;
  const b = 237.7;
  const alpha = (a * tempC) / (b + tempC) + Math.log(rh / 100);
  return (b * alpha) / (a - alpha);
}

function getAlertToneClasses(severity: string): string {
  switch (severity) {
    case "Extreme":
    case "Severe":
      return "border-rose-400/45 bg-rose-500/22 text-rose-50 hover:bg-rose-500/30";
    case "Moderate":
      return "border-amber-300/45 bg-amber-500/22 text-amber-50 hover:bg-amber-500/30";
    default:
      return "border-sky-300/40 bg-sky-500/20 text-sky-50 hover:bg-sky-500/28";
  }
}

export function ExpandedWidget({ onContextMenu }: ExpandedWidgetProps) {
  const cities = useWeatherStore((s) => s.cities);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const settings = useWeatherStore((s) => s.settings);
  const windowVisible = useWeatherStore((s) => s.windowVisible);
  const weatherByCity = useWeatherStore((s) => s.weatherByCity);
  const weatherLoading = useWeatherStore((s) => s.weatherLoading);
  const weatherError = useWeatherStore((s) => s.weatherError);
  const alertsByCity = useWeatherStore((s) => s.alertsByCity);

  const setWindowMode = useWeatherStore((s) => s.setWindowMode);
  const selectCity = useWeatherStore((s) => s.selectCity);
  const refreshActiveCity = useWeatherStore((s) => s.refreshActiveCity);
  const fetchWeather = useWeatherStore((s) => s.fetchWeather);
  const updateSettings = useWeatherStore((s) => s.updateSettings);
  const detectAndAddLocation = useWeatherStore((s) => s.detectAndAddLocation);
  const showToast = useWeatherStore((s) => s.showToast);

  const [cityMenuOpen, setCityMenuOpen] = useState(false);
  const cityDropdownRef = useRef<HTMLDivElement | null>(null);

  const dragHandle = useDirectDragHandle(settings.positionLocked);

  useEffect(() => {
    if (!cityMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        cityDropdownRef.current &&
        e.target instanceof Node &&
        !cityDropdownRef.current.contains(e.target)
      ) {
        setCityMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setCityMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [cityMenuOpen]);

  const activeCity = useMemo(
    () => cities.find((c) => c.id === activeCityId) ?? null,
    [cities, activeCityId]
  );

  const bundle = activeCity ? weatherByCity[activeCity.id] : undefined;
  const isLoading = activeCity ? Boolean(weatherLoading[activeCity.id]) : false;
  const error = activeCity ? weatherError[activeCity.id] ?? null : null;
  const activeAlerts = activeCity
    ? alertsByCity[activeCity.id]?.activeAlerts ?? []
    : [];

  const shouldAnimate =
    settings.animationsEnabled &&
    !settings.reduceMotion &&
    !settings.lowPowerMode &&
    windowVisible;

  const wmo = useMemo(() => {
    if (!bundle) return null;
    return getWmoInfo(bundle.current.weatherCode, bundle.current.isDay);
  }, [bundle]);

  const next24Hours = useMemo(() => {
    if (!bundle) return [];
    return selectNext24Hours(bundle.hourly, bundle.current.time);
  }, [bundle]);

  const sevenDays = useMemo(() => {
    if (!bundle) return [];
    return bundle.daily.slice(0, 7);
  }, [bundle]);

  const { globalMin, globalMax } = useMemo(() => {
    if (sevenDays.length === 0) {
      return { globalMin: 0, globalMax: 1 };
    }
    const mins = sevenDays.map((d) => d.temperature2mMin);
    const maxs = sevenDays.map((d) => d.temperature2mMax);
    return {
      globalMin: Math.min(...mins),
      globalMax: Math.max(...maxs),
    };
  }, [sevenDays]);

  const today = bundle?.daily[0];
  const uvValue =
    bundle?.current.uvIndex ??
    bundle?.airQuality?.uvIndex ??
    today?.uvIndexMax ??
    null;
  const uvInfo = useMemo(() => getUvCategory(uvValue), [uvValue]);

  const dewPointC = useMemo(() => {
    if (!bundle) return null;
    return estimateDewPointC(
      bundle.current.temperature2m,
      bundle.current.relativeHumidity2m
    );
  }, [bundle]);

  const aqiValue =
    bundle?.airQuality?.usAqi ?? bundle?.airQuality?.europeanAqi ?? null;
  const aqiInfo = useMemo(
    () => (aqiValue !== null ? getAqiCategory(aqiValue) : null),
    [aqiValue]
  );

  const handleHideToTray = () => {
    if (isTauriRuntime()) {
      void weatherIpc.hideToTray().catch(() => {
        showToast("隐藏到系统托盘失败", "error");
      });
    } else {
      showToast("隐藏到系统托盘仅在 Windows 桌面端生效", "info");
    }
  };

  const regionSubtitle = useMemo(() => {
    if (!activeCity) return "";
    const parts = [activeCity.admin1, activeCity.country].filter(Boolean);
    return parts.join(" · ");
  }, [activeCity]);

  return (
    <div
      data-testid="expanded-widget"
      className="relative flex h-full w-full flex-col min-h-0 select-none text-white"
      onContextMenu={onContextMenu}
    >
      {/* Top Direct Drag Bar */}
      <header
        {...dragHandle}
        className={`relative z-20 flex shrink-0 items-center justify-between gap-2 border-b border-white/10 px-3.5 py-2.5 ${
          settings.positionLocked ? "cursor-default" : "cursor-grab active:cursor-grabbing"
        }`}
      >
        {/* Left: Drag indicator + City Switcher Dropdown */}
        <div className="flex min-w-0 items-center gap-1.5">
          {settings.positionLocked ? (
            <Lock
              className="h-3.5 w-3.5 shrink-0 text-amber-300/85"
              aria-label="窗口位置已锁定"
            />
          ) : (
            <GripHorizontal
              className="h-3.5 w-3.5 shrink-0 text-white/45"
              aria-hidden="true"
            />
          )}

          <div ref={cityDropdownRef} data-no-drag="true" className="relative min-w-0">
            <button
              type="button"
              aria-haspopup="listbox"
              aria-expanded={cityMenuOpen}
              onClick={() => setCityMenuOpen((prev) => !prev)}
              className="flex max-w-[168px] items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-[12.5px] font-medium text-white transition-colors hover:bg-white/18"
            >
              {activeCity?.isAutoLocated && (
                <Navigation className="h-3 w-3 shrink-0 fill-sky-300/80 text-sky-200" />
              )}
              <span className="truncate">
                {activeCity
                  ? activeCity.localName || activeCity.name
                  : "选择城市"}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-white/70 transition-transform duration-150 ${
                  cityMenuOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {cityMenuOpen && (
              <div
                role="listbox"
                aria-label="城市列表"
                className="absolute left-0 top-full mt-1.5 w-[216px] max-h-[260px] overflow-y-auto weather-scroll rounded-2xl border border-white/20 bg-slate-950/90 p-1.5 shadow-[0_20px_50px_rgba(0,0,0,0.6)] backdrop-blur-2xl"
              >
                {cities.length === 0 ? (
                  <div className="px-2.5 py-2 text-[11.5px] text-white/60">
                    暂无已保存城市
                  </div>
                ) : (
                  cities.map((city) => {
                    const isCurrent = city.id === activeCityId;
                    const cityBundle = weatherByCity[city.id];
                    return (
                      <button
                        key={city.id}
                        type="button"
                        role="option"
                        aria-selected={isCurrent}
                        onClick={() => {
                          setCityMenuOpen(false);
                          void selectCity(city.id);
                        }}
                        className={`flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                          isCurrent
                            ? "bg-sky-400/22 text-white"
                            : "text-white/80 hover:bg-white/10 hover:text-white"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          {city.isAutoLocated && (
                            <Navigation className="h-2.5 w-2.5 shrink-0 fill-sky-300 text-sky-300" />
                          )}
                          <span className="truncate">
                            {city.localName || city.name}
                          </span>
                        </span>
                        <span className="ml-2 flex shrink-0 items-center gap-1.5 tabular-nums text-white/80">
                          {cityBundle && (
                            <span>
                              {formatTemperature(
                                cityBundle.current.temperature2m,
                                settings.temperatureUnit
                              )}
                            </span>
                          )}
                          {isCurrent && (
                            <Check className="h-3.5 w-3.5 text-sky-300" />
                          )}
                        </span>
                      </button>
                    );
                  })
                )}

                <div className="my-1 h-px bg-white/10" />
                <button
                  type="button"
                  onClick={() => {
                    setCityMenuOpen(false);
                    void setWindowMode("detail", "cities");
                  }}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11.5px] font-medium text-sky-300 transition-colors hover:bg-white/10"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>管理城市</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right: Quick Window & Action Controls */}
        <div data-no-drag="true" className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label="刷新天气"
            title="刷新天气"
            onClick={() => void refreshActiveCity()}
            className="flex h-7 w-7 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/15 hover:text-white"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoading ? "animate-spin text-sky-300" : ""}`}
            />
          </button>

          <button
            type="button"
            aria-label={settings.positionLocked ? "解锁窗口位置" : "锁定窗口位置"}
            title={settings.positionLocked ? "解锁窗口位置" : "锁定窗口位置"}
            onClick={() =>
              void updateSettings({ positionLocked: !settings.positionLocked })
            }
            className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors hover:bg-white/15 ${
              settings.positionLocked
                ? "bg-amber-400/20 text-amber-300"
                : "text-white/75 hover:text-white"
            }`}
          >
            {settings.positionLocked ? (
              <Lock className="h-3.5 w-3.5" />
            ) : (
              <Unlock className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            aria-label={settings.alwaysOnTop ? "取消始终置顶" : "开启始终置顶"}
            title={settings.alwaysOnTop ? "取消始终置顶" : "开启始终置顶"}
            onClick={() =>
              void updateSettings({ alwaysOnTop: !settings.alwaysOnTop })
            }
            className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors hover:bg-white/15 ${
              settings.alwaysOnTop
                ? "bg-sky-400/20 text-sky-300"
                : "text-white/75 hover:text-white"
            }`}
          >
            {settings.alwaysOnTop ? (
              <Pin className="h-3.5 w-3.5" />
            ) : (
              <PinOff className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            aria-label="打开完整天气中心"
            title="打开完整天气中心"
            onClick={() => void setWindowMode("detail", "overview")}
            className="flex h-7 w-7 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/15 hover:text-white"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            aria-label="收起为紧凑卡片"
            title="收起为紧凑卡片"
            onClick={() => void setWindowMode("compact")}
            className="flex h-7 w-7 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/15 hover:text-white"
          >
            <Minimize2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            aria-label="隐藏到系统托盘"
            title="隐藏到系统托盘"
            onClick={handleHideToTray}
            className="flex h-7 w-7 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/15 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Scrollable Body */}
      <div className="weather-scroll flex-1 min-h-0 overflow-y-auto px-3.5 py-3 space-y-3">
        {!activeCity ? (
          /* Empty State */
          <GlassCard className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
            <CloudSun className="h-12 w-12 text-sky-300/85" />
            <div className="space-y-1">
              <h2 className="text-[15px] font-semibold text-white">
                尚未添加城市
              </h2>
              <p className="text-[12px] text-white/65">
                添加一个常驻城市或开启自动定位，即刻体验完整天气预报
              </p>
            </div>
            <div className="mt-1 flex items-center gap-2.5">
              <GlassButton
                size="sm"
                variant="primary"
                onClick={() => void setWindowMode("detail", "cities")}
                className="rounded-full px-4"
              >
                <MapPin className="h-3.5 w-3.5" />
                <span>添加城市</span>
              </GlassButton>
              <GlassButton
                size="sm"
                variant="default"
                onClick={() => void detectAndAddLocation()}
                className="rounded-full px-3.5"
              >
                <Navigation className="h-3.5 w-3.5" />
                <span>自动定位</span>
              </GlassButton>
            </div>
          </GlassCard>
        ) : !bundle && isLoading ? (
          /* Loading State */
          <div className="space-y-3">
            <LoadingState
              message={`正在同步 ${activeCity.localName || activeCity.name} 实时天气...`}
            />
            <div className="glass-card h-24 animate-pulse" />
            <div className="glass-card h-44 animate-pulse" />
          </div>
        ) : !bundle && error ? (
          /* Error State */
          <ErrorState
            title="天气数据加载失败"
            message={error}
            onRetry={() => void fetchWeather(activeCity.id, true)}
          />
        ) : bundle ? (
          <>
            {/* Hero Section */}
            <section className="px-1 pt-1 pb-0.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h1 className="truncate text-[20px] font-semibold tracking-tight text-white drop-shadow-sm">
                      {activeCity.localName || activeCity.name}
                    </h1>
                    {activeCity.isAutoLocated && (
                      <Navigation className="h-3.5 w-3.5 shrink-0 fill-sky-300/80 text-sky-200" />
                    )}
                  </div>
                  {regionSubtitle && (
                    <p className="truncate text-[11.5px] text-white/60">
                      {regionSubtitle}
                    </p>
                  )}

                  <div className="mt-2 flex items-baseline gap-2.5">
                    <span className="text-[64px] font-extralight leading-none tracking-tighter tabular-nums text-white drop-shadow-[0_4px_14px_rgba(0,0,0,0.3)]">
                      {formatTemperature(
                        bundle.current.temperature2m,
                        settings.temperatureUnit
                      )}
                    </span>
                    <div className="space-y-0.5 pb-1">
                      <p className="text-[14px] font-medium text-white/95">
                        {wmo?.labelZh ?? "多云"}
                      </p>
                      <p className="text-[12px] text-white/75 tabular-nums">
                        体感{" "}
                        {formatTemperature(
                          bundle.current.apparentTemperature,
                          settings.temperatureUnit
                        )}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 flex-col items-end gap-1 pt-1">
                  <WeatherIcon
                    weatherCode={bundle.current.weatherCode}
                    isDay={bundle.current.isDay}
                    size={68}
                    animated={shouldAnimate}
                  />
                </div>
              </div>

              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-white/70 tabular-nums">
                <div className="flex items-center gap-2">
                  {today && (
                    <span>
                      最高{" "}
                      {formatTemperature(
                        today.temperature2mMax,
                        settings.temperatureUnit
                      )}{" "}
                      · 最低{" "}
                      {formatTemperature(
                        today.temperature2mMin,
                        settings.temperatureUnit
                      )}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-white/60">
                  <span>
                    更新于 {formatUpdatedTime(bundle.fetchedAt, bundle.timezone)}
                  </span>
                  {bundle.fromCache && bundle.isStale && (
                    <GlassBadge
                      tone="warning"
                      className="px-1.5 py-[1px] text-[9.5px]"
                    >
                      离线缓存
                    </GlassBadge>
                  )}
                </div>
              </div>
            </section>

            {/* Active Weather Alert Banner */}
            {activeAlerts.length > 0 && (
              <button
                type="button"
                onClick={() => void setWindowMode("detail", "alerts")}
                className={`flex w-full items-center justify-between gap-2.5 rounded-2xl border px-3 py-2.5 text-left backdrop-blur-md transition-colors ${getAlertToneClasses(
                  activeAlerts[0].severity
                )}`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[12.5px] font-semibold">
                        {activeAlerts[0].headline || activeAlerts[0].event}
                      </span>
                      {activeAlerts.length > 1 && (
                        <span className="shrink-0 rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums">
                          +{activeAlerts.length - 1}
                        </span>
                      )}
                    </div>
                    <p className="truncate text-[11px] text-white/80">
                      {activeAlerts[0].areaDesc || "点击查看完整气象预警详情"}
                    </p>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-white/75" />
              </button>
            )}

            {/* 24-Hour Horizontal Scrollable Forecast Strip */}
            {next24Hours.length > 0 && (
              <GlassCard className="p-3">
                <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-white/65">
                  <span className="flex items-center gap-1.5 uppercase tracking-wider">
                    <Clock className="h-3.5 w-3.5" />
                    <span>逐小时预报</span>
                  </span>
                  <span>未来 24 小时</span>
                </div>

                <div className="weather-scroll flex gap-1.5 overflow-x-auto pb-1">
                  {next24Hours.map((pt, idx) => {
                    const precipProb = pt.precipitationProbability ?? 0;
                    return (
                      <div
                        key={pt.time}
                        className={`flex w-[54px] shrink-0 flex-col items-center justify-between gap-1 rounded-xl px-1.5 py-2 text-center transition-colors ${
                          idx === 0
                            ? "bg-white/15 ring-1 ring-white/20"
                            : "bg-white/[0.04] hover:bg-white/[0.09]"
                        }`}
                      >
                        <span className="text-[11px] font-medium text-white/80 tabular-nums">
                          {idx === 0 ? "现在" : formatCityHour(pt.time)}
                        </span>
                        <WeatherIcon
                          weatherCode={pt.weatherCode}
                          isDay={pt.isDay}
                          size={24}
                          animated={false}
                        />
                        <span className="h-3 text-[10px] font-medium text-sky-300 tabular-nums">
                          {precipProb >= 10 ? `${Math.round(precipProb)}%` : ""}
                        </span>
                        <span className="text-[13px] font-semibold text-white tabular-nums">
                          {formatTemperature(
                            pt.temperature2m,
                            settings.temperatureUnit
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </GlassCard>
            )}

            {/* 7-Day Forecast Card with DailyRangeBar */}
            {sevenDays.length > 0 && (
              <GlassCard className="p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-white/65">
                    <CalendarDays className="h-3.5 w-3.5" />
                    <span>7 日预报</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void setWindowMode("detail", "forecast")}
                    className="flex items-center gap-0.5 text-[11px] text-sky-300 transition-colors hover:text-sky-200"
                  >
                    <span>16天详情</span>
                    <ChevronRight className="h-3 w-3" />
                  </button>
                </div>

                <div className="divide-y divide-white/10">
                  {sevenDays.map((day, idx) => {
                    const prob = day.precipitationProbabilityMax ?? 0;
                    return (
                      <div
                        key={day.date}
                        className="flex items-center gap-2.5 py-2 first:pt-0.5 last:pb-0.5"
                      >
                        <span className="w-9 shrink-0 text-[12.5px] font-medium text-white/90">
                          {formatCityDayLabel(day.date, idx, true)}
                        </span>

                        <div className="flex w-11 shrink-0 items-center justify-center gap-1">
                          <WeatherIcon
                            weatherCode={day.weatherCode}
                            isDay={true}
                            size={20}
                            animated={false}
                          />
                          {prob >= 20 && (
                            <span className="text-[10px] font-medium text-sky-300 tabular-nums">
                              {Math.round(prob)}%
                            </span>
                          )}
                        </div>

                        <span className="w-8 shrink-0 text-right text-[12.5px] text-white/65 tabular-nums">
                          {formatTemperature(
                            day.temperature2mMin,
                            settings.temperatureUnit
                          )}
                        </span>

                        <div className="flex-1 px-1">
                          <DailyRangeBar
                            min={day.temperature2mMin}
                            max={day.temperature2mMax}
                            globalMin={globalMin}
                            globalMax={globalMax}
                            current={
                              idx === 0
                                ? bundle.current.temperature2m
                                : undefined
                            }
                          />
                        </div>

                        <span className="w-8 shrink-0 text-right text-[12.5px] font-semibold text-white/95 tabular-nums">
                          {formatTemperature(
                            day.temperature2mMax,
                            settings.temperatureUnit
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </GlassCard>
            )}

            {/* 2x2 Key Metrics Grid */}
            <section className="grid grid-cols-2 gap-2.5">
              {/* 1. UV Index */}
              <GlassCard className="flex flex-col justify-between p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-white/65">
                  <Sun className="h-3.5 w-3.5 text-amber-300" />
                  <span>紫外线指数</span>
                </div>
                <div className="mt-2">
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-[22px] font-light tabular-nums text-white">
                      {uvValue !== null ? Math.round(uvValue) : "--"}
                    </span>
                    <span
                      className="text-[12px] font-medium"
                      style={{ color: uvInfo.color }}
                    >
                      {uvInfo.label}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${
                          uvValue !== null
                            ? Math.min(100, Math.max(8, (uvValue / 11) * 100))
                            : 0
                        }%`,
                        background:
                          "linear-gradient(90deg, #4ade80 0%, #facc15 45%, #fb923c 75%, #c084fc 100%)",
                      }}
                    />
                  </div>
                </div>
              </GlassCard>

              {/* 2. Humidity, Dew Point & Precipitation */}
              <GlassCard className="flex flex-col justify-between p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-white/65">
                  <Droplets className="h-3.5 w-3.5 text-sky-300" />
                  <span>湿度与降雨</span>
                </div>
                <div className="mt-2">
                  <div className="text-[22px] font-light tabular-nums text-white">
                    {Math.round(bundle.current.relativeHumidity2m)}%
                  </div>
                  <p className="mt-1 truncate text-[11px] text-white/68 tabular-nums">
                    {dewPointC !== null
                      ? `露点 ${formatTemperature(
                          dewPointC,
                          settings.temperatureUnit
                        )}`
                      : "露点 --"}
                    {" · "}
                    降水 {(today?.precipitationSum ?? bundle.current.precipitation).toFixed(1)} mm
                  </p>
                </div>
              </GlassCard>

              {/* 3. Wind Speed & Direction */}
              <GlassCard className="flex flex-col justify-between p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-white/65">
                  <Wind className="h-3.5 w-3.5 text-cyan-300" />
                  <span>风速与风向</span>
                </div>
                <div className="mt-2">
                  <div className="text-[18px] font-light tabular-nums text-white">
                    {formatWindSpeed(
                      bundle.current.windSpeed10m,
                      settings.windSpeedUnit
                    )}
                  </div>
                  <p className="mt-1 truncate text-[11px] text-white/68 tabular-nums">
                    {formatWindDirection(bundle.current.windDirection10m, true)}
                    {" · 阵风 "}
                    {formatWindSpeed(
                      bundle.current.windGusts10m,
                      settings.windSpeedUnit
                    )}
                  </p>
                </div>
              </GlassCard>

              {/* 4. Air Quality / Pressure */}
              <GlassCard className="flex flex-col justify-between p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-white/65">
                  {aqiValue !== null ? (
                    <Activity className="h-3.5 w-3.5 text-emerald-300" />
                  ) : (
                    <Gauge className="h-3.5 w-3.5 text-indigo-300" />
                  )}
                  <span>{aqiValue !== null ? "空气质量" : "气压与能见度"}</span>
                </div>
                <div className="mt-2">
                  {aqiValue !== null && aqiInfo ? (
                    <>
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-[22px] font-light tabular-nums text-white">
                          {Math.round(aqiValue)}
                        </span>
                        <span
                          className="text-[12px] font-medium"
                          style={{ color: aqiInfo.color }}
                        >
                          {aqiInfo.label}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-[11px] text-white/68 tabular-nums">
                        {bundle.airQuality?.pm25 != null
                          ? `PM2.5 ${Math.round(bundle.airQuality.pm25)}`
                          : "AQI"}
                        {" · "}
                        {formatPressure(bundle.current.pressureMsl)}
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="text-[18px] font-light tabular-nums text-white">
                        {formatPressure(bundle.current.pressureMsl)}
                      </div>
                      <p className="mt-1 truncate text-[11px] text-white/68 tabular-nums">
                        能见度 {formatVisibility(bundle.current.visibility)}
                      </p>
                    </>
                  )}
                </div>
              </GlassCard>
            </section>
          </>
        ) : (
          <GlassCard className="flex flex-col items-center justify-center gap-3 py-10 text-center">
            <span className="text-[13px] text-white/75">等待天气数据同步...</span>
            <GlassButton
              size="sm"
              variant="default"
              onClick={() => void fetchWeather(activeCity.id, true)}
              className="rounded-full"
            >
              立即刷新
            </GlassButton>
          </GlassCard>
        )}
      </div>

      {/* Bottom Quick-Access Glass Navigation Bar */}
      <nav
        aria-label="快捷功能导航"
        data-no-drag="true"
        className="relative z-10 shrink-0 border-t border-white/12 bg-slate-950/32 px-2.5 py-1.5 backdrop-blur-xl"
      >
        <div className="grid grid-cols-6 gap-1">
          {QUICK_NAV_ITEMS.map(({ tab, label, icon: Icon }) => {
            const hasAlertBadge = tab === "alerts" && activeAlerts.length > 0;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => void setWindowMode("detail", tab)}
                className="relative flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-white/75 transition-colors hover:bg-white/12 hover:text-white"
              >
                <span className="relative">
                  <Icon
                    className={`h-4 w-4 ${
                      hasAlertBadge ? "text-amber-300" : ""
                    }`}
                  />
                  {hasAlertBadge && (
                    <span className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-rose-400 ring-2 ring-slate-950/80" />
                  )}
                </span>
                <span className="text-[10.5px] font-medium leading-tight">
                  {label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Subtle South-East Corner Resize Grip (active only when unlocked) */}
      {!settings.positionLocked && (
        <div
          role="presentation"
          data-no-drag="true"
          title="拖动调整窗口大小"
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            void startWindowResize("SouthEast", settings.positionLocked);
          }}
          className="absolute bottom-0.5 right-0.5 z-30 flex h-5 w-5 cursor-nwse-resize items-end justify-end p-1 text-white/35 transition-colors hover:text-white/80"
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M9 1L1 9M9 5L5 9M9 8.5L8.5 9"
              stroke="currentColor"
              strokeWidth="1.25"
              strokeLinecap="round"
            />
          </svg>
        </div>
      )}
    </div>
  );
}

export default ExpandedWidget;
