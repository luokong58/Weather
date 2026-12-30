import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  ChevronDown,
  ChevronRight,
  EyeOff,
  LayoutGrid,
  Lock,
  MapPin,
  Maximize2,
  Minimize2,
  Pin,
  Power,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  Unlock,
} from "lucide-react";
import { isTauriRuntime, weatherIpc } from "@/services/ipc";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type { WindowMode } from "@/types/weather";
import { formatTemperature } from "@/utils/units";

export interface ContextMenuProps {
  position: { x: number; y: number } | null;
  onClose: () => void;
}

const VIEWPORT_MARGIN = 8;
const DEFAULT_MENU_WIDTH = 236;
const DEFAULT_MENU_HEIGHT = 360;

const MODE_OPTIONS: Array<{
  mode: WindowMode;
  label: string;
  icon: typeof Minimize2;
}> = [
  { mode: "compact", label: "紧凑卡片", icon: Minimize2 },
  { mode: "expanded", label: "展开卡片", icon: LayoutGrid },
  { mode: "detail", label: "完整天气中心", icon: Maximize2 },
];

export function ContextMenu({ position, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const opacityCommitTimerRef = useRef<number | null>(null);

  const windowMode = useWeatherStore((s) => s.windowMode);
  const settings = useWeatherStore((s) => s.settings);
  const cities = useWeatherStore((s) => s.cities);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const weatherByCity = useWeatherStore((s) => s.weatherByCity);
  const weatherLoading = useWeatherStore((s) => s.weatherLoading);

  const setWindowMode = useWeatherStore((s) => s.setWindowMode);
  const refreshActiveCity = useWeatherStore((s) => s.refreshActiveCity);
  const selectCity = useWeatherStore((s) => s.selectCity);
  const updateSettings = useWeatherStore((s) => s.updateSettings);
  const showToast = useWeatherStore((s) => s.showToast);

  const [cityListOpen, setCityListOpen] = useState(false);
  const [coords, setCoords] = useState<{ left: number; top: number }>({
    left: VIEWPORT_MARGIN,
    top: VIEWPORT_MARGIN,
  });
  const [opacityDraft, setOpacityDraft] = useState(settings.widgetOpacity);

  useEffect(() => {
    setOpacityDraft(settings.widgetOpacity);
  }, [settings.widgetOpacity]);

  // Reset sub-panel state whenever menu opens/closes
  useEffect(() => {
    if (!position) {
      setCityListOpen(false);
    }
  }, [position]);

  // Cleanup pending debounced opacity save on unmount
  useEffect(() => {
    return () => {
      if (opacityCommitTimerRef.current !== null) {
        window.clearTimeout(opacityCommitTimerRef.current);
      }
    };
  }, []);

  // Clamp popup coordinates safely inside current viewport bounds
  useLayoutEffect(() => {
    if (!position) return;

    const recalcPosition = () => {
      const el = menuRef.current;
      const menuW = el?.offsetWidth || DEFAULT_MENU_WIDTH;
      const menuH = el?.offsetHeight || DEFAULT_MENU_HEIGHT;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      const maxLeft = Math.max(VIEWPORT_MARGIN, vw - menuW - VIEWPORT_MARGIN);
      const maxTop = Math.max(VIEWPORT_MARGIN, vh - menuH - VIEWPORT_MARGIN);

      const left = Math.min(Math.max(position.x, VIEWPORT_MARGIN), maxLeft);
      const top = Math.min(Math.max(position.y, VIEWPORT_MARGIN), maxTop);

      setCoords({ left, top });
    };

    recalcPosition();
    window.addEventListener("resize", recalcPosition);
    return () => window.removeEventListener("resize", recalcPosition);
  }, [position, cityListOpen]);

  // Close on Escape (capture phase so window mode doesn't collapse on the same press) and window blur
  useEffect(() => {
    if (!position) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };

    const handleBlur = () => {
      onClose();
    };

    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("blur", handleBlur);
    };
  }, [position, onClose]);

  const activeCity = cities.find((c) => c.id === activeCityId) ?? null;
  const isRefreshing = activeCityId !== null && Boolean(weatherLoading[activeCityId]);

  const handleSelectMode = (mode: WindowMode) => {
    onClose();
    void setWindowMode(mode);
  };

  const handleRefresh = () => {
    onClose();
    void refreshActiveCity();
  };

  const handleSelectCity = (cityId: number) => {
    onClose();
    void selectCity(cityId);
  };

  const handleToggleLock = () => {
    onClose();
    void updateSettings({ positionLocked: !settings.positionLocked });
  };

  const handleToggleAlwaysOnTop = () => {
    onClose();
    void updateSettings({ alwaysOnTop: !settings.alwaysOnTop });
  };

  const handleOpacityChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = Number.parseFloat(e.target.value);
    const clamped = Math.min(1, Math.max(0.55, Number.isFinite(raw) ? raw : 0.92));
    setOpacityDraft(clamped);

    // Live visual update immediately
    useWeatherStore.setState((state) => ({
      settings: { ...state.settings, widgetOpacity: clamped },
    }));

    // Debounced persistence to backend settings
    if (opacityCommitTimerRef.current !== null) {
      window.clearTimeout(opacityCommitTimerRef.current);
    }
    opacityCommitTimerRef.current = window.setTimeout(() => {
      opacityCommitTimerRef.current = null;
      void updateSettings({ widgetOpacity: clamped });
    }, 140);
  };

  const handleOpacityCommit = () => {
    if (opacityCommitTimerRef.current !== null) {
      window.clearTimeout(opacityCommitTimerRef.current);
      opacityCommitTimerRef.current = null;
    }
    void updateSettings({ widgetOpacity: opacityDraft });
  };

  const handleOpenSettings = () => {
    onClose();
    void setWindowMode("detail", "settings");
  };

  const handleHideToTray = () => {
    onClose();
    if (isTauriRuntime()) {
      void weatherIpc.hideToTray().catch(() => {
        showToast("隐藏到系统托盘失败", "error");
      });
    } else {
      showToast("最小化到系统托盘仅在 Windows 桌面端生效", "info");
    }
  };

  const handleQuitApp = () => {
    onClose();
    if (isTauriRuntime()) {
      void weatherIpc.quitApp().catch(() => {
        showToast("退出应用失败", "error");
      });
    } else {
      showToast("退出应用仅在 Windows 桌面端生效", "info");
    }
  };

  const reduceMotion = settings.reduceMotion || !settings.animationsEnabled;

  return (
    <AnimatePresence>
      {position && (
        <div
          className="fixed inset-0 z-50"
          data-no-drag="true"
          data-weather-context-menu="true"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              onClose();
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            if (e.target === e.currentTarget) {
              onClose();
            }
          }}
        >
          <motion.div
            ref={menuRef}
            role="menu"
            aria-label="Weather 快捷菜单"
            data-no-drag="true"
            initial={
              reduceMotion
                ? { opacity: 1 }
                : { opacity: 0, scale: 0.94, y: -4 }
            }
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={
              reduceMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.95, y: -3 }
            }
            transition={{ duration: reduceMotion ? 0.05 : 0.14, ease: "easeOut" }}
            style={{
              left: `${coords.left}px`,
              top: `${coords.top}px`,
              maxHeight: "calc(100vh - 16px)",
            }}
            className="fixed w-[238px] overflow-y-auto weather-scroll rounded-2xl border border-white/20 bg-slate-950/88 p-1.5 text-[12.5px] text-white/95 shadow-[0_22px_60px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.22)] backdrop-blur-2xl select-none"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Window Mode Section */}
            <div className="px-2 pb-1 pt-1 text-[10px] font-medium uppercase tracking-wider text-white/45">
              切换模式
            </div>
            <div className="space-y-0.5">
              {MODE_OPTIONS.map(({ mode, label, icon: Icon }) => {
                const active = windowMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => handleSelectMode(mode)}
                    className={`flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left transition-colors ${
                      active
                        ? "bg-sky-400/20 text-white"
                        : "text-white/85 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Icon className="h-3.5 w-3.5 text-sky-300/90" />
                      <span>{label}</span>
                    </span>
                    {active && <Check className="h-3.5 w-3.5 text-sky-300" />}
                  </button>
                );
              })}
            </div>

            <div className="my-1.5 h-px bg-white/10" />

            {/* Immediate Refresh */}
            <button
              type="button"
              role="menuitem"
              onClick={handleRefresh}
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-white/90 transition-colors hover:bg-white/10"
            >
              <span className="flex items-center gap-2">
                <RefreshCw
                  className={`h-3.5 w-3.5 text-white/75 ${
                    isRefreshing ? "animate-spin text-sky-300" : ""
                  }`}
                />
                <span>立即刷新天气</span>
              </span>
            </button>

            {/* City Switcher Submenu */}
            <button
              type="button"
              role="menuitem"
              aria-expanded={cityListOpen}
              onClick={() => setCityListOpen((prev) => !prev)}
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-white/90 transition-colors hover:bg-white/10"
            >
              <span className="flex min-w-0 items-center gap-2">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-white/75" />
                <span className="shrink-0">切换城市</span>
              </span>
              <span className="flex min-w-0 items-center gap-1 text-[11px] text-white/55">
                <span className="max-w-[82px] truncate">
                  {activeCity ? activeCity.localName || activeCity.name : "未添加"}
                </span>
                {cityListOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                )}
              </span>
            </button>

            {cityListOpen && (
              <div className="mt-1 space-y-0.5 rounded-xl border border-white/10 bg-white/[0.05] p-1">
                {cities.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      void setWindowMode("detail", "cities");
                    }}
                    className="flex w-full items-center justify-center rounded-lg px-2 py-1.5 text-[11.5px] text-sky-300 transition-colors hover:bg-white/10"
                  >
                    + 添加城市
                  </button>
                ) : (
                  cities.map((city) => {
                    const isCurrent = city.id === activeCityId;
                    const bundle = weatherByCity[city.id];
                    return (
                      <button
                        key={city.id}
                        type="button"
                        onClick={() => handleSelectCity(city.id)}
                        className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-[12px] transition-colors ${
                          isCurrent
                            ? "bg-sky-400/20 text-white"
                            : "text-white/80 hover:bg-white/10 hover:text-white"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate">
                            {city.localName || city.name}
                          </span>
                          {city.isAutoLocated && (
                            <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[9.5px] text-sky-200">
                              定位
                            </span>
                          )}
                        </span>
                        <span className="ml-2 flex shrink-0 items-center gap-1.5 tabular-nums text-white/75">
                          {bundle && (
                            <span>
                              {formatTemperature(
                                bundle.current.temperature2m,
                                settings.temperatureUnit
                              )}
                            </span>
                          )}
                          {isCurrent && (
                            <Check className="h-3 w-3 text-sky-300" />
                          )}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}

            <div className="my-1.5 h-px bg-white/10" />

            {/* Lock Window Position */}
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={settings.positionLocked}
              onClick={handleToggleLock}
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-white/90 transition-colors hover:bg-white/10"
            >
              <span className="flex items-center gap-2">
                {settings.positionLocked ? (
                  <Lock className="h-3.5 w-3.5 text-amber-300" />
                ) : (
                  <Unlock className="h-3.5 w-3.5 text-white/75" />
                )}
                <span>锁定窗口位置</span>
              </span>
              {settings.positionLocked && (
                <Check className="h-3.5 w-3.5 text-sky-300" />
              )}
            </button>

            {/* Always on Top */}
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={settings.alwaysOnTop}
              onClick={handleToggleAlwaysOnTop}
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-white/90 transition-colors hover:bg-white/10"
            >
              <span className="flex items-center gap-2">
                <Pin
                  className={`h-3.5 w-3.5 ${
                    settings.alwaysOnTop ? "text-sky-300" : "text-white/75"
                  }`}
                />
                <span>始终置顶</span>
              </span>
              {settings.alwaysOnTop && (
                <Check className="h-3.5 w-3.5 text-sky-300" />
              )}
            </button>

            {/* Opacity Quick Slider */}
            <div className="mt-1 rounded-xl bg-white/[0.05] px-2.5 py-2">
              <div className="mb-1.5 flex items-center justify-between text-[11.5px] text-white/80">
                <span className="flex items-center gap-1.5">
                  <SlidersHorizontal className="h-3 w-3 text-white/65" />
                  <span>窗口透明度</span>
                </span>
                <span className="tabular-nums text-white/90">
                  {Math.round(opacityDraft * 100)}%
                </span>
              </div>
              <input
                type="range"
                aria-label="窗口透明度"
                min={0.55}
                max={1}
                step={0.01}
                value={opacityDraft}
                onChange={handleOpacityChange}
                onMouseUp={handleOpacityCommit}
                onTouchEnd={handleOpacityCommit}
                onKeyUp={handleOpacityCommit}
                className="weather-range w-full cursor-pointer"
              />
            </div>

            <div className="my-1.5 h-px bg-white/10" />

            {/* Open Settings */}
            <button
              type="button"
              role="menuitem"
              onClick={handleOpenSettings}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-white/90 transition-colors hover:bg-white/10"
            >
              <Settings className="h-3.5 w-3.5 text-white/75" />
              <span>打开设置</span>
            </button>

            {/* Hide to System Tray */}
            <button
              type="button"
              role="menuitem"
              onClick={handleHideToTray}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-white/90 transition-colors hover:bg-white/10"
            >
              <EyeOff className="h-3.5 w-3.5 text-white/75" />
              <span>隐藏到系统托盘</span>
            </button>

            {/* Quit Weather */}
            <button
              type="button"
              role="menuitem"
              onClick={handleQuitApp}
              className="mt-0.5 flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-rose-300 transition-colors hover:bg-rose-500/20 hover:text-rose-200"
            >
              <Power className="h-3.5 w-3.5" />
              <span>退出 Weather</span>
            </button>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
