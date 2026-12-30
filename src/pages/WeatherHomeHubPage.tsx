import React, { useEffect, useMemo, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  CalendarDays,
  CloudSun,
  MapPin,
  Radar,
} from "lucide-react";
import { AlertsPage } from "@/pages/AlertsPage";
import { CitiesPage } from "@/pages/CitiesPage";
import { ForecastPage } from "@/pages/ForecastPage";
import { OverviewPage } from "@/pages/OverviewPage";
import { RadarPage } from "@/pages/RadarPage";
import { useV2Store } from "@/stores/useV2Store";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type { WeatherHomeSubTab } from "@/types/v2";
import type { DetailTab } from "@/types/weather";

interface HomeSubTabItem {
  id: WeatherHomeSubTab;
  labelZh: string;
  labelEn: string;
  icon: React.ComponentType<{ className?: string }>;
}

const HOME_SUB_TABS: HomeSubTabItem[] = [
  { id: "overview", labelZh: "概览", labelEn: "Overview", icon: CloudSun },
  { id: "forecast", labelZh: "预报", labelEn: "Forecast", icon: CalendarDays },
  { id: "radar", labelZh: "天气雷达", labelEn: "Radar", icon: Radar },
  {
    id: "alerts",
    labelZh: "气象预警",
    labelEn: "Alerts",
    icon: AlertTriangle,
  },
  { id: "cities", labelZh: "城市管理", labelEn: "Cities", icon: MapPin },
];

export function isWeatherHomeSubTab(tab: DetailTab): tab is WeatherHomeSubTab {
  return (
    tab === "overview" ||
    tab === "forecast" ||
    tab === "radar" ||
    tab === "alerts" ||
    tab === "cities"
  );
}

export function WeatherHomeHubPage() {
  const homeSubTab = useV2Store((s) => s.homeSubTab);
  const setHomeSubTab = useV2Store((s) => s.setHomeSubTab);

  const settings = useWeatherStore((s) => s.settings);
  const activeTab = useWeatherStore((s) => s.activeTab);
  const setActiveTab = useWeatherStore((s) => s.setActiveTab);
  const cities = useWeatherStore((s) => s.cities);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const alertsByCity = useWeatherStore((s) => s.alertsByCity);

  const isZh = settings.language !== "en-US";
  const prevActiveTabRef = useRef<DetailTab>(activeTab);

  // Keep homeSubTab synced when child pages (e.g. OverviewPage -> "查看 16 天完整预报" or alert banners)
  // trigger useWeatherStore.setActiveTab directly.
  useEffect(() => {
    if (prevActiveTabRef.current !== activeTab) {
      prevActiveTabRef.current = activeTab;
      if (isWeatherHomeSubTab(activeTab) && activeTab !== homeSubTab) {
        setHomeSubTab(activeTab);
      }
    }
  }, [activeTab, homeSubTab, setHomeSubTab]);

  const activeAlertCount = useMemo(() => {
    if (activeCityId === null) return 0;
    return alertsByCity[activeCityId]?.activeAlerts.length ?? 0;
  }, [activeCityId, alertsByCity]);

  const handleSelectSubTab = (tab: WeatherHomeSubTab) => {
    prevActiveTabRef.current = tab;
    setHomeSubTab(tab);
    setActiveTab(tab);
  };

  const renderSubView = () => {
    switch (homeSubTab) {
      case "overview":
        return <OverviewPage />;
      case "forecast":
        return <ForecastPage />;
      case "radar":
        return <RadarPage />;
      case "alerts":
        return <AlertsPage />;
      case "cities":
        return <CitiesPage />;
    }
  };

  return (
    <div className="space-y-4 min-h-full" data-testid="weather-home-hub">
      {/* Compact Apple-Style Glass Sub-Tab Pill Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <nav
          aria-label={isZh ? "天气主页子导航" : "Weather Home navigation"}
          data-testid="weather-home-subtabs"
          className="inline-flex flex-wrap items-center gap-1 rounded-full border border-white/16 bg-black/24 p-1 backdrop-blur-xl shadow-[0_8px_24px_rgba(0,0,0,0.22),inset_0_1px_0_rgba(255,255,255,0.12)]"
        >
          {HOME_SUB_TABS.map((item) => {
            const Icon = item.icon;
            const isActive = homeSubTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectSubTab(item.id)}
                aria-current={isActive ? "page" : undefined}
                data-subtab={item.id}
                className={`relative inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/75 ${
                  isActive
                    ? "bg-white/22 text-white border border-white/24 shadow-[0_2px_10px_rgba(0,0,0,0.22),inset_0_1px_0_rgba(255,255,255,0.26)]"
                    : "text-white/70 hover:text-white hover:bg-white/10 border border-transparent"
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isActive ? "text-sky-300" : "text-white/60"
                  }`}
                />
                <span>{isZh ? item.labelZh : item.labelEn}</span>

                {item.id === "alerts" && activeAlertCount > 0 && (
                  <span
                    className="min-w-[17px] h-[17px] px-1 rounded-full bg-rose-500/88 text-white text-[10px] font-semibold inline-flex items-center justify-center tabular-nums shadow-sm"
                    aria-label={
                      isZh
                        ? `${activeAlertCount} 条生效预警`
                        : `${activeAlertCount} active alerts`
                    }
                  >
                    {activeAlertCount}
                  </span>
                )}

                {item.id === "cities" && cities.length > 0 && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white/12 text-white/75 tabular-nums leading-none">
                    {cities.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Active Core Weather Sub-View */}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={homeSubTab}
          initial={
            settings.reduceMotion ? { opacity: 1 } : { opacity: 0, y: 5 }
          }
          animate={{ opacity: 1, y: 0 }}
          exit={
            settings.reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }
          }
          transition={{ duration: settings.reduceMotion ? 0.01 : 0.14 }}
          className="min-h-0"
        >
          {renderSubView()}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

export default WeatherHomeHubPage;
