import React, { useCallback, useEffect, useMemo, useState } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  X,
  XCircle,
} from "lucide-react";
import { WeatherBackground } from "@/animations/WeatherBackground";
import { useAutoRefreshAndWindowLifecycle } from "@/hooks/useWindowInteraction";
import { DetailShell } from "@/pages/DetailShell";
import { isWeatherHomeSubTab } from "@/pages/WeatherHomeHubPage";
import { isTauriRuntime } from "@/services/ipc";
import { useV2Store } from "@/stores/useV2Store";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type { WeatherEvent } from "@/types/v2";
import type { DetailTab, WindowMode } from "@/types/weather";
import { getWmoInfo, type WeatherScene } from "@/utils/wmo";
import { CompactWidget } from "@/widgets/CompactWidget";
import { ContextMenu } from "@/widgets/ContextMenu";
import { ExpandedWidget } from "@/widgets/ExpandedWidget";

function isValidWindowMode(value: unknown): value is WindowMode {
  return value === "compact" || value === "expanded" || value === "detail";
}

function isValidWeatherScene(value: string): value is WeatherScene {
  return (
    value === "clear" ||
    value === "partly-cloudy" ||
    value === "cloudy" ||
    value === "fog" ||
    value === "rain" ||
    value === "snow" ||
    value === "thunderstorm"
  );
}

function syncLegacyTabToV2(tab: DetailTab): void {
  const v2 = useV2Store.getState();
  if (isWeatherHomeSubTab(tab)) {
    v2.setPrimarySection("home");
    v2.setHomeSubTab(tab);
  } else if (tab === "history") {
    v2.setPrimarySection("time_machine");
  } else if (tab === "settings") {
    v2.setPrimarySection("settings");
  } else if (tab === "ai") {
    v2.setCopilotSidebarOpen(true);
  }
}

