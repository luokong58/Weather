import { useMemo } from "react";
import type React from "react";
import {
  AlertCircle,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  CloudSun,
  GripHorizontal,
  Lock,
  MapPin,
  Maximize2,
  Navigation,
  RefreshCw,
  Unlock,
  X,
} from "lucide-react";
import { WeatherIcon } from "@/animations/WeatherIcon";
import {
  ErrorState,
  GlassBadge,
  GlassButton,
  LoadingState,
} from "@/components/GlassPrimitives";
import { useWindowDragOrClick } from "@/hooks/useWindowInteraction";
import { isTauriRuntime, weatherIpc } from "@/services/ipc";
import { useWeatherStore } from "@/stores/useWeatherStore";
import {
  formatTemperature,
  formatUpdatedTime,
  getAqiCategory,
} from "@/utils/units";
import { getWmoInfo } from "@/utils/wmo";

export interface CompactWidgetProps {
  onContextMenu: (e: React.MouseEvent) => void;
}

export function CompactWidget({ onContextMenu }: CompactWidgetProps) {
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

  const activeIndex = useMemo(
    () => cities.findIndex((c) => c.id === activeCityId),
    [cities, activeCityId]
  );

  const activeCity = activeIndex >= 0 ? cities[activeIndex] : null;
  const bundle = activeCity ? weatherByCity[activeCity.id] : undefined;
  const isLoading = activeCity ? Boolean(weatherLoading[activeCity.id]) : false;
  const error = activeCity ? weatherError[activeCity.id] ?? null : null;
  const activeAlerts = activeCity
    ? alertsByCity[activeCity.id]?.activeAlerts ?? []
    : [];

  const dragOrClick = useWindowDragOrClick({
    locked: settings.positionLocked,
    onBodyClick: () => {
      if (activeCity) {
        void setWindowMode("expanded");
      }
    },
  });

  const shouldAnimate =
    settings.animationsEnabled &&
    !settings.reduceMotion &&
    !settings.lowPowerMode &&
    windowVisible;

  const sizeConfig = useMemo(() => {
    switch (settings.widgetSize) {
      case "small":
        return {
          pad: "px-3.5 py-2.5",
          tempText: "text-[46px]",
          iconSize: 48,
          cityText: "text-[13px]",
        };
      case "large":
        return {
          pad: "px-5 py-3.5",
          tempText: "text-[64px]",
          iconSize: 66,
          cityText: "text-[15px]",
        };
      case "medium":
      default:
        return {
          pad: "px-4 py-3",
          tempText: "text-[56px]",
          iconSize: 56,
          cityText: "text-[14px]",
        };
    }
  }, [settings.widgetSize]);

  const wmo = useMemo(() => {
    if (!bundle) return null;
    return getWmoInfo(bundle.current.weatherCode, bundle.current.isDay);
  }, [bundle]);

  const today = bundle?.daily[0];
  const aqiValue =
    bundle?.airQuality?.usAqi ?? bundle?.airQuality?.europeanAqi ?? null;
  const aqiCategory = useMemo(
    () => (aqiValue !== null ? getAqiCategory(aqiValue) : null),
    [aqiValue]
  );

  const handleCycleCity = (delta: -1 | 1) => {
    if (cities.length <= 1 || activeIndex < 0) return;
    const nextIdx = (activeIndex + delta + cities.length) % cities.length;
    void selectCity(cities[nextIdx].id);
  };

  const handleHideToTray = () => {
    if (isTauriRuntime()) {
      void weatherIpc.hideToTray().catch(() => {
        showToast("隐藏到系统托盘失败", "error");
      });
    } else {
      showToast("隐藏到系统托盘仅在 Windows 桌面端生效", "info");
    }
  };

  return (
    <div
      data-testid="compact-widget"
      className={`group relative flex h-full w-full flex-col justify-between select-none text-white ${sizeConfig.pad} ${
        activeCity ? "cursor-pointer" : "cursor-default"
      }`}
      onContextMenu={onContextMenu}
      {...dragOrClick}
    >
      {/* Top Subtle Drag & Action Bar */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {settings.positionLocked ? (
            <Lock
              className="h-3 w-3 shrink-0 text-amber-300/85"
              aria-label="窗口位置已锁定"
            />
          ) : (
            <GripHorizontal
              className="h-3.5 w-3.5 shrink-0 text-white/40 transition-colors group-hover:text-white/75"
              aria-hidden="true"
            />
          )}
          <span
            className={`truncate font-semibold tracking-tight text-white/95 drop-shadow-[0_1px_4px_rgba(0,0,0,0.25)] ${sizeConfig.cityText}`}
          >
            {activeCity ? activeCity.localName || activeCity.name : "Weather"}
          </span>
          {activeCity?.isAutoLocated && (
            <Navigation
              className="h-3 w-3 shrink-0 fill-sky-300/80 text-sky-200"
              aria-label="自动定位城市"
            />
          )}
        </div>

        {/* Quick Hover Action Buttons */}
        <div
          data-no-drag="true"
          className="flex shrink-0 items-center gap-0.5 opacity-60 transition-opacity duration-150 focus-within:opacity-100 group-hover:opacity-100"
        >
          {cities.length > 1 && (
            <>
              <button
                type="button"
                aria-label="上一个城市"
                title="上一个城市"
                onClick={() => handleCycleCity(-1)}
                className="flex h-6 w-6 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/15 hover:text-white"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="下一个城市"
                title="下一个城市"
                onClick={() => handleCycleCity(1)}
                className="flex h-6 w-6 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/15 hover:text-white"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </>
          )}

          <button
            type="button"
            aria-label="刷新天气"
            title="刷新天气"
            onClick={() => void refreshActiveCity()}
            className="flex h-6 w-6 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/15 hover:text-white"
          >
            <RefreshCw
              className={`h-3 w-3 ${isLoading ? "animate-spin text-sky-300" : ""}`}
            />
          </button>

          <button
            type="button"
            aria-label={settings.positionLocked ? "解锁窗口位置" : "锁定窗口位置"}
            title={settings.positionLocked ? "解锁窗口位置" : "锁定窗口位置"}
            onClick={() =>
              void updateSettings({ positionLocked: !settings.positionLocked })
            }
            className={`flex h-6 w-6 items-center justify-center rounded-full transition-colors hover:bg-white/15 ${
              settings.positionLocked
                ? "text-amber-300"
                : "text-white/75 hover:text-white"
            }`}
          >
            {settings.positionLocked ? (
              <Lock className="h-3 w-3" />
            ) : (
              <Unlock className="h-3 w-3" />
            )}
          </button>

          <button
            type="button"
            aria-label="打开完整天气中心"
            title="打开完整天气中心"
            onClick={() => void setWindowMode("detail", "overview")}
            className="flex h-6 w-6 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/15 hover:text-white"
          >
            <Maximize2 className="h-3 w-3" />
          </button>

          <button
            type="button"
            aria-label="隐藏到系统托盘"
            title="隐藏到系统托盘"
            onClick={handleHideToTray}
            className="flex h-6 w-6 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/15 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Main Widget Body */}
      {!activeCity ? (
        /* Empty State */
        <div className="my-auto flex flex-col items-center justify-center gap-2 py-2 text-center">
          <CloudSun className="h-8 w-8 text-sky-300/85" />
          <div className="space-y-0.5">
            <p className="text-[13px] font-medium text-white/95">尚未添加城市</p>
            <p className="text-[11px] text-white/60">
              添加城市或自动定位以获取实时天气
            </p>
          </div>
          <div data-no-drag="true" className="mt-1 flex items-center gap-2">
            <GlassButton
              size="sm"
              variant="primary"
              onClick={() => void setWindowMode("detail", "cities")}
              className="h-7 rounded-full px-3 text-[11.5px]"
            >
              <MapPin className="h-3 w-3" />
              <span>添加城市</span>
            </GlassButton>
            <GlassButton
              size="sm"
              variant="default"
              onClick={() => void detectAndAddLocation()}
              className="h-7 rounded-full px-2.5 text-[11.5px]"
            >
              <Navigation className="h-3 w-3" />
              <span>自动定位</span>
            </GlassButton>
          </div>
        </div>
      ) : !bundle && isLoading ? (
        /* Loading State */
        <div className="my-auto py-1">
          <LoadingState compact message="正在获取实时天气..." />
        </div>
      ) : !bundle && error ? (
        /* Error State */
        <div data-no-drag="true" className="my-auto py-1">
          <ErrorState
            compact
            title="天气加载失败"
            message={error}
            onRetry={() => void fetchWeather(activeCity.id, true)}
          />
        </div>
      ) : bundle ? (
        /* Active Weather Content */
        <div className="my-auto flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div
              className={`font-extralight leading-none tracking-tighter tabular-nums text-white drop-shadow-[0_3px_12px_rgba(0,0,0,0.28)] ${sizeConfig.tempText}`}
            >
              {formatTemperature(
                bundle.current.temperature2m,
                settings.temperatureUnit
              )}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-[13px] font-medium text-white/95">
                {wmo?.labelZh ?? "多云"}
              </span>
              {today && (
                <span className="text-[11.5px] text-white/75 tabular-nums">
                  最高{" "}
                  {formatTemperature(
                    today.temperature2mMax,
                    settings.temperatureUnit
                  )}{" "}
                  / 最低{" "}
                  {formatTemperature(
                    today.temperature2mMin,
                    settings.temperatureUnit
                  )}
                </span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 flex-col items-end justify-center gap-1.5">
            <WeatherIcon
              weatherCode={bundle.current.weatherCode}
              isDay={bundle.current.isDay}
              size={sizeConfig.iconSize}
              animated={shouldAnimate}
            />

            {activeAlerts.length > 0 ? (
              <button
                type="button"
                data-no-drag="true"
                onClick={() => void setWindowMode("detail", "alerts")}
                title={activeAlerts[0].headline || activeAlerts[0].event}
                className="flex max-w-[132px] items-center gap-1 rounded-full border border-amber-300/45 bg-amber-500/25 px-2 py-0.5 text-[10.5px] font-medium text-amber-100 backdrop-blur-md transition-colors hover:bg-amber-500/35"
              >
                <AlertTriangle className="h-3 w-3 shrink-0 text-amber-300" />
                <span className="truncate">
                  {activeAlerts.length > 1
                    ? `${activeAlerts.length} 项气象预警`
                    : activeAlerts[0].event}
                </span>
              </button>
            ) : aqiValue !== null && aqiCategory ? (
              <span
                className="glass-pill inline-flex items-center gap-1.5 px-2 py-0.5 text-[10.5px] text-white/90 tabular-nums"
                title={`空气质量指数 ${Math.round(aqiValue)} (${aqiCategory.label})`}
              >
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: aqiCategory.color }}
                />
                <span>
                  AQI {Math.round(aqiValue)} · {aqiCategory.label}
                </span>
              </span>
            ) : null}
          </div>
        </div>
      ) : (
        /* Initial Standby State before fetch completes */
        <div className="my-auto flex items-center justify-between gap-2 py-2">
          <span className="text-[12.5px] text-white/75">等待天气数据同步...</span>
          <button
            type="button"
            data-no-drag="true"
            onClick={() => void fetchWeather(activeCity.id, true)}
            className="rounded-full border border-white/20 bg-white/15 px-2.5 py-1 text-[11px] text-white transition-colors hover:bg-white/25"
          >
            立即刷新
          </button>
        </div>
      )}

      {/* Footer: Updated Timestamp + Cache Badge + City Dots */}
      <div className="flex items-center justify-between gap-2 pt-1">
        <div className="flex min-w-0 items-center gap-1.5 text-[10.5px] text-white/60 tabular-nums">
          {bundle ? (
            <>
              <span className="truncate">
                更新于 {formatUpdatedTime(bundle.fetchedAt, bundle.timezone)}
              </span>
              {bundle.fromCache && bundle.isStale && (
                <GlassBadge
                  tone="warning"
                  className="shrink-0 px-1.5 py-[1px] text-[9.5px]"
                >
                  离线缓存
                </GlassBadge>
              )}
              {error && (
                <span
                  title={`最近一次刷新失败：${error}`}
                  className="shrink-0 text-rose-300"
                >
                  <AlertCircle className="h-3 w-3" />
                </span>
              )}
            </>
          ) : (
            <span className="text-white/45">
              {activeCity ? "右键打开菜单" : "Weather v1.0.0"}
            </span>
          )}
        </div>

        {cities.length > 1 ? (
          <div
            data-no-drag="true"
            role="tablist"
            aria-label="切换城市"
            className="flex shrink-0 items-center gap-1"
          >
            {cities.map((city) => {
              const isCurrent = city.id === activeCityId;
              return (
                <button
                  key={city.id}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  aria-label={`切换到 ${city.localName || city.name}`}
                  title={city.localName || city.name}
                  onClick={() => void selectCity(city.id)}
                  className={`h-1.5 rounded-full transition-all duration-200 ${
                    isCurrent
                      ? "w-3.5 bg-white/95"
                      : "w-1.5 bg-white/35 hover:bg-white/65"
                  }`}
                />
              );
            })}
          </div>
        ) : bundle ? (
          <span className="shrink-0 text-[10px] text-white/40 transition-colors group-hover:text-white/75">
            点击展开详情
          </span>
        ) : null}
      </div>
    </div>
  );
}

export default CompactWidget;
