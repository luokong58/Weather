import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  CloudRain,
  Copy,
  Cpu,
  Database,
  GitCompareArrows,
  History,
  Info,
  KeyRound,
  MapPin,
  Plane,
  Plus,
  RefreshCw,
  ScrollText,
  Send,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import { GlassBadge, GlassButton } from "@/components/GlassPrimitives";
import { useV2Store } from "@/stores/useV2Store";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type { AiActionLog, ProactiveInsight } from "@/types/v2";
import type { AiAskRequest, AiMessage, City } from "@/types/weather";
import { formatTemperature } from "@/utils/units";
import { getWmoInfo } from "@/utils/wmo";

export interface AiCopilotSidebarProps {
  className?: string;
}

interface QuickScenarioChip {
  id: string;
  label: string;
  intent: "summary" | "compare" | "clothing" | "history" | "rain_risk" | "travel";
  icon: React.ComponentType<{ className?: string }>;
}

const QUICK_SCENARIOS: QuickScenarioChip[] = [
  { id: "summary", label: "今日总结", intent: "summary", icon: Sun },
  { id: "compare", label: "多城对比", intent: "compare", icon: GitCompareArrows },
  { id: "lifestyle", label: "生活建议", intent: "clothing", icon: ShieldCheck },
  { id: "history", label: "历史天气", intent: "history", icon: History },
  { id: "rain_risk", label: "降雨风险", intent: "rain_risk", icon: CloudRain },
  { id: "travel", label: "旅行建议", intent: "travel", icon: Plane },
];

const INTENT_LABELS: Record<string, string> = {
  summary: "今日总结",
  clothing: "穿衣建议",
  commute: "通勤出行",
  exercise: "户外运动",
  laundry: "洗晒建议",
  rain_risk: "降雨风险",
  compare: "多城对比",
  travel: "旅行建议",
  history: "历史天气",
  lifestyle: "生活建议",
  commute_briefing: "通勤简报",
  general: "自由问答",
};

function getCityDisplayName(city: City): string {
  return city.localName?.trim() || city.name;
}

