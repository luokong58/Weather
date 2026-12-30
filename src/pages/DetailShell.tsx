import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  BrainCircuit,
  CalendarDays,
  CloudSun,
  Compass,
  History,
  LayoutPanelLeft,
  Lock,
  MapPin,
  MessageSquare,
  Minimize2,
  Navigation,
  Palette,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
  Star,
  Unlock,
  Workflow,
  X,
} from "lucide-react";
import { WeatherIcon } from "@/animations/WeatherIcon";
import { AiCopilotSidebar } from "@/components/AiCopilotSidebar";
import {
  startWindowResize,
  useDirectDragHandle,
} from "@/hooks/useWindowInteraction";
import { AiAssistantPage } from "@/pages/AiAssistantPage";
import { AmbientPage } from "@/pages/AmbientPage";
import { AutomationPage } from "@/pages/AutomationPage";
import { CalendarPage } from "@/pages/CalendarPage";
import { IntelligenceHubPage } from "@/pages/IntelligenceHubPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { TimeMachinePage } from "@/pages/TimeMachinePage";
import { TravelPlannerPage } from "@/pages/TravelPlannerPage";
import {
  isWeatherHomeSubTab,
  WeatherHomeHubPage,
} from "@/pages/WeatherHomeHubPage";
import { weatherIpc } from "@/services/ipc";
import { useV2Store } from "@/stores/useV2Store";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type { PrimaryNavSection, WeatherHomeSubTab } from "@/types/v2";
import type { DetailTab } from "@/types/weather";
import { formatTemperature } from "@/utils/units";
import { getWmoInfo } from "@/utils/wmo";

export interface DetailShellProps {
  onContextMenu: (e: React.MouseEvent) => void;
}

interface PrimaryNavItem {
  id: PrimaryNavSection;
  labelZh: string;
  labelEn: string;
  icon: React.ComponentType<{ className?: string }>;
}

const PRIMARY_NAV_ITEMS: PrimaryNavItem[] = [
  { id: "home", labelZh: "天气主页", labelEn: "Weather Home", icon: CloudSun },
  {
    id: "ambient",
    labelZh: "桌面感知",
    labelEn: "Desktop Ambient",
    icon: Palette,
  },
  {
    id: "intelligence",
    labelZh: "智能洞察",
    labelEn: "Intelligence",
    icon: BrainCircuit,
  },
  {
    id: "time_machine",
    labelZh: "时间机器",
    labelEn: "Time Machine",
    icon: History,
  },
  {
    id: "automation",
    labelZh: "天气自动化",
    labelEn: "Automation",
    icon: Workflow,
  },
  {
    id: "calendar",
    labelZh: "天气日历",
    labelEn: "Calendar",
    icon: CalendarDays,
  },
  {
    id: "travel",
    labelZh: "旅行规划",
    labelEn: "Travel Planner",
    icon: Compass,
  },
  { id: "settings", labelZh: "设置", labelEn: "Settings", icon: Settings },
];

