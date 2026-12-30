import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Bot, ShieldCheck, Sparkles } from "lucide-react";
import { ConfidencePage } from "@/pages/ConfidencePage";
import { LifestylePage } from "@/pages/LifestylePage";
import { useV2Store } from "@/stores/useV2Store";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type { IntelligenceSubTab } from "@/types/v2";

interface HubTabItem {
  id: IntelligenceSubTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const HUB_TABS: HubTabItem[] = [
  {
    id: "lifestyle",
    label: "生活建议 (Lifestyle)",
    icon: Sparkles,
  },
  {
    id: "confidence",
    label: "可信度中心 (Confidence)",
    icon: ShieldCheck,
  },
];

export const IntelligenceHubPage: React.FC = () => {
  const intelligenceSubTab = useV2Store((s) => s.intelligenceSubTab);
  const setIntelligenceSubTab = useV2Store((s) => s.setIntelligenceSubTab);
  const copilotSidebarOpen = useV2Store((s) => s.copilotSidebarOpen);
  const toggleCopilotSidebar = useV2Store((s) => s.toggleCopilotSidebar);
  const reduceMotion = useWeatherStore((s) => s.settings.reduceMotion);

  return (
    <div className="mx-auto max-w-[1060px] space-y-4">
      {/* Apple-Style Segmented Switcher Header + AI Copilot Sidebar Pill */}
      <div className="glass-card flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 sm:px-4">
        <div
          role="tablist"
          aria-label="气象智能中心功能切换"
          className="inline-flex flex-wrap items-center gap-1 rounded-full border border-white/15 bg-black/25 p-1 backdrop-blur-md"
        >
          {HUB_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = intelligenceSubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setIntelligenceSubTab(tab.id)}
                className={`relative inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/75 ${
                  isActive
                    ? "bg-white/22 text-white shadow-[0_2px_10px_rgba(0,0,0,0.22),inset_0_1px_0_rgba(255,255,255,0.28)]"
                    : "text-white/65 hover:bg-white/[0.08] hover:text-white/95"
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 ${isActive ? "text-sky-300" : "text-white/55"}`}
                  aria-hidden="true"
                />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={toggleCopilotSidebar}
          aria-pressed={copilotSidebarOpen}
          className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium backdrop-blur-md transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/75 ${
            copilotSidebarOpen
              ? "border-sky-300/45 bg-sky-400/25 text-sky-50 shadow-[0_4px_16px_rgba(56,189,248,0.28)]"
              : "border-white/18 bg-white/[0.12] text-white/90 hover:border-white/28 hover:bg-white/[0.2]"
          }`}
        >
          <Bot
            className={`h-3.5 w-3.5 ${copilotSidebarOpen ? "text-sky-200" : "text-sky-300"}`}
            aria-hidden="true"
          />
          <span>AI Copilot 侧边栏</span>
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              copilotSidebarOpen
                ? "bg-emerald-300 shadow-[0_0_6px_rgba(52,211,153,0.9)]"
                : "bg-white/35"
            }`}
            aria-hidden="true"
          />
        </button>
      </div>

      {/* Sub-Page Content */}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={intelligenceSubTab}
          initial={reduceMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
          transition={{ duration: reduceMotion ? 0.01 : 0.16 }}
        >
          {intelligenceSubTab === "confidence" ? (
            <ConfidencePage />
          ) : (
            <LifestylePage />
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
};

export default IntelligenceHubPage;