function formatLocalYmd(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getRecentHistoryRange(days: number): { start: string; end: string } {
  const end = new Date();
  end.setDate(end.getDate() - 1);
  const start = new Date(end);
  start.setDate(end.getDate() - Math.max(0, days - 1));
  return {
    start: formatLocalYmd(start),
    end: formatLocalYmd(end),
  };
}

function formatTimestamp(isoString: string): string {
  if (!isoString) return "";
  try {
    const dt = new Date(isoString);
    if (Number.isNaN(dt.getTime())) {
      return isoString.slice(0, 16).replace("T", " ");
    }
    const now = new Date();
    const sameDay =
      dt.getFullYear() === now.getFullYear() &&
      dt.getMonth() === now.getMonth() &&
      dt.getDate() === now.getDate();

    if (sameDay) {
      return new Intl.DateTimeFormat("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(dt);
    }

    return new Intl.DateTimeFormat("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(dt);
  } catch {
    return isoString.slice(0, 16);
  }
}

function prettyPrintJson(raw: string): string {
  try {
    const parsed: unknown = JSON.parse(raw);
    return JSON.stringify(parsed, null, 2);
  } catch {
    return raw;
  }
}

function getIntentLabel(intent: string): string {
  const key = intent.trim().toLowerCase();
  return INTENT_LABELS[key] ?? (intent.trim() || "问答");
}

function renderInlineBold(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function FormattedCopilotText({ content }: { content: string }) {
  const lines = content.split(/\r?\n/);

  return (
    <div className="space-y-1 text-[12.5px] leading-relaxed text-white/92 select-text">
      {lines.map((line, index) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={index} className="h-1" />;
        }

        const headingMatch = trimmed.match(/^#{1,3}\s+(.+)$/);
        if (headingMatch) {
          return (
            <div
              key={index}
              className="pt-0.5 text-[12.5px] font-semibold tracking-tight text-sky-200"
            >
              {renderInlineBold(headingMatch[1])}
            </div>
          );
        }

        const quoteMatch = trimmed.match(/^>\s+(.+)$/);
        if (quoteMatch) {
          return (
            <div
              key={index}
              className="border-l-2 border-sky-300/40 pl-2 text-[11px] leading-snug text-white/65"
            >
              {renderInlineBold(quoteMatch[1])}
            </div>
          );
        }

        const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
        if (bulletMatch) {
          return (
            <div key={index} className="flex items-start gap-1.5 pl-0.5">
              <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-sky-300/85" />
              <span className="flex-1 break-words">
                {renderInlineBold(bulletMatch[1])}
              </span>
            </div>
          );
        }

        const numberedMatch = trimmed.match(/^(\d+\.)\s+(.+)$/);
        if (numberedMatch) {
          return (
            <div key={index} className="flex items-start gap-1.5 pl-0.5">
              <span className="shrink-0 font-medium text-sky-300 tabular-nums">
                {numberedMatch[1]}
              </span>
              <span className="flex-1 break-words">
                {renderInlineBold(numberedMatch[2])}
              </span>
            </div>
          );
        }

        return (
          <p key={index} className="break-words">
            {renderInlineBold(line)}
          </p>
        );
      })}
    </div>
  );
}

interface InsightCardProps {
  insight: ProactiveInsight;
  disabled: boolean;
  onAnalyze: (insight: ProactiveInsight) => void;
}

function getSeverityVisuals(severity: string): {
  cardClass: string;
  iconBgClass: string;
  badgeTone: "danger" | "warning" | "info";
  badgeLabel: string;
  buttonClass: string;
  Icon: React.ComponentType<{ className?: string }>;
} {
  const normalized = severity.trim().toLowerCase();
  if (normalized === "warning") {
    return {
      cardClass:
        "border-rose-400/35 bg-gradient-to-br from-rose-500/18 via-rose-500/10 to-slate-950/40",
      iconBgClass: "border-rose-300/35 bg-rose-500/25 text-rose-200",
      badgeTone: "danger",
      badgeLabel: "预警",
      buttonClass:
        "border-rose-300/35 bg-rose-400/18 text-rose-50 hover:bg-rose-400/28 hover:border-rose-200/50",
      Icon: AlertTriangle,
    };
  }
  if (normalized === "advisory") {
    return {
      cardClass:
        "border-amber-300/35 bg-gradient-to-br from-amber-500/16 via-amber-500/8 to-slate-950/40",
      iconBgClass: "border-amber-300/35 bg-amber-400/22 text-amber-200",
      badgeTone: "warning",
      badgeLabel: "提醒",
      buttonClass:
        "border-amber-300/35 bg-amber-400/16 text-amber-50 hover:bg-amber-400/26 hover:border-amber-200/50",
      Icon: AlertCircle,
    };
  }
  return {
    cardClass:
      "border-sky-300/30 bg-gradient-to-br from-sky-500/15 via-sky-500/8 to-slate-950/40",
    iconBgClass: "border-sky-300/35 bg-sky-400/20 text-sky-200",
    badgeTone: "info",
    badgeLabel: "洞察",
    buttonClass:
      "border-sky-300/35 bg-sky-400/16 text-sky-50 hover:bg-sky-400/26 hover:border-sky-200/50",
    Icon: Info,
  };
}

const ProactiveInsightCard: React.FC<InsightCardProps> = ({
  insight,
  disabled,
  onAnalyze,
}) => {
  const { cardClass, iconBgClass, badgeTone, badgeLabel, buttonClass, Icon } =
    getSeverityVisuals(insight.severity);

  return (
    <div
      data-severity={insight.severity}
      className={`rounded-2xl border p-2.5 backdrop-blur-md transition-colors ${cardClass}`}
    >
      <div className="flex items-start gap-2">
        <span
          className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-lg border ${iconBgClass}`}
        >
          <Icon className="h-3 w-3" aria-hidden="true" />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1.5">
            <h4 className="truncate text-[12px] font-semibold leading-snug text-white/95">
              {insight.title}
            </h4>
            <GlassBadge
              tone={badgeTone}
              className="shrink-0 px-1.5 py-0 text-[10px]"
            >
              {badgeLabel}
            </GlassBadge>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-white/78">
            {insight.body}
          </p>

          <div className="mt-2 flex items-center justify-between gap-2">
            <span
              className="truncate text-[10px] text-white/45"
              title={`数据来源：${insight.dataSource}`}
            >
              {insight.dataSource}
            </span>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onAnalyze(insight)}
              className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[10.5px] font-medium transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 ${buttonClass}`}
            >
              <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
              <span>让 Copilot 深入分析</span>
              <ArrowUpRight className="h-2.5 w-2.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

interface CopilotMessageBubbleProps {
  message: AiMessage;
}

const CopilotMessageBubble: React.FC<CopilotMessageBubbleProps> = ({
  message,
}) => {
  const [copied, setCopied] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);

  const isUser = message.role === "user";
  const isAiApi = message.mode === "ai_api";
  const hasContext = Boolean(
    message.weatherContextJson && message.weatherContextJson.trim().length > 0
  );

  const formattedContext = useMemo(() => {
    if (!contextOpen || !message.weatherContextJson) return "";
    return prettyPrintJson(message.weatherContextJson);
  }, [contextOpen, message.weatherContextJson]);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  }, [message.content]);

  if (isUser) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[88%] rounded-2xl rounded-tr-sm border border-sky-300/35 bg-sky-500/28 px-3 py-2 text-white shadow-sm backdrop-blur-md">
          <p className="whitespace-pre-wrap break-words text-[12.5px] leading-relaxed select-text">
            {message.content}
          </p>
          <div className="mt-1 flex justify-end text-[10px] text-sky-100/65 tabular-nums">
            {formatTimestamp(message.createdAt)}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-start">
      <div className="max-w-[94%] rounded-2xl rounded-tl-sm border border-white/14 bg-white/[0.07] px-3 py-2.5 text-white shadow-md backdrop-blur-xl">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <GlassBadge
            tone={isAiApi ? "info" : "warning"}
            className="gap-1 px-2 py-0.5 text-[10px]"
          >
            {isAiApi ? (
              <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
            ) : (
              <Cpu className="h-2.5 w-2.5" aria-hidden="true" />
            )}
            <span>{isAiApi ? "AI API" : "本地规则引擎"}</span>
          </GlassBadge>

          <div className="flex items-center gap-1.5">
            <span className="text-[10px] text-white/45 tabular-nums">
              {formatTimestamp(message.createdAt)}
            </span>
            <button
              type="button"
              onClick={() => void handleCopy()}
              title="复制回答"
              aria-label="复制回答"
              className="rounded-md p-1 text-white/45 transition-colors hover:bg-white/10 hover:text-white"
            >
              {copied ? (
                <Check className="h-3 w-3 text-emerald-300" aria-hidden="true" />
              ) : (
                <Copy className="h-3 w-3" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        <FormattedCopilotText content={message.content} />

        {hasContext && (
          <div className="mt-2 border-t border-white/10 pt-1.5">
            <button
              type="button"
              onClick={() => setContextOpen((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-sky-200/80 transition-colors hover:bg-white/10 hover:text-sky-100"
            >
              {contextOpen ? (
                <ChevronDown className="h-3 w-3" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-3 w-3" aria-hidden="true" />
              )}
              <Database className="h-3 w-3 text-sky-300/80" aria-hidden="true" />
              <span>{contextOpen ? "收起天气上下文" : "查看天气上下文"}</span>
            </button>

            {contextOpen && (
              <pre className="mt-1.5 max-h-36 overflow-auto weather-scroll rounded-xl border border-white/10 bg-slate-950/75 p-2 font-mono text-[10px] leading-relaxed text-sky-100/85 whitespace-pre-wrap break-all select-text">
                {formattedContext}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

interface ActionLogRowProps {
  log: AiActionLog;
}

const ActionLogRow: React.FC<ActionLogRowProps> = ({ log }) => {
  const statusNormalized = log.status.trim().toLowerCase();
  const isSuccess = statusNormalized === "success";
  const isFallback = statusNormalized === "fallback";
  const isAiApi = log.mode === "ai_api";

  const statusTone: "success" | "warning" | "danger" = isSuccess
    ? "success"
    : isFallback
      ? "warning"
      : "danger";

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11px]">
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-medium text-white/90">
            {getIntentLabel(log.intent)}
          </span>
          <span className="truncate font-mono text-[9.5px] text-white/40">
            {log.intent}
          </span>
        </div>

        <GlassBadge
          tone={statusTone}
          className="shrink-0 px-1.5 py-0 text-[9.5px]"
        >
          {log.status}
        </GlassBadge>
      </div>

      {log.summary && (
        <p
          className="mt-0.5 truncate text-[10.5px] text-white/60"
          title={log.summary}
        >
          {log.summary}
        </p>
      )}

      <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-white/50">
        <div className="flex items-center gap-1.5">
          <span
            className={`rounded-full border px-1.5 py-0 text-[9.5px] ${
              isAiApi
                ? "border-sky-300/30 bg-sky-400/15 text-sky-200"
                : "border-amber-300/30 bg-amber-400/15 text-amber-200"
            }`}
          >
            {isAiApi ? "AI API" : "本地规则引擎"}
          </span>
          <span className="tabular-nums text-white/65">{log.latencyMs} ms</span>
        </div>
        <span className="inline-flex items-center gap-1 tabular-nums text-white/45">
          <Clock className="h-2.5 w-2.5" aria-hidden="true" />
          {formatTimestamp(log.createdAt)}
        </span>
      </div>
    </div>
  );
};

export function AiCopilotSidebar({ className = "" }: AiCopilotSidebarProps = {}) {
  const isTauri = useWeatherStore((s) => s.isTauri);
  const cities = useWeatherStore((s) => s.cities);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const weatherByCity = useWeatherStore((s) => s.weatherByCity);
  const settings = useWeatherStore((s) => s.settings);

  const aiConfig = useWeatherStore((s) => s.aiConfig);
  const activeConversationId = useWeatherStore((s) => s.activeConversationId);
  const aiMessages = useWeatherStore((s) => s.aiMessages);
  const aiAsking = useWeatherStore((s) => s.aiAsking);
  const aiError = useWeatherStore((s) => s.aiError);

  const loadAiState = useWeatherStore((s) => s.loadAiState);
  const selectConversation = useWeatherStore((s) => s.selectConversation);
  const askAi = useWeatherStore((s) => s.askAi);
  const setActiveTab = useWeatherStore((s) => s.setActiveTab);
  const showToast = useWeatherStore((s) => s.showToast);

  const copilotSidebarOpen = useV2Store((s) => s.copilotSidebarOpen);
  const copilotBriefingByCity = useV2Store((s) => s.copilotBriefingByCity);
  const copilotLoading = useV2Store((s) => s.copilotLoading);
  const setCopilotSidebarOpen = useV2Store((s) => s.setCopilotSidebarOpen);
  const setPrimarySection = useV2Store((s) => s.setPrimarySection);
  const setHomeSubTab = useV2Store((s) => s.setHomeSubTab);
  const loadCopilotBriefing = useV2Store((s) => s.loadCopilotBriefing);

  const [promptInput, setPromptInput] = useState("");
  const [insightsOpen, setInsightsOpen] = useState(true);
  const [logsOpen, setLogsOpen] = useState(false);

  const isComposingRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const lastRequestRef = useRef<AiAskRequest | null>(null);

  const activeCity = useMemo(() => {
    if (activeCityId !== null) {
      const match = cities.find((c) => c.id === activeCityId);
      if (match) return match;
    }
    return cities.find((c) => c.isDefault) ?? cities[0] ?? null;
  }, [cities, activeCityId]);

  const effectiveCityId = activeCityId ?? activeCity?.id ?? null;

  const otherCities = useMemo(() => {
    if (effectiveCityId === null) return [];
    return cities.filter((c) => c.id !== effectiveCityId);
  }, [cities, effectiveCityId]);

  const activeWeather =
    effectiveCityId !== null ? weatherByCity[effectiveCityId] : undefined;
  const activeWmo = useMemo(() => {
    if (!activeWeather) return null;
    return getWmoInfo(
      activeWeather.current.weatherCode,
      activeWeather.current.isDay
    );
  }, [activeWeather]);

  const briefing =
    effectiveCityId !== null
      ? (copilotBriefingByCity[effectiveCityId] ?? null)
      : null;

  const activeCityLabel = activeCity
    ? getCityDisplayName(activeCity)
    : briefing?.cityName?.trim() || (effectiveCityId !== null ? "当前城市" : null);

  const proactiveInsights = briefing?.proactiveInsights ?? [];
  const recentLogs = briefing?.recentLogs ?? [];

  const isAiApiMode =
    aiConfig.hasApiKey || (!isTauri && briefing?.mode === "ai_api");

  // On mount / open: load AI configuration & persisted SQLite conversations
  useEffect(() => {
    if (!copilotSidebarOpen) return;
    void loadAiState();
  }, [copilotSidebarOpen, loadAiState]);

  // On mount / active city change when open: load proactive Copilot briefing & action logs
  useEffect(() => {
    if (!copilotSidebarOpen || effectiveCityId === null) return;
    void loadCopilotBriefing(effectiveCityId);
  }, [copilotSidebarOpen, effectiveCityId, loadCopilotBriefing]);

  // Auto-scroll message stream when messages update or while answering
  useEffect(() => {
    if (!copilotSidebarOpen) return;
    messagesEndRef.current?.scrollIntoView({
      behavior: settings.reduceMotion ? "auto" : "smooth",
      block: "end",
    });
  }, [
    copilotSidebarOpen,
    aiMessages.length,
    aiAsking,
    activeConversationId,
    settings.reduceMotion,
  ]);

  const handleOpenSettings = useCallback(() => {
    setPrimarySection("settings");
    setActiveTab("settings");
  }, [setPrimarySection, setActiveTab]);

  const handleOpenCities = useCallback(() => {
    setPrimarySection("home");
    setHomeSubTab("cities");
    setActiveTab("cities");
  }, [setPrimarySection, setHomeSubTab, setActiveTab]);

  const handleRefreshBriefing = useCallback(() => {
    void loadAiState();
    if (effectiveCityId !== null) {
      void loadCopilotBriefing(effectiveCityId);
    }
  }, [loadAiState, loadCopilotBriefing, effectiveCityId]);

  const handleNewConversation = useCallback(() => {
    void selectConversation(null);
    textareaRef.current?.focus();
  }, [selectConversation]);

  const executeCopilotAsk = useCallback(
    async (request: AiAskRequest) => {
      if (aiAsking) return;
      lastRequestRef.current = request;
      await askAi(request);
      if (effectiveCityId !== null) {
        void loadCopilotBriefing(effectiveCityId);
      }
    },
    [aiAsking, askAi, effectiveCityId, loadCopilotBriefing]
  );

  const handleInsightAnalyze = useCallback(
    async (insight: ProactiveInsight) => {
      if (effectiveCityId === null || aiAsking) return;
      const prompt =
        insight.suggestedPrompt.trim() ||
        `请针对「${insight.title}」结合当前真实天气数据给出深入分析与行动建议。`;
      await executeCopilotAsk({
        conversationId: activeConversationId,
        cityId: effectiveCityId,
        prompt,
        intent: insight.intent || "summary",
      });
    },
    [effectiveCityId, aiAsking, activeConversationId, executeCopilotAsk]
  );

  const handleScenarioClick = useCallback(
    async (chip: QuickScenarioChip) => {
      if (aiAsking) return;
      if (effectiveCityId === null) {
        showToast("请先添加一个城市后再使用 Copilot 快捷场景", "warning");
        return;
      }

      const cityName = activeCityLabel ?? "当前城市";

      if (chip.intent === "compare") {
        const compareIds = otherCities.map((c) => c.id);
        const compareNames = otherCities.map(getCityDisplayName);
        if (compareIds.length === 0) {
          showToast(
            "当前仅收藏 1 个城市，添加更多城市后可获得完整多城对比",
            "info"
          );
        }
        const prompt =
          compareNames.length > 0
            ? `请基于实时天气数据对比 ${cityName} 与 ${compareNames.join("、")} 的气温、体感、降水风险和舒适度差异。`
            : `请结合 ${cityName} 当前真实天气数据总结关键气象指标，并说明添加更多城市后的对比维度。`;
        await executeCopilotAsk({
          conversationId: activeConversationId,
          cityId: effectiveCityId,
          prompt,
          intent: "compare",
          compareCityIds: compareIds,
        });
        return;
      }

      if (chip.intent === "history") {
        const { start, end } = getRecentHistoryRange(7);
        const prompt = `请查询并分析 ${cityName} 在 ${start} 至 ${end} 期间的历史天气变化趋势与降水特征，并与今日实况对比。`;
        await executeCopilotAsk({
          conversationId: activeConversationId,
          cityId: effectiveCityId,
          prompt,
          intent: "history",
          historyStartDate: start,
          historyEndDate: end,
        });
        return;
      }

      const promptByIntent: Record<
        Exclude<QuickScenarioChip["intent"], "compare" | "history">,
        string
      > = {
        summary: `请基于 ${cityName} 实时观测、逐小时预报、空气质量与生效预警，总结今天的天气要点与重点提醒。`,
        clothing: `请结合 ${cityName} 今日实测气温、体感温度、温差、湿度与风速，给出穿衣、通勤、运动与洗晒综合生活建议。`,
        rain_risk: `请结合 ${cityName} 未来 24 小时及近几日预报，详细分析降雨风险、可能降雨时段和带伞出行建议。`,
        travel: `请基于 ${cityName} 未来几天天气预报，给出旅行行程安排、行李穿戴与防晒防雨建议。`,
      };

      await executeCopilotAsk({
        conversationId: activeConversationId,
        cityId: effectiveCityId,
        prompt: promptByIntent[chip.intent],
        intent: chip.intent,
      });
    },
    [
      aiAsking,
      effectiveCityId,
      activeCityLabel,
      otherCities,
      activeConversationId,
      executeCopilotAsk,
      showToast,
    ]
  );

  const handleSend = useCallback(async () => {
    const trimmed = promptInput.trim();
    if (!trimmed || aiAsking) return;
    if (effectiveCityId === null) {
      showToast("请先添加一个城市再向 Weather AI Copilot 提问", "warning");
      return;
    }

    setPromptInput("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }

    await executeCopilotAsk({
      conversationId: activeConversationId,
      cityId: effectiveCityId,
      prompt: trimmed,
      intent: null,
    });
  }, [
    promptInput,
    aiAsking,
    effectiveCityId,
    activeConversationId,
    executeCopilotAsk,
    showToast,
  ]);

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      setPromptInput(e.target.value);
      const el = e.target;
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 96)}px`;
    },
    []
  );

  const handleInputKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (
        e.key === "Enter" &&
        !e.shiftKey &&
        !e.nativeEvent.isComposing &&
        !isComposingRef.current &&
        e.keyCode !== 229
      ) {
        e.preventDefault();
        void handleSend();
      }
    },
    [handleSend]
  );

  if (!copilotSidebarOpen) {
    return null;
  }

  return (
    <aside
      data-testid="ai-copilot-sidebar"
      data-no-drag
      aria-label="Weather AI Copilot"
      className={[
        "w-[348px] shrink-0 border-l border-white/15",
        "flex h-full min-h-0 flex-col overflow-hidden",
        "bg-slate-950/65 text-white backdrop-blur-2xl",
        "shadow-[-14px_0_38px_rgba(0,0,0,0.34),inset_1px_0_0_rgba(255,255,255,0.08)]",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {/* 1. Header */}
      <div className="shrink-0 border-b border-white/12 bg-white/[0.04] px-3.5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border border-sky-300/35 bg-gradient-to-br from-sky-400/30 via-blue-500/25 to-indigo-500/30 text-sky-200 shadow-[0_4px_14px_rgba(56,189,248,0.22)]">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-[13px] font-semibold tracking-tight text-white">
                Weather AI Copilot
              </h2>
              <p className="truncate text-[10.5px] text-white/55">
                {activeCityLabel ? (
                  <>
                    <span>{activeCityLabel}</span>
                    {activeWeather && (
                      <span className="tabular-nums">
                        {" · "}
                        {formatTemperature(
                          activeWeather.current.temperature2m,
                          settings.temperatureUnit
                        )}
                        {activeWmo ? ` ${activeWmo.labelZh}` : ""}
                      </span>
                    )}
                  </>
                ) : (
                  "未绑定城市"
                )}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={handleNewConversation}
              disabled={aiAsking}
              title="开启新对话"
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/15 bg-white/[0.08] px-2 text-[11px] font-medium text-white/88 transition-colors hover:bg-white/[0.16] hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Plus className="h-3 w-3 text-sky-300" aria-hidden="true" />
              <span>新对话</span>
            </button>

            <button
              type="button"
              onClick={() => setCopilotSidebarOpen(false)}
              title="关闭 Copilot 侧边栏"
              aria-label="关闭 Copilot 侧边栏"
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-transparent text-white/65 transition-colors hover:border-white/15 hover:bg-white/12 hover:text-white"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Mode Pill + Settings Shortcut + Briefing Refresh */}
        <div className="mt-2 flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {isAiApiMode ? (
              <GlassBadge
                tone="info"
                className="max-w-[248px] gap-1.5 border-sky-300/35 bg-gradient-to-r from-emerald-500/20 to-sky-500/22 px-2 py-0.5 text-[10.5px]"
              >
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]" />
                <span
                  className="truncate"
                  title={`AI API · ${aiConfig.model}`}
                >
                  AI API · {aiConfig.model}
                </span>
              </GlassBadge>
            ) : (
              <>
                <GlassBadge
                  tone="warning"
                  className="gap-1.5 px-2 py-0.5 text-[10.5px]"
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
                  <span>本地规则引擎（未配置 Key）</span>
                </GlassBadge>
                <button
                  type="button"
                  onClick={handleOpenSettings}
                  title="前往设置配置 AI API Key"
                  className="inline-flex items-center gap-1 rounded-full border border-amber-300/35 bg-amber-400/18 px-2 py-0.5 text-[10px] font-medium text-amber-100 transition-colors hover:bg-amber-400/30 hover:text-white"
                >
                  <KeyRound className="h-2.5 w-2.5" aria-hidden="true" />
                  <span>去配置</span>
                </button>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={handleRefreshBriefing}
            disabled={copilotLoading || effectiveCityId === null}
            title="刷新主动天气洞察与日志"
            aria-label="刷新 Copilot 洞察"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-white/60 transition-colors hover:bg-white/12 hover:text-white disabled:opacity-40"
          >
            <RefreshCw
              className={`h-3 w-3 ${copilotLoading ? "animate-spin text-sky-300" : ""}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {/* 2. Proactive Weather Insights (主动天气建议) */}
      <section
        aria-label="主动天气建议"
        className="shrink-0 border-b border-white/10 bg-white/[0.025] px-3 py-2"
      >
        <button
          type="button"
          onClick={() => setInsightsOpen((v) => !v)}
          aria-expanded={insightsOpen}
          className="flex w-full items-center justify-between gap-2 text-left"
        >
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-white/80">
            {insightsOpen ? (
              <ChevronDown className="h-3.5 w-3.5 text-white/55" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-white/55" aria-hidden="true" />
            )}
            <span>主动天气建议</span>
          </span>

          <span className="rounded-full border border-white/12 bg-white/[0.07] px-2 py-0.5 text-[10px] text-white/65 tabular-nums">
            {proactiveInsights.length} 项
          </span>
        </button>

        {insightsOpen && (
          <div className="mt-2 space-y-2">
            {briefing?.headline && (
              <p className="rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11px] leading-snug text-white/75">
                {briefing.headline}
              </p>
            )}

            {copilotLoading && proactiveInsights.length === 0 ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-3 text-[11px] text-white/65">
                <RefreshCw className="h-3 w-3 animate-spin text-sky-300" aria-hidden="true" />
                <span>正在生成基于实况的主动气象建议...</span>
              </div>
            ) : proactiveInsights.length > 0 ? (
              <div className="max-h-[168px] space-y-1.5 overflow-y-auto weather-scroll pr-0.5">
                {proactiveInsights.map((insight) => (
                  <ProactiveInsightCard
                    key={insight.id}
                    insight={insight}
                    disabled={aiAsking || effectiveCityId === null}
                    onAnalyze={(item) => void handleInsightAnalyze(item)}
                  />
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-white/12 bg-white/[0.02] px-3 py-2.5 text-[11px] text-white/55">
                {effectiveCityId !== null
                  ? "当前暂无主动预警或异常提醒，天气整体平稳。"
                  : "添加关注城市后，将自动基于实时天气与预警生成主动建议。"}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 3. Quick Scenario Chips (快捷场景芯片) */}
      <section
        aria-label="快捷场景"
        className="shrink-0 border-b border-white/10 px-3 py-2"
      >
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[10.5px] font-medium tracking-wide text-white/55">
            快捷场景 · 严格基于实时天气上下文
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {QUICK_SCENARIOS.map((chip) => {
            const Icon = chip.icon;
            return (
              <button
                key={chip.id}
                type="button"
                disabled={aiAsking || effectiveCityId === null}
                onClick={() => void handleScenarioClick(chip)}
                className="inline-flex items-center justify-center gap-1 rounded-xl border border-white/14 bg-white/[0.07] px-2 py-1.5 text-[11px] font-medium text-white/88 transition-all hover:border-sky-300/40 hover:bg-sky-400/20 hover:text-white active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Icon className="h-3 w-3 shrink-0 text-sky-300" aria-hidden="true" />
                <span className="truncate">{chip.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 4. Conversation Stream (对话流) */}
      <section
        aria-label="Copilot 对话流"
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        {aiError && (
          <div
            role="alert"
            className="mx-3 mt-2 shrink-0 rounded-xl border border-rose-300/35 bg-rose-500/18 px-2.5 py-2 text-[11px] text-rose-50"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-start gap-1.5">
                <AlertTriangle
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-200"
                  aria-hidden="true"
                />
                <span className="break-words leading-snug">{aiError}</span>
              </div>
              {lastRequestRef.current && (
                <button
                  type="button"
                  disabled={aiAsking}
                  onClick={() => {
                    if (lastRequestRef.current) {
                      void executeCopilotAsk(lastRequestRef.current);
                    }
                  }}
                  className="shrink-0 rounded-lg border border-rose-200/35 bg-rose-400/20 px-2 py-0.5 text-[10.5px] font-medium text-white transition-colors hover:bg-rose-400/35 disabled:opacity-45"
                >
                  重试
                </button>
              )}
            </div>
          </div>
        )}

        <div className="flex-1 min-h-0 space-y-2.5 overflow-y-auto weather-scroll px-3 py-3">
          {effectiveCityId === null ? (
            <div className="flex h-full min-h-[140px] flex-col items-center justify-center rounded-2xl border border-dashed border-white/14 bg-white/[0.03] px-4 py-6 text-center">
              <MapPin className="mb-2 h-5 w-5 text-sky-300/75" aria-hidden="true" />
              <p className="text-xs font-medium text-white/88">请先添加城市</p>
              <p className="mt-1 text-[11px] leading-relaxed text-white/55">
                Weather AI Copilot 所有分析均严格基于已选城市的真实气象数据。
              </p>
              <GlassButton
                type="button"
                variant="primary"
                size="sm"
                onClick={handleOpenCities}
                className="mt-3 h-7 px-3 text-[11px]"
              >
                前往城市管理
              </GlassButton>
            </div>
          ) : aiMessages.length === 0 && !aiAsking ? (
            <div className="flex h-full min-h-[140px] flex-col items-center justify-center rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-5 text-center">
              <div className="mb-2 flex h-9 w-9 items-center justify-center rounded-xl border border-sky-300/30 bg-sky-400/15 text-sky-200">
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              </div>
              <p className="text-xs font-semibold text-white/92">
                随时为你解读 {activeCityLabel ?? "当前城市"} 天气
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-white/60">
                点击上方主动天气建议、快捷场景芯片，或在下方自由提问；所有回答严格依据实时气象、预警与预报上下文。
              </p>
            </div>
          ) : (
            <>
              {aiMessages.map((msg) => (
                <CopilotMessageBubble key={msg.id} message={msg} />
              ))}

              {aiAsking && (
                <div className="flex justify-start" role="status" aria-live="polite">
                  <div className="inline-flex items-center gap-2.5 rounded-2xl rounded-tl-sm border border-white/14 bg-white/[0.08] px-3 py-2 text-[11.5px] text-white/85 backdrop-blur-xl">
                    <div className="flex items-center gap-1" aria-hidden="true">
                      <span
                        className={`h-1.5 w-1.5 rounded-full bg-sky-300 ${
                          settings.reduceMotion ? "" : "animate-bounce"
                        }`}
                      />
                      <span
                        className={`h-1.5 w-1.5 rounded-full bg-sky-300 ${
                          settings.reduceMotion
                            ? ""
                            : "animate-bounce [animation-delay:120ms]"
                        }`}
                      />
                      <span
                        className={`h-1.5 w-1.5 rounded-full bg-sky-300 ${
                          settings.reduceMotion
                            ? ""
                            : "animate-bounce [animation-delay:240ms]"
                        }`}
                      />
                    </div>
                    <span>
                      {isAiApiMode
                        ? `正在调用 ${aiConfig.model} 分析...`
                        : "本地规则引擎正在分析天气数据..."}
                    </span>
                  </div>
                </div>
              )}
            </>
          )}
          <div ref={messagesEndRef} />
        </div>
      </section>

      {/* 5. Collapsible Recent Action Logs (最近操作日志) */}
      <section
        aria-label="最近操作日志"
        className="shrink-0 border-t border-white/12 bg-white/[0.03] px-3 py-2"
      >
        <button
          type="button"
          onClick={() => setLogsOpen((v) => !v)}
          aria-expanded={logsOpen}
          className="flex w-full items-center justify-between gap-2 text-left text-[11px] font-medium text-white/75 transition-colors hover:text-white"
        >
          <span className="inline-flex items-center gap-1.5">
            {logsOpen ? (
              <ChevronDown className="h-3.5 w-3.5 text-white/55" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-white/55" aria-hidden="true" />
            )}
            <ScrollText className="h-3.5 w-3.5 text-sky-300/80" aria-hidden="true" />
            <span>最近操作日志</span>
          </span>
          <span className="rounded-full border border-white/12 bg-white/[0.07] px-2 py-0.5 text-[10px] text-white/60 tabular-nums">
            {recentLogs.length}
          </span>
        </button>

        {logsOpen && (
          <div className="mt-2 max-h-[144px] space-y-1.5 overflow-y-auto weather-scroll pr-0.5">
            {recentLogs.length === 0 ? (
              <p className="rounded-xl border border-dashed border-white/10 px-2.5 py-2 text-center text-[10.5px] text-white/50">
                暂无操作日志，发起提问后将自动记录耗时与执行状态。
              </p>
            ) : (
              recentLogs.map((log) => <ActionLogRow key={log.id} log={log} />)
            )}
          </div>
        )}
      </section>

      {/* 6. Bottom IME-Safe Input Area */}
      <div className="shrink-0 border-t border-white/12 bg-black/25 p-2.5">
        <div className="flex items-end gap-1.5">
          <textarea
            ref={textareaRef}
            rows={1}
            value={promptInput}
            disabled={aiAsking || effectiveCityId === null}
            onChange={handleInputChange}
            onKeyDown={handleInputKeyDown}
            onCompositionStart={() => {
              isComposingRef.current = true;
            }}
            onCompositionEnd={() => {
              isComposingRef.current = false;
            }}
            placeholder={
              activeCityLabel
                ? `向 Copilot 提问（${activeCityLabel}），Enter 发送...`
                : "请先添加城市..."
            }
            aria-label="向 Weather AI Copilot 提问"
            className="glass-input max-h-24 min-h-[36px] flex-1 resize-none px-3 py-2 text-[12px] leading-snug weather-scroll disabled:opacity-45"
          />

          <GlassButton
            type="button"
            variant="primary"
            size="sm"
            disabled={!promptInput.trim() || aiAsking || effectiveCityId === null}
            loading={aiAsking}
            onClick={() => void handleSend()}
            title="发送给 Weather AI Copilot"
            className="h-9 shrink-0 px-3 text-xs"
          >
            {!aiAsking && <Send className="h-3.5 w-3.5" aria-hidden="true" />}
            <span>发送</span>
          </GlassButton>
        </div>
      </div>
    </aside>
  );
}

export default AiCopilotSidebar;