export function DetailShell({ onContextMenu }: DetailShellProps) {
  const isTauri = useWeatherStore((s) => s.isTauri);
  const settings = useWeatherStore((s) => s.settings);
  const activeTab = useWeatherStore((s) => s.activeTab);
  const setActiveTab = useWeatherStore((s) => s.setActiveTab);
  const setWindowMode = useWeatherStore((s) => s.setWindowMode);
  const updateSettings = useWeatherStore((s) => s.updateSettings);
  const cities = useWeatherStore((s) => s.cities);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const selectCity = useWeatherStore((s) => s.selectCity);
  const weatherByCity = useWeatherStore((s) => s.weatherByCity);
  const weatherLoading = useWeatherStore((s) => s.weatherLoading);
  const alertsByCity = useWeatherStore((s) => s.alertsByCity);
  const aiConfig = useWeatherStore((s) => s.aiConfig);
  const refreshActiveCity = useWeatherStore((s) => s.refreshActiveCity);
  const showToast = useWeatherStore((s) => s.showToast);

  const primarySection = useV2Store((s) => s.primarySection);
  const homeSubTab = useV2Store((s) => s.homeSubTab);
  const copilotSidebarOpen = useV2Store((s) => s.copilotSidebarOpen);
  const ambientState = useV2Store((s) => s.ambientState);
  const wallpaperStatus = useV2Store((s) => s.wallpaperStatus);
  const automationRules = useV2Store((s) => s.automationRules);
  const calendarEvents = useV2Store((s) => s.calendarEvents);
  const travelPlans = useV2Store((s) => s.travelPlans);
  const setPrimarySection = useV2Store((s) => s.setPrimarySection);
  const setHomeSubTab = useV2Store((s) => s.setHomeSubTab);
  const setCopilotSidebarOpen = useV2Store((s) => s.setCopilotSidebarOpen);
  const toggleCopilotSidebar = useV2Store((s) => s.toggleCopilotSidebar);

  // Allows viewing the full legacy v1.0.0 AiAssistantPage on demand via "全屏对话"
  const [fullAiOpen, setFullAiOpen] = useState(false);

  const mainScrollRef = useRef<HTMLDivElement | null>(null);
  const prevActiveTabRef = useRef<DetailTab>(activeTab);
  const dragHandle = useDirectDragHandle(settings.positionLocked);
  const isZh = settings.language !== "en-US";

  // Scroll main pane to top when switching views
  useEffect(() => {
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
  }, [primarySection, homeSubTab, fullAiOpen]);

  // Global Ctrl+K / Cmd+K shortcut to toggle docked AI Copilot Sidebar
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setFullAiOpen(false);
        toggleCopilotSidebar();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [toggleCopilotSidebar]);

  // Keep full compatibility when legacy components mutate useWeatherStore.activeTab directly
  useEffect(() => {
    if (prevActiveTabRef.current === activeTab) return;
    prevActiveTabRef.current = activeTab;

    if (isWeatherHomeSubTab(activeTab)) {
      setFullAiOpen(false);
      setPrimarySection("home");
      setHomeSubTab(activeTab);
    } else if (activeTab === "history") {
      setFullAiOpen(false);
      setPrimarySection("time_machine");
    } else if (activeTab === "settings") {
      setFullAiOpen(false);
      setPrimarySection("settings");
    } else if (activeTab === "ai") {
      setCopilotSidebarOpen(true);
    }
  }, [activeTab, setCopilotSidebarOpen, setHomeSubTab, setPrimarySection]);

  const activeCity = useMemo(
    () => cities.find((c) => c.id === activeCityId) ?? null,
    [cities, activeCityId]
  );

  const activeBundle =
    activeCityId !== null ? weatherByCity[activeCityId] : undefined;
  const isRefreshing =
    activeCityId !== null ? Boolean(weatherLoading[activeCityId]) : false;

  const activeAlertCount = useMemo(() => {
    if (activeCityId === null) return 0;
    return alertsByCity[activeCityId]?.activeAlerts.length ?? 0;
  }, [activeCityId, alertsByCity]);

  const enabledAutomationCount = useMemo(
    () => automationRules.filter((r) => r.enabled).length,
    [automationRules]
  );

  const activeWmo = useMemo(() => {
    if (!activeBundle) return null;
    return getWmoInfo(
      activeBundle.current.weatherCode,
      activeBundle.current.isDay
    );
  }, [activeBundle]);

  const navigateHomeSubTab = (subTab: WeatherHomeSubTab) => {
    setFullAiOpen(false);
    setPrimarySection("home");
    setHomeSubTab(subTab);
    prevActiveTabRef.current = subTab;
    setActiveTab(subTab);
  };

  const handleSelectSection = (section: PrimaryNavSection) => {
    setFullAiOpen(false);
    setPrimarySection(section);

    if (section === "home") {
      prevActiveTabRef.current = homeSubTab;
      setActiveTab(homeSubTab);
    } else if (section === "time_machine") {
      prevActiveTabRef.current = "history";
      setActiveTab("history");
    } else if (section === "settings") {
      prevActiveTabRef.current = "settings";
      setActiveTab("settings");
    }
  };

  const handleToggleCopilot = () => {
    if (fullAiOpen) {
      setFullAiOpen(false);
      setCopilotSidebarOpen(true);
      return;
    }
    toggleCopilotSidebar();
  };

  const handleToggleFullAi = () => {
    setFullAiOpen((prev) => {
      const next = !prev;
      if (next) {
        setCopilotSidebarOpen(false);
      }
      return next;
    });
  };

  const handleHideToTray = async () => {
    if (!isTauri) {
      showToast(
        isZh
          ? "隐藏到系统托盘仅在 Windows 桌面客户端生效"
          : "Hide to tray is available in the desktop app",
        "info"
      );
      return;
    }
    try {
      await weatherIpc.hideToTray();
    } catch {
      showToast(
        isZh ? "最小化到托盘失败" : "Failed to hide to system tray",
        "error"
      );
    }
  };

  const renderActivePage = () => {
    if (fullAiOpen) {
      return (
        <div className="space-y-3" data-testid="full-ai-chat-view">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/12">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-sky-300" />
              <span className="text-sm font-semibold text-white/95">
                {isZh
                  ? "AI 天气助手 · 全屏对话"
                  : "AI Weather Assistant · Full Screen"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setFullAiOpen(false);
                  setCopilotSidebarOpen(true);
                }}
                className="px-2.5 py-1 rounded-lg text-xs text-sky-200 hover:text-white bg-sky-400/18 hover:bg-sky-400/28 border border-sky-300/30 transition-colors"
              >
                {isZh ? "切回右侧 Copilot" : "Switch to Copilot Sidebar"}
              </button>
              <button
                type="button"
                onClick={() => setFullAiOpen(false)}
                className="px-2.5 py-1 rounded-lg text-xs text-white/80 hover:text-white bg-white/10 hover:bg-white/18 border border-white/14 transition-colors"
              >
                {isZh ? "返回当前视图" : "Back"}
              </button>
            </div>
          </div>
          <AiAssistantPage />
        </div>
      );
    }

    switch (primarySection) {
      case "home":
        return <WeatherHomeHubPage />;
      case "ambient":
        return <AmbientPage />;
      case "intelligence":
        return <IntelligenceHubPage />;
      case "time_machine":
        return <TimeMachinePage />;
      case "automation":
        return <AutomationPage />;
      case "calendar":
        return <CalendarPage />;
      case "travel":
        return <TravelPlannerPage />;
      case "settings":
        return <SettingsPage />;
    }
  };

  const motionKey = fullAiOpen ? "full-ai" : primarySection;

  return (
    <div
      className="relative w-full h-full flex flex-col overflow-hidden text-white"
      onContextMenu={onContextMenu}
    >
      {/* Custom Frameless Top Drag Bar */}
      <header
        {...dragHandle}
        className={`h-12 shrink-0 px-4 flex items-center justify-between gap-3 border-b border-white/12 bg-black/20 backdrop-blur-md ${
          settings.positionLocked
            ? "cursor-default"
            : "cursor-grab active:cursor-grabbing"
        }`}
      >
        {/* Left: Brand Logo + Active City Quick Indicator */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-7 h-7 rounded-xl bg-gradient-to-br from-sky-400/90 via-blue-500/85 to-indigo-600/90 border border-white/25 shadow-md flex items-center justify-center">
              <CloudSun className="w-4 h-4 text-white" />
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-sm font-semibold tracking-tight text-white/95">
                Weather
              </span>
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-sky-400/20 text-sky-200 border border-sky-300/30">
                v2.0
              </span>
            </div>
          </div>

          <div className="h-4 w-px bg-white/15 shrink-0" />

          {/* Active City Indicator */}
          {activeCity ? (
            <button
              type="button"
              data-no-drag
              onClick={() => navigateHomeSubTab("overview")}
              className="flex items-center gap-2 px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/16 border border-white/12 transition-colors min-w-0 max-w-[260px]"
              title={
                isZh
                  ? "返回当前城市天气概览"
                  : "Go to current city overview"
              }
            >
              {activeBundle ? (
                <WeatherIcon
                  weatherCode={activeBundle.current.weatherCode}
                  isDay={activeBundle.current.isDay}
                  size={18}
                  animated={false}
                  className="shrink-0"
                />
              ) : (
                <MapPin className="w-3.5 h-3.5 text-sky-300 shrink-0" />
              )}
              <span className="text-xs font-medium text-white/95 truncate">
                {activeCity.localName || activeCity.name}
              </span>
              {activeBundle && (
                <>
                  <span className="text-xs font-semibold text-sky-200 tabular-nums shrink-0">
                    {formatTemperature(
                      activeBundle.current.temperature2m,
                      settings.temperatureUnit
                    )}
                  </span>
                  {activeWmo && (
                    <span className="text-[11px] text-white/65 truncate hidden xl:inline">
                      {isZh ? activeWmo.labelZh : activeWmo.labelEn}
                    </span>
                  )}
                  {activeBundle.isStale && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-400/20 text-amber-200 border border-amber-300/30 shrink-0">
                      {isZh ? "缓存" : "Stale"}
                    </span>
                  )}
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              data-no-drag
              onClick={() => navigateHomeSubTab("cities")}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/15 border border-white/12 text-xs text-white/75 transition-colors"
            >
              <Plus className="w-3.5 h-3.5 text-sky-300" />
              <span>{isZh ? "添加城市" : "Add City"}</span>
            </button>
          )}
        </div>

        {/* Right: AI Copilot Toggle + Full AI Chat + Window & Mode Controls */}
        <div
          className="flex items-center gap-1.5 shrink-0"
          data-no-drag
        >
          {/* Glowing AI Copilot Toggle Pill (Ctrl+K) */}
          <button
            type="button"
            onClick={handleToggleCopilot}
            aria-pressed={copilotSidebarOpen}
            data-testid="toggle-ai-copilot-btn"
            title={
              isZh
                ? "打开/收起 AI Copilot 侧边栏 (Ctrl+K)"
                : "Toggle AI Copilot Sidebar (Ctrl+K)"
            }
            className={`h-7 px-2.5 rounded-full flex items-center gap-1.5 text-xs font-medium border transition-all duration-150 ${
              copilotSidebarOpen
                ? "bg-gradient-to-r from-sky-400/35 via-blue-500/35 to-indigo-500/35 text-white border-sky-300/60 shadow-[0_0_16px_rgba(56,189,248,0.45)]"
                : "bg-gradient-to-r from-sky-400/18 via-blue-500/16 to-indigo-500/18 hover:from-sky-400/28 hover:to-indigo-500/28 text-sky-100 border-sky-300/35 shadow-[0_0_12px_rgba(56,189,248,0.22)]"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-sky-200 shrink-0" />
            <span>AI Copilot</span>
            {aiConfig.hasApiKey && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)] shrink-0"
                title={isZh ? "外部 AI API 已连接" : "External AI API connected"}
              />
            )}
            <kbd className="hidden lg:inline-flex items-center px-1 py-0.2 rounded bg-black/28 border border-white/15 text-[9.5px] font-mono text-white/70">
              Ctrl+K
            </kbd>
          </button>

          {/* Full-screen Legacy AI Assistant Chat Toggle */}
          <button
            type="button"
            onClick={handleToggleFullAi}
            aria-pressed={fullAiOpen}
            data-testid="toggle-full-ai-btn"
            title={
              isZh
                ? "打开全屏 AI 对话页面"
                : "Open full-screen AI chat workspace"
            }
            className={`h-7 px-2 rounded-lg flex items-center gap-1 text-xs border transition-colors ${
              fullAiOpen
                ? "bg-indigo-400/30 text-white border-indigo-300/50"
                : "bg-white/8 hover:bg-white/16 text-white/78 hover:text-white border-white/12"
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5 text-sky-300 shrink-0" />
            <span className="hidden md:inline">
              {isZh ? "全屏对话" : "Full AI"}
            </span>
          </button>

          <div className="h-4 w-px bg-white/15 mx-0.5" />

          <button
            type="button"
            onClick={() => void refreshActiveCity()}
            disabled={isRefreshing || activeCityId === null}
            title={isZh ? "刷新当前城市天气" : "Refresh weather"}
            aria-label={isZh ? "刷新天气" : "Refresh weather"}
            className="h-7 w-7 rounded-lg flex items-center justify-center text-white/75 hover:text-white hover:bg-white/14 disabled:opacity-40 transition-colors"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin text-sky-300" : ""}`}
            />
          </button>

          <button
            type="button"
            onClick={() =>
              void updateSettings({ alwaysOnTop: !settings.alwaysOnTop })
            }
            title={
              settings.alwaysOnTop
                ? isZh
                  ? "取消始终置顶"
                  : "Unpin window"
                : isZh
                  ? "始终置顶"
                  : "Always on top"
            }
            aria-label={isZh ? "切换始终置顶" : "Toggle always on top"}
            className={`h-7 w-7 rounded-lg flex items-center justify-center transition-colors ${
              settings.alwaysOnTop
                ? "bg-sky-400/25 text-sky-200 border border-sky-300/35"
                : "text-white/70 hover:text-white hover:bg-white/14"
            }`}
          >
            {settings.alwaysOnTop ? (
              <Pin className="w-3.5 h-3.5" />
            ) : (
              <PinOff className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() =>
              void updateSettings({ positionLocked: !settings.positionLocked })
            }
            title={
              settings.positionLocked
                ? isZh
                  ? "解锁窗口位置与缩放"
                  : "Unlock window position"
                : isZh
                  ? "锁定窗口位置与缩放"
                  : "Lock window position"
            }
            aria-label={isZh ? "切换锁定位置" : "Toggle position lock"}
            className={`h-7 w-7 rounded-lg flex items-center justify-center transition-colors ${
              settings.positionLocked
                ? "bg-amber-400/25 text-amber-200 border border-amber-300/35"
                : "text-white/70 hover:text-white hover:bg-white/14"
            }`}
          >
            {settings.positionLocked ? (
              <Lock className="w-3.5 h-3.5" />
            ) : (
              <Unlock className="w-3.5 h-3.5" />
            )}
          </button>

          <div className="h-4 w-px bg-white/15 mx-0.5" />

          {/* Mode Switchers */}
          <button
            type="button"
            onClick={() => void setWindowMode("compact")}
            title={isZh ? "切换到紧凑桌面小组件" : "Switch to Compact Widget"}
            className="h-7 px-2.5 rounded-lg flex items-center gap-1.5 text-xs text-white/80 hover:text-white bg-white/8 hover:bg-white/16 border border-white/12 transition-colors"
          >
            <Minimize2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">
              {isZh ? "紧凑小组件" : "Compact"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void setWindowMode("expanded")}
            title={isZh ? "切换到展开天气卡片" : "Switch to Expanded Card"}
            className="h-7 px-2.5 rounded-lg flex items-center gap-1.5 text-xs text-white/80 hover:text-white bg-white/8 hover:bg-white/16 border border-white/12 transition-colors"
          >
            <LayoutPanelLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">
              {isZh ? "展开卡片" : "Expanded"}
            </span>
          </button>

          <div className="h-4 w-px bg-white/15 mx-0.5" />

          {/* Hide-to-Tray Close Button */}
          <button
            type="button"
            onClick={() => void handleHideToTray()}
            title={isZh ? "隐藏到系统托盘" : "Hide to System Tray"}
            aria-label={isZh ? "隐藏到系统托盘" : "Hide to System Tray"}
            className="h-7 w-7 rounded-lg flex items-center justify-center text-white/75 hover:text-white hover:bg-rose-500/30 hover:border-rose-400/40 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Body: Left Translucent Sidebar + Center Scrollable Workspace + Optional Right Docked AI Copilot */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Translucent Sidebar (~214px) */}
        <aside className="w-[214px] shrink-0 flex flex-col border-r border-white/12 bg-black/18 backdrop-blur-md">
          {/* 8 Primary v2.0.0 Navigation Sections */}
          <nav
            aria-label={isZh ? "主功能导航" : "Main navigation"}
            className="p-2.5 space-y-1 shrink-0"
          >
            {PRIMARY_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = !fullAiOpen && primarySection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectSection(item.id)}
                  aria-current={isActive ? "page" : undefined}
                  data-nav-section={item.id}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-medium transition-all ${
                    isActive
                      ? "bg-white/20 text-white shadow-sm border border-white/20"
                      : "text-white/72 hover:text-white hover:bg-white/10 border border-transparent"
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? "text-sky-300" : "text-white/65"
                      }`}
                    />
                    <span className="truncate">
                      {isZh ? item.labelZh : item.labelEn}
                    </span>
                  </span>

                  {/* Contextual Badges */}
                  {item.id === "home" && activeAlertCount > 0 && (
                    <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-rose-500/85 text-white text-[10px] font-semibold flex items-center justify-center tabular-nums shadow-sm">
                      {activeAlertCount}
                    </span>
                  )}

                  {item.id === "ambient" &&
                    (wallpaperStatus?.active && !wallpaperStatus.paused ? (
                      <span
                        className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)] shrink-0"
                        title={isZh ? "动态壁纸运行中" : "Dynamic wallpaper active"}
                      />
                    ) : ambientState?.activeTheme ? (
                      <span
                        className="w-2 h-2 rounded-full shrink-0 border border-white/30"
                        style={{
                          backgroundColor: ambientState.activeTheme.accentColor,
                        }}
                        title={ambientState.activeTheme.name}
                      />
                    ) : null)}

                  {item.id === "automation" && enabledAutomationCount > 0 && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white/10 text-white/70 tabular-nums">
                      {enabledAutomationCount}
                    </span>
                  )}

                  {item.id === "calendar" && calendarEvents.length > 0 && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white/10 text-white/70 tabular-nums">
                      {calendarEvents.length}
                    </span>
                  )}

                  {item.id === "travel" && travelPlans.length > 0 && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white/10 text-white/70 tabular-nums">
                      {travelPlans.length}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Divider */}
          <div className="mx-3 border-t border-white/12" />

          {/* Compact Favorite Cities Quick-Switcher */}
          <div className="flex-1 min-h-0 flex flex-col p-2.5">
            <div className="flex items-center justify-between px-1.5 mb-2 shrink-0">
              <span className="text-[11px] font-medium uppercase tracking-wider text-white/50">
                {isZh ? "我的城市" : "Saved Cities"}
              </span>
              <button
                type="button"
                onClick={() => navigateHomeSubTab("cities")}
                title={isZh ? "管理与添加城市" : "Manage cities"}
                aria-label={isZh ? "添加城市" : "Add city"}
                className="p-1 rounded-lg text-white/55 hover:text-white hover:bg-white/12 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto weather-scroll space-y-1 pr-0.5">
              {cities.length === 0 ? (
                <div className="px-2.5 py-4 rounded-xl bg-white/5 border border-white/10 text-center space-y-2">
                  <p className="text-[11px] text-white/55">
                    {isZh ? "暂未添加关注城市" : "No cities saved yet"}
                  </p>
                  <button
                    type="button"
                    onClick={() => navigateHomeSubTab("cities")}
                    className="text-[11px] text-sky-300 hover:text-sky-200 font-medium"
                  >
                    {isZh ? "前往添加 →" : "Add a city →"}
                  </button>
                </div>
              ) : (
                cities.map((city) => {
                  const bundle = weatherByCity[city.id];
                  const isSelected = city.id === activeCityId;
                  const cityAlerts =
                    alertsByCity[city.id]?.activeAlerts.length ?? 0;

                  return (
                    <button
                      key={city.id}
                      type="button"
                      onClick={() => void selectCity(city.id)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left transition-all ${
                        isSelected
                          ? "bg-white/18 border border-white/22 shadow-sm"
                          : "bg-white/[0.04] hover:bg-white/10 border border-transparent"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {bundle ? (
                          <WeatherIcon
                            weatherCode={bundle.current.weatherCode}
                            isDay={bundle.current.isDay}
                            size={18}
                            animated={false}
                            className="shrink-0"
                          />
                        ) : (
                          <MapPin className="w-3.5 h-3.5 text-white/45 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1">
                            <span className="text-xs font-medium text-white/92 truncate">
                              {city.localName || city.name}
                            </span>
                            {city.isDefault && (
                              <Star className="w-2.5 h-2.5 text-amber-300 fill-amber-300 shrink-0" />
                            )}
                            {city.isAutoLocated && (
                              <Navigation className="w-2.5 h-2.5 text-sky-300 shrink-0" />
                            )}
                          </div>
                          {cityAlerts > 0 && (
                            <span className="text-[10px] text-rose-300">
                              {isZh
                                ? `${cityAlerts} 条预警`
                                : `${cityAlerts} alert${cityAlerts > 1 ? "s" : ""}`}
                            </span>
                          )}
                        </div>
                      </div>

                      <span className="text-xs font-semibold text-white/90 tabular-nums shrink-0">
                        {bundle
                          ? formatTemperature(
                              bundle.current.temperature2m,
                              settings.temperatureUnit
                            )
                          : "--"}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </aside>

        {/* Center Main Content Pane */}
        <main
          ref={mainScrollRef}
          className="flex-1 min-w-0 min-h-0 overflow-y-auto weather-scroll p-5"
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={motionKey}
              initial={
                settings.reduceMotion ? { opacity: 1 } : { opacity: 0, y: 6 }
              }
              animate={{ opacity: 1, y: 0 }}
              exit={
                settings.reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }
              }
              transition={{ duration: settings.reduceMotion ? 0.01 : 0.16 }}
              className="min-h-full"
            >
              {renderActivePage()}
            </motion.div>
          </AnimatePresence>
        </main>

        {/* Right Docked AI Copilot Sidebar */}
        <AnimatePresence initial={false}>
          {copilotSidebarOpen && (
            <motion.div
              key="ai-copilot-dock"
              initial={
                settings.reduceMotion ? { opacity: 1 } : { opacity: 0, x: 24 }
              }
              animate={{ opacity: 1, x: 0 }}
              exit={
                settings.reduceMotion ? { opacity: 0 } : { opacity: 0, x: 24 }
              }
              transition={{
                duration: settings.reduceMotion ? 0.01 : 0.18,
                ease: "easeOut",
              }}
              className="shrink-0 h-full min-h-0 flex"
            >
              <AiCopilotSidebar />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* South-East Resize Grip (active only when window position is unlocked) */}
      {!settings.positionLocked && (
        <div
          role="presentation"
          data-no-drag
          title={isZh ? "拖动调整窗口大小" : "Drag to resize window"}
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            void startWindowResize("SouthEast", settings.positionLocked);
          }}
          className="absolute bottom-1 right-1 z-30 w-5 h-5 flex items-end justify-end p-1 cursor-nwse-resize text-white/35 hover:text-white/80 transition-colors"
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

export default DetailShell;