export function App() {
  const initialized = useWeatherStore((s) => s.initialized);
  const settings = useWeatherStore((s) => s.settings);
  const windowMode = useWeatherStore((s) => s.windowMode);
  const windowFocused = useWeatherStore((s) => s.windowFocused);
  const windowVisible = useWeatherStore((s) => s.windowVisible);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const weatherByCity = useWeatherStore((s) => s.weatherByCity);
  const toastMessage = useWeatherStore((s) => s.toastMessage);
  const initialize = useWeatherStore((s) => s.initialize);
  const clearToast = useWeatherStore((s) => s.clearToast);

  const ambientState = useV2Store((s) => s.ambientState);

  const [contextMenuPos, setContextMenuPos] = useState<{
    x: number;
    y: number;
  } | null>(null);

  const handleCloseContextMenu = useCallback(() => {
    setContextMenuPos(null);
  }, []);

  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenuPos({ x: e.clientX, y: e.clientY });
  }, []);

  // Initialize v1.0.0 store, map any legacy initial tab, hydrate v2.0.0 E2E bridge,
  // and load initial Desktop Ambient state when running in Tauri.
  useEffect(() => {
    let cancelled = false;

    const boot = async () => {
      await initialize();
      if (cancelled) return;

      const weatherState = useWeatherStore.getState();
      if (weatherState.activeTab !== "overview") {
        syncLegacyTabToV2(weatherState.activeTab);
      }

      // Hydrate optional Playwright v2 test bridge (explicit v2 test state takes precedence)
      useV2Store.getState().hydrateV2Bridge();

      if (isTauriRuntime()) {
        void useV2Store
          .getState()
          .loadAmbientState(weatherState.activeCityId);
      }
    };

    void boot();

    return () => {
      cancelled = true;
    };
  }, [initialize]);

  // Keep Ambient theme state refreshed when switching active cities in Tauri runtime
  useEffect(() => {
    if (!initialized || !isTauriRuntime()) {
      return;
    }
    void useV2Store.getState().loadAmbientState(activeCityId);
  }, [initialized, activeCityId]);

  // Synchronize legacy cross-mode navigation (CompactWidget / ExpandedWidget / ContextMenu / OverviewPage)
  useEffect(() => {
    const unsub = useWeatherStore.subscribe((state, prevState) => {
      if (!prevState.initialized) return;

      if (state.activeTab !== prevState.activeTab) {
        syncLegacyTabToV2(state.activeTab);
      } else if (
        state.windowMode === "detail" &&
        prevState.windowMode !== "detail" &&
        state.activeTab === "ai"
      ) {
        useV2Store.getState().setCopilotSidebarOpen(true);
      }
    });
    return unsub;
  }, []);

  // Attach focus/visibility tracking, bounds persistence, auto-refresh, and Escape lifecycle
  useAutoRefreshAndWindowLifecycle({
    isContextMenuOpen: contextMenuPos !== null,
    onCloseContextMenu: handleCloseContextMenu,
  });

  // Subscribe to Tauri system tray, window visibility, Weather Event Bus & Automation events
  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }

    let disposed = false;
    const unlisteners: UnlistenFn[] = [];

    const setupListeners = async () => {
      try {
        const registered = await Promise.all([
          listen<string>("tray-set-mode", (event) => {
            if (isValidWindowMode(event.payload)) {
              void useWeatherStore.getState().setWindowMode(event.payload);
            }
          }),
          listen("tray-refresh", () => {
            void useWeatherStore.getState().refreshActiveCity();
          }),
          listen("tray-open-settings", () => {
            useV2Store.getState().setPrimarySection("settings");
            void useWeatherStore.getState().setWindowMode("detail", "settings");
          }),
          listen("tray-toggle-top", () => {
            const state = useWeatherStore.getState();
            void state.updateSettings({
              alwaysOnTop: !state.settings.alwaysOnTop,
            });
          }),
          listen("tray-toggle-lock", () => {
            const state = useWeatherStore.getState();
            void state.updateSettings({
              positionLocked: !state.settings.positionLocked,
            });
          }),
          listen<boolean>("window-visibility-changed", (event) => {
            const visible = Boolean(event.payload);
            useWeatherStore.getState().setWindowFocusState(visible, visible);
          }),
          listen<WeatherEvent>("weather-event", (event) => {
            const payload = event.payload;
            if (!payload || typeof payload !== "object") {
              return;
            }
            const v2 = useV2Store.getState();
            v2.pushLiveEvent(payload);

            if (
              payload.eventType === "AmbientThemeChanged" ||
              (payload.eventType === "WeatherUpdated" &&
                v2.ambientState?.autoThemeEnabled)
            ) {
              const targetCityId =
                payload.cityId ?? useWeatherStore.getState().activeCityId;
              void v2.loadAmbientState(targetCityId);
            }
          }),
          listen("automation-expand-widget", () => {
            void useWeatherStore.getState().setWindowMode("expanded");
          }),
        ]);

        if (disposed) {
          registered.forEach((fn) => fn());
        } else {
          unlisteners.push(...registered);
        }
      } catch {
        // Ignore if event bridge is unavailable during shutdown
      }
    };

    void setupListeners();

    return () => {
      disposed = true;
      unlisteners.forEach((fn) => fn());
    };
  }, []);

  const activeTheme = ambientState?.activeTheme ?? null;

  const shouldApplyAmbientGradient = useMemo(() => {
    if (!ambientState || !activeTheme?.gradientCss) {
      return false;
    }
    return (
      !ambientState.autoThemeEnabled ||
      activeTheme.category === "sunrise" ||
      activeTheme.category === "sunset" ||
      activeTheme.category === "custom" ||
      ambientState.currentTimePhase === "sunrise" ||
      ambientState.currentTimePhase === "sunset"
    );
  }, [ambientState, activeTheme]);

  // Determine current weather scene & day/night state for dynamic background
  const { scene, isDay } = useMemo(() => {
    const activeBundle =
      activeCityId !== null ? weatherByCity[activeCityId] : undefined;
    const baseInfo = activeBundle
      ? {
          scene: getWmoInfo(
            activeBundle.current.weatherCode,
            activeBundle.current.isDay
          ).scene,
          isDay: activeBundle.current.isDay,
        }
      : { scene: getWmoInfo(0, true).scene, isDay: true };

    // When the user explicitly pinned a manual Ambient theme, harmonize canvas scene/day phase
    if (ambientState && !ambientState.autoThemeEnabled && activeTheme) {
      const overriddenScene = isValidWeatherScene(activeTheme.triggerScene)
        ? activeTheme.triggerScene
        : baseInfo.scene;
      const overriddenDay =
        activeTheme.timePhase === "night"
          ? false
          : activeTheme.timePhase === "day" ||
              activeTheme.timePhase === "sunrise" ||
              activeTheme.timePhase === "sunset"
            ? true
            : baseInfo.isDay;
      return { scene: overriddenScene, isDay: overriddenDay };
    }

    return baseInfo;
  }, [activeCityId, weatherByCity, ambientState, activeTheme]);

  const effectiveAnimationsEnabled =
    settings.animationsEnabled && activeTheme?.animationIntensity !== "off";
  const effectiveLowPowerMode =
    settings.lowPowerMode ||
    Boolean(ambientState?.lowPowerMode) ||
    activeTheme?.animationIntensity === "low";

  const shellAccentStyle = useMemo<React.CSSProperties | undefined>(() => {
    if (!activeTheme?.accentColor) return undefined;
    return {
      "--color-accent": activeTheme.accentColor,
    } as React.CSSProperties;
  }, [activeTheme?.accentColor]);

  const toastToneClasses = useMemo(() => {
    if (!toastMessage) return "";
    switch (toastMessage.type) {
      case "success":
        return "border-emerald-400/35 bg-slate-900/85 text-emerald-100";
      case "warning":
        return "border-amber-400/35 bg-slate-900/85 text-amber-100";
      case "error":
        return "border-rose-400/40 bg-slate-900/88 text-rose-100";
      case "info":
      default:
        return "border-sky-400/35 bg-slate-900/85 text-sky-50";
    }
  }, [toastMessage]);

  const ToastIcon = useMemo(() => {
    if (!toastMessage) return Info;
    switch (toastMessage.type) {
      case "success":
        return CheckCircle2;
      case "warning":
        return AlertTriangle;
      case "error":
        return XCircle;
      case "info":
      default:
        return Info;
    }
  }, [toastMessage]);

  const toastIconColor = useMemo(() => {
    if (!toastMessage) return "text-sky-300";
    switch (toastMessage.type) {
      case "success":
        return "text-emerald-400";
      case "warning":
        return "text-amber-400";
      case "error":
        return "text-rose-400";
      case "info":
      default:
        return "text-sky-300";
    }
  }, [toastMessage]);

  return (
    <div
      className="w-full h-full p-1.5 bg-transparent relative select-none"
      data-window-mode={windowMode}
      data-ambient-theme={activeTheme?.slug ?? ""}
      data-ambient-phase={ambientState?.currentTimePhase ?? ""}
    >
      <div
        className="relative w-full h-full rounded-[24px] overflow-hidden glass-shell flex flex-col"
        style={shellAccentStyle}
        onContextMenu={handleContextMenu}
      >
        <WeatherBackground
          scene={scene}
          isDay={isDay}
          animationsEnabled={effectiveAnimationsEnabled}
          reduceMotion={settings.reduceMotion}
          lowPowerMode={effectiveLowPowerMode}
          windowFocused={windowFocused}
          windowVisible={windowVisible}
          opacity={settings.widgetOpacity}
          className="absolute inset-0 z-0 pointer-events-none"
        />

        {/* Smooth Ambient Theme Gradient Overlay (manual theme or Sunrise/Sunset solar phase) */}
        {shouldApplyAmbientGradient && activeTheme?.gradientCss && (
          <div
            aria-hidden="true"
            data-testid="ambient-theme-gradient"
            className="absolute inset-0 z-[1] pointer-events-none transition-all duration-700"
            style={{
              background: activeTheme.gradientCss,
              opacity: Math.min(0.72, settings.widgetOpacity * 0.76),
            }}
          />
        )}

        <div className="relative z-10 w-full h-full flex flex-col min-h-0">
          {!initialized ? (
            <div className="w-full h-full flex flex-col items-center justify-center gap-2.5 text-white/80">
              <Loader2 className="w-6 h-6 animate-spin text-sky-300" />
              <span className="text-xs tracking-wide text-white/70">
                正在初始化 Weather...
              </span>
            </div>
          ) : windowMode === "compact" ? (
            <CompactWidget onContextMenu={handleContextMenu} />
          ) : windowMode === "expanded" ? (
            <ExpandedWidget onContextMenu={handleContextMenu} />
          ) : (
            <DetailShell onContextMenu={handleContextMenu} />
          )}
        </div>

        {/* Floating Apple-style Glass Toast Banner */}
        <AnimatePresence>
          {toastMessage && (
            <motion.div
              key={toastMessage.text}
              initial={
                settings.reduceMotion
                  ? { opacity: 1 }
                  : { opacity: 0, y: 12, scale: 0.96 }
              }
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={
                settings.reduceMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: 8, scale: 0.96 }
              }
              transition={{ duration: settings.reduceMotion ? 0.01 : 0.18 }}
              role="status"
              aria-live="polite"
              data-no-drag
              className={`absolute bottom-3 left-1/2 -translate-x-1/2 z-50 max-w-[calc(100%-24px)] flex items-center gap-2 px-3.5 py-2 rounded-2xl border backdrop-blur-xl shadow-2xl ${toastToneClasses}`}
            >
              <ToastIcon className={`w-4 h-4 shrink-0 ${toastIconColor}`} />
              <span className="text-xs leading-snug break-words max-w-[360px]">
                {toastMessage.text}
              </span>
              <button
                type="button"
                onClick={clearToast}
                aria-label="关闭提示"
                className="ml-1 p-0.5 rounded-full text-white/55 hover:text-white hover:bg-white/10 transition-colors shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Floating Context Menu */}
      <ContextMenu
        position={contextMenuPos}
        onClose={handleCloseContextMenu}
      />
    </div>
  );
}

export default App;
