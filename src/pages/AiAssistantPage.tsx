import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  CalendarRange,
  Car,
  Check,
  ChevronDown,
  ChevronRight,
  CloudRain,
  Copy,
  Cpu,
  Database,
  GitCompareArrows,
  History,
  KeyRound,
  Loader2,
  MapPin,
  MessageSquare,
  PanelLeft,
  Plane,
  Plus,
  Send,
  ShieldCheck,
  Shirt,
  Sparkles,
  Sun,
  Trash2,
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
} from "@/components/GlassPrimitives";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type { AiAskRequest, AiMessage, City } from "@/types/weather";
import { formatTemperature } from "@/utils/units";
import { getWmoInfo } from "@/utils/wmo";

interface ScenarioChip {
  intent:
    | "summary"
    | "clothing"
    | "commute"
    | "exercise"
    | "laundry"
    | "rain_risk"
    | "compare"
    | "travel"
    | "history";
  label: string;
  prompt: string;
  icon: React.ComponentType<{ className?: string }>;
}

const SCENARIO_CHIPS: ScenarioChip[] = [
  {
    intent: "summary",
    label: "今日天气总结",
    prompt: "请总结今天和未来几天的天气概况、气温变化趋势与重点提醒。",
    icon: Sun,
  },
  {
    intent: "clothing",
    label: "穿衣建议",
    prompt: "请结合今天的实时气温、体感温度、昼夜温差和风速，给出具体的穿衣搭配建议。",
    icon: Shirt,
  },
  {
    intent: "commute",
    label: "出行建议",
    prompt: "请结合当前和未来几小时天气、降水概率、风力及能见度，给出今日通勤与出行建议。",
    icon: Car,
  },
  {
    intent: "exercise",
    label: "户外运动建议",
    prompt: "今天适合户外跑步或运动吗？请结合温度、湿度、空气质量、紫外线和风速给出建议与最佳时段。",
    icon: Activity,
  },
  {
    intent: "laundry",
    label: "洗晒建议",
    prompt: "今天适合洗衣服和室外晾晒吗？请结合空气湿度、日照条件与降雨概率分析。",
    icon: Wind,
  },
  {
    intent: "rain_risk",
    label: "降雨风险分析",
    prompt: "请详细分析未来 24 小时及近几日的降雨风险、可能降雨时段和降水量级。",
    icon: CloudRain,
  },
  {
    intent: "compare",
    label: "多城市天气比较",
    prompt: "请对比当前城市与其他收藏城市的天气状况、气温温差、降水风险与舒适度差异。",
    icon: GitCompareArrows,
  },
  {
    intent: "travel",
    label: "旅行天气规划",
    prompt: "请基于未来几天的天气预报，为旅行行程、携带衣物装备以及防晒防雨做一份天气规划建议。",
    icon: Plane,
  },
  {
    intent: "history",
    label: "历史天气自然语言查询",
    prompt: "请查询并分析所选日期范围内的历史天气特征、气温变化趋势和降水情况，并与今天对比。",
    icon: History,
  },
];

function formatLocalYmd(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getHistoricalRange(days: number): { start: string; end: string } {
  const end = new Date();
  end.setDate(end.getDate() - 1);
  const start = new Date(end);
  start.setDate(end.getDate() - Math.max(0, days - 1));
  return {
    start: formatLocalYmd(start),
    end: formatLocalYmd(end),
  };
}

function getYesterdayYmd(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return formatLocalYmd(d);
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

function getCityDisplayName(city: City): string {
  return city.localName?.trim() || city.name;
}

/**
 * Safely renders inline **bold** segments without using innerHTML.
 */
function renderInlineText(text: string): React.ReactNode[] {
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

/**
 * Clean, safe Apple-style message body formatter for structured weather advice.
 */
function FormattedAssistantText({ content }: { content: string }) {
  const lines = content.split(/\r?\n/);

  return (
    <div className="space-y-1.5 text-[13.5px] leading-relaxed text-white/92 select-text">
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
              className="pt-1 text-[13.5px] font-semibold tracking-tight text-sky-200"
            >
              {renderInlineText(headingMatch[1])}
            </div>
          );
        }

        const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
        if (bulletMatch) {
          return (
            <div key={index} className="flex items-start gap-2 pl-0.5">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-300/80" />
              <span className="flex-1 break-words">
                {renderInlineText(bulletMatch[1])}
              </span>
            </div>
          );
        }

        const numberedMatch = trimmed.match(/^(\d+\.)\s+(.+)$/);
        if (numberedMatch) {
          return (
            <div key={index} className="flex items-start gap-2 pl-0.5">
              <span className="shrink-0 font-medium text-sky-300 tabular-nums">
                {numberedMatch[1]}
              </span>
              <span className="flex-1 break-words">
                {renderInlineText(numberedMatch[2])}
              </span>
            </div>
          );
        }

        return (
          <p key={index} className="break-words">
            {renderInlineText(line)}
          </p>
        );
      })}
    </div>
  );
}

interface MessageBubbleProps {
  message: AiMessage;
}

function MessageBubble({ message }: MessageBubbleProps) {
  const [contextExpanded, setContextExpanded] = useState(false);
  const [copiedText, setCopiedText] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);

  const isUser = message.role === "user";
  const isAiApi = message.mode === "ai_api";
  const hasContextJson = Boolean(
    message.weatherContextJson && message.weatherContextJson.trim().length > 0
  );

  const formattedJson = useMemo(() => {
    if (!contextExpanded || !message.weatherContextJson) return "";
    return prettyPrintJson(message.weatherContextJson);
  }, [contextExpanded, message.weatherContextJson]);

  const handleCopyContent = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedText(true);
      window.setTimeout(() => setCopiedText(false), 1600);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  }, [message.content]);

  const handleCopyJson = useCallback(async () => {
    if (!message.weatherContextJson) return;
    try {
      await navigator.clipboard.writeText(prettyPrintJson(message.weatherContextJson));
      setCopiedJson(true);
      window.setTimeout(() => setCopiedJson(false), 1600);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  }, [message.weatherContextJson]);

  if (isUser) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[80%] rounded-2xl rounded-tr-sm border border-sky-300/35 bg-sky-500/30 px-4 py-2.5 text-white shadow-md backdrop-blur-md">
          <p className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed select-text">
            {message.content}
          </p>
          <div className="mt-1.5 flex justify-end text-[10.5px] text-sky-100/65 tabular-nums">
            {formatTimestamp(message.createdAt)}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-start">
      <div className="max-w-[88%] rounded-2xl rounded-tl-sm border border-white/15 bg-slate-950/55 px-4 py-3 text-white shadow-lg backdrop-blur-xl">
        {/* Assistant bubble header */}
        <div className="mb-2 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex h-6 w-6 items-center justify-center rounded-full border ${
                isAiApi
                  ? "border-sky-300/35 bg-sky-400/20 text-sky-200"
                  : "border-amber-300/35 bg-amber-400/20 text-amber-200"
              }`}
            >
              {isAiApi ? (
                <Sparkles className="h-3.5 w-3.5" />
              ) : (
                <Cpu className="h-3.5 w-3.5" />
              )}
            </span>
            <GlassBadge
              tone={isAiApi ? "info" : "warning"}
              className="text-[11px] px-2 py-0.5"
            >
              {isAiApi ? "AI API" : "本地规则引擎"}
            </GlassBadge>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] text-white/50 tabular-nums">
              {formatTimestamp(message.createdAt)}
            </span>
            <button
              type="button"
              onClick={() => void handleCopyContent()}
              title="复制回答内容"
              aria-label="复制回答内容"
              className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] text-white/55 transition-colors hover:bg-white/10 hover:text-white"
            >
              {copiedText ? (
                <>
                  <Check className="h-3 w-3 text-emerald-300" />
                  <span className="text-emerald-200">已复制</span>
                </>
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </button>
          </div>
        </div>

        {/* Assistant formatted response */}
        <FormattedAssistantText content={message.content} />

        {/* Expandable grounded weather JSON context */}
        {hasContextJson && (
          <div className="mt-3 border-t border-white/10 pt-2.5">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setContextExpanded((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11.5px] text-sky-200/85 transition-colors hover:bg-white/10 hover:text-sky-100"
              >
                {contextExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                <Database className="h-3.5 w-3.5 text-sky-300/80" />
                <span>
                  {contextExpanded
                    ? "收起引用的真实天气上下文"
                    : "查看引用的真实天气上下文"}
                </span>
              </button>

              {contextExpanded && (
                <button
                  type="button"
                  onClick={() => void handleCopyJson()}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-white/60 transition-colors hover:bg-white/10 hover:text-white"
                >
                  {copiedJson ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-300" />
                      <span className="text-emerald-200">已复制 JSON</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>复制 JSON</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {contextExpanded && (
              <pre className="mt-2 max-h-56 overflow-auto weather-scroll rounded-xl border border-white/10 bg-slate-950/75 p-3 font-mono text-[11px] leading-relaxed text-sky-100/85 whitespace-pre-wrap break-all select-text">
                {formattedJson}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function AiAssistantPage() {
  const cities = useWeatherStore((s) => s.cities);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const weatherByCity = useWeatherStore((s) => s.weatherByCity);
  const weatherLoading = useWeatherStore((s) => s.weatherLoading);
  const settings = useWeatherStore((s) => s.settings);

  const aiConfig = useWeatherStore((s) => s.aiConfig);
  const aiConversations = useWeatherStore((s) => s.aiConversations);
  const activeConversationId = useWeatherStore((s) => s.activeConversationId);
  const aiMessages = useWeatherStore((s) => s.aiMessages);
  const aiAsking = useWeatherStore((s) => s.aiAsking);
  const aiError = useWeatherStore((s) => s.aiError);

  const loadAiState = useWeatherStore((s) => s.loadAiState);
  const selectConversation = useWeatherStore((s) => s.selectConversation);
  const deleteConversation = useWeatherStore((s) => s.deleteConversation);
  const askAi = useWeatherStore((s) => s.askAi);
  const selectCity = useWeatherStore((s) => s.selectCity);
  const fetchWeather = useWeatherStore((s) => s.fetchWeather);
  const setActiveTab = useWeatherStore((s) => s.setActiveTab);
  const showToast = useWeatherStore((s) => s.showToast);

  const [promptInput, setPromptInput] = useState("");
  const [sidebarOpenMobile, setSidebarOpenMobile] = useState(false);

  // Optional comparison city multi-select state
  const [comparePanelOpen, setComparePanelOpen] = useState(false);
  const [includeCompare, setIncludeCompare] = useState(false);
  const [selectedCompareIds, setSelectedCompareIds] = useState<number[]>([]);

  // Optional history date range state (defaults to last 7 days)
  const defaultHistory = useMemo(() => getHistoricalRange(7), []);
  const maxHistoryDate = useMemo(() => getYesterdayYmd(), []);
  const [historyPanelOpen, setHistoryPanelOpen] = useState(false);
  const [includeHistory, setIncludeHistory] = useState(false);
  const [historyStartDate, setHistoryStartDate] = useState(defaultHistory.start);
  const [historyEndDate, setHistoryEndDate] = useState(defaultHistory.end);

  const [deletingConvId, setDeletingConvId] = useState<number | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastRequestRef = useRef<AiAskRequest | null>(null);

  // Load AI configuration & SQLite conversation history on mount
  useEffect(() => {
    void loadAiState();
  }, [loadAiState]);

  const activeCity = useMemo(() => {
    if (activeCityId !== null) {
      const found = cities.find((c) => c.id === activeCityId);
      if (found) return found;
    }
    return cities.find((c) => c.isDefault) ?? cities[0] ?? null;
  }, [cities, activeCityId]);

  const otherCities = useMemo(() => {
    if (!activeCity) return [];
    return cities.filter((c) => c.id !== activeCity.id);
  }, [cities, activeCity]);

  const cityById = useMemo(() => {
    const map = new Map<number, City>();
    for (const c of cities) {
      map.set(c.id, c);
    }
    return map;
  }, [cities]);

  // Keep selectedCompareIds synced with existing other cities
  useEffect(() => {
    const validIds = new Set(otherCities.map((c) => c.id));
    setSelectedCompareIds((prev) => prev.filter((id) => validIds.has(id)));
  }, [otherCities]);

  // Ensure active city weather is fetched for grounded context preview
  useEffect(() => {
    if (
      activeCity &&
      !weatherByCity[activeCity.id] &&
      !weatherLoading[activeCity.id]
    ) {
      void fetchWeather(activeCity.id, false);
    }
  }, [activeCity, weatherByCity, weatherLoading, fetchWeather]);

  // Auto-scroll chat list to bottom when new messages arrive or typing starts
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({
      behavior: settings.reduceMotion ? "auto" : "smooth",
      block: "end",
    });
  }, [aiMessages.length, aiAsking, activeConversationId, settings.reduceMotion]);

  const activeWeather = activeCity ? weatherByCity[activeCity.id] : undefined;
  const animationsActive =
    settings.animationsEnabled && !settings.reduceMotion && !settings.lowPowerMode;

  const toggleCompareCity = useCallback((cityId: number) => {
    setSelectedCompareIds((prev) => {
      const exists = prev.includes(cityId);
      const next = exists ? prev.filter((id) => id !== cityId) : [...prev, cityId];
      setIncludeCompare(next.length > 0);
      return next;
    });
  }, []);

  const applyHistoryPreset = useCallback((days: number) => {
    const range = getHistoricalRange(days);
    setHistoryStartDate(range.start);
    setHistoryEndDate(range.end);
    setIncludeHistory(true);
  }, []);

  const getValidHistoryDates = useCallback((): { start: string; end: string } => {
    const fallback = getHistoricalRange(7);
    const s = historyStartDate || fallback.start;
    const e = historyEndDate || fallback.end;
    if (s <= e) {
      return { start: s, end: e };
    }
    return { start: e, end: s };
  }, [historyStartDate, historyEndDate]);

  const submitRequest = useCallback(
    async (
      rawPrompt: string,
      options?: {
        intent?: ScenarioChip["intent"];
        forceCompare?: boolean;
        forceHistory?: boolean;
      }
    ) => {
      const trimmed = rawPrompt.trim();
      if (!trimmed || aiAsking) return;

      if (!activeCity) {
        showToast("请先在城市管理中添加一个城市，再使用 AI 天气助手", "warning");
        return;
      }

      const request: AiAskRequest = {
        conversationId: activeConversationId,
        cityId: activeCity.id,
        prompt: trimmed,
        intent: options?.intent ?? null,
      };

      const shouldAttachCompare =
        Boolean(options?.forceCompare) ||
        (includeCompare && selectedCompareIds.length > 0);

      if (shouldAttachCompare) {
        const ids =
          selectedCompareIds.length > 0
            ? selectedCompareIds
            : otherCities.map((c) => c.id);
        request.compareCityIds = ids;
        if (options?.forceCompare && ids.length === 0) {
          showToast(
            "当前仅收藏了 1 个城市，前往「城市管理」添加更多城市可获得完整多城市对比",
            "info"
          );
        }
      }

      const shouldAttachHistory = Boolean(options?.forceHistory) || includeHistory;
      if (shouldAttachHistory) {
        const { start, end } = getValidHistoryDates();
        request.historyStartDate = start;
        request.historyEndDate = end;
      }

      lastRequestRef.current = request;
      await askAi(request);
    },
    [
      aiAsking,
      activeCity,
      activeConversationId,
      includeCompare,
      selectedCompareIds,
      otherCities,
      includeHistory,
      getValidHistoryDates,
      askAi,
      showToast,
    ]
  );

  const handleScenarioClick = useCallback(
    async (chip: ScenarioChip) => {
      if (aiAsking) return;
      if (!activeCity) {
        showToast("请先添加一个城市后再使用快捷天气场景", "warning");
        return;
      }

      const cityName = getCityDisplayName(activeCity);

      if (chip.intent === "compare") {
        const targetIds =
          selectedCompareIds.length > 0
            ? selectedCompareIds
            : otherCities.map((c) => c.id);
        const targetNames = targetIds
          .map((id) => cityById.get(id))
          .filter((c): c is City => Boolean(c))
          .map(getCityDisplayName);

        const prompt =
          targetNames.length > 0
            ? `请对比 ${cityName} 与 ${targetNames.join("、")} 的当前天气、温度变化、降水风险和体感舒适度。`
            : `请分析 ${cityName} 的天气并说明多城市天气对比要点（当前尚未添加其他对比城市）。`;

        await submitRequest(prompt, {
          intent: "compare",
          forceCompare: true,
        });
        return;
      }

      if (chip.intent === "history") {
        const { start, end } = getValidHistoryDates();
        const prompt = `请查询并分析 ${cityName} 在 ${start} 至 ${end} 期间的历史天气特征、气温趋势与降水情况，并与今日实时天气做对比。`;
        await submitRequest(prompt, {
          intent: "history",
          forceHistory: true,
        });
        return;
      }

      await submitRequest(`${cityName}：${chip.prompt}`, {
        intent: chip.intent,
      });
    },
    [
      aiAsking,
      activeCity,
      selectedCompareIds,
      otherCities,
      cityById,
      getValidHistoryDates,
      submitRequest,
      showToast,
    ]
  );

  const handleSendManual = useCallback(async () => {
    const text = promptInput.trim();
    if (!text || aiAsking) return;
    setPromptInput("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
    await submitRequest(text);
  }, [promptInput, aiAsking, submitRequest]);

  const handleTextareaKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        void handleSendManual();
      }
    },
    [handleSendManual]
  );

  const handleTextareaChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      setPromptInput(e.target.value);
      const el = e.target;
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
    },
    []
  );

  const handleDeleteConversation = useCallback(
    async (e: React.MouseEvent, conversationId: number) => {
      e.stopPropagation();
      if (deletingConvId !== null) return;
      setDeletingConvId(conversationId);
      try {
        await deleteConversation(conversationId);
      } finally {
        setDeletingConvId(null);
      }
    },
    [deletingConvId, deleteConversation]
  );

  const renderSidebarContent = () => (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex items-center gap-2">
        <GlassButton
          type="button"
          variant="primary"
          size="sm"
          onClick={() => {
            void selectConversation(null);
            setSidebarOpenMobile(false);
          }}
          className="flex-1"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>新建对话</span>
        </GlassButton>
        {sidebarOpenMobile && (
          <button
            type="button"
            onClick={() => setSidebarOpenMobile(false)}
            aria-label="关闭历史对话栏"
            className="rounded-xl border border-white/15 bg-white/10 p-2 text-white/70 hover:text-white md:hidden"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="flex items-center justify-between px-1 text-[11px] font-medium tracking-wide text-white/55">
        <span className="inline-flex items-center gap-1.5">
          <MessageSquare className="h-3 w-3" />
          历史对话
        </span>
        <span className="tabular-nums">{aiConversations.length}</span>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto weather-scroll space-y-1.5 pr-1">
        {aiConversations.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/12 bg-white/[0.03] px-3 py-8 text-center">
            <Sparkles className="mb-2 h-5 w-5 text-white/35" />
            <p className="text-xs text-white/60">暂无已保存对话</p>
            <p className="mt-1 text-[11px] leading-relaxed text-white/40">
              对话会自动保存到本地 SQLite 数据库
            </p>
          </div>
        ) : (
          aiConversations.map((conv) => {
            const isSelected = conv.id === activeConversationId;
            const convCity =
              conv.cityId !== null && conv.cityId !== undefined
                ? cityById.get(conv.cityId)
                : undefined;
            const isDeleting = deletingConvId === conv.id;

            return (
              <div
                key={conv.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  void selectConversation(conv.id);
                  setSidebarOpenMobile(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    void selectConversation(conv.id);
                    setSidebarOpenMobile(false);
                  }
                }}
                className={`group relative flex cursor-pointer items-start justify-between gap-2 rounded-xl border px-2.5 py-2 transition-all ${
                  isSelected
                    ? "border-sky-300/40 bg-sky-500/20 text-white shadow-sm"
                    : "border-transparent bg-white/[0.04] text-white/80 hover:border-white/15 hover:bg-white/10"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div
                    className="truncate text-xs font-medium leading-snug"
                    title={conv.title || "未命名对话"}
                  >
                    {conv.title || "未命名对话"}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-[10.5px] text-white/50">
                    {convCity && (
                      <span className="max-w-[78px] truncate rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-white/75">
                        {getCityDisplayName(convCity)}
                      </span>
                    )}
                    <span className="truncate tabular-nums">
                      {formatTimestamp(conv.updatedAt || conv.createdAt)}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={(e) => void handleDeleteConversation(e, conv.id)}
                  aria-label="删除对话"
                  title="删除对话"
                  className="shrink-0 rounded-lg p-1 text-white/40 opacity-75 transition-all hover:bg-rose-500/25 hover:text-rose-200 group-hover:opacity-100 disabled:opacity-40"
                >
                  {isDeleting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  const activeWmo = activeWeather
    ? getWmoInfo(activeWeather.current.weatherCode, activeWeather.current.isDay)
    : null;

  return (
    <div
      className="relative flex h-[calc(100vh-104px)] min-h-[520px] w-full gap-3.5 overflow-hidden"
      data-no-drag
    >
      {/* Left Slim Glass Sidebar (Desktop) */}
      <GlassCard className="hidden w-[232px] shrink-0 flex-col p-3 md:flex">
        {renderSidebarContent()}
      </GlassCard>

      {/* Mobile / Narrow Slide-over Sidebar */}
      {sidebarOpenMobile && (
        <div
          className="absolute inset-0 z-30 flex bg-slate-950/60 backdrop-blur-sm md:hidden"
          onClick={() => setSidebarOpenMobile(false)}
        >
          <div
            className="h-full w-[248px] p-2"
            onClick={(e) => e.stopPropagation()}
          >
            <GlassCard className="h-full p-3 bg-slate-900/90">
              {renderSidebarContent()}
            </GlassCard>
          </div>
        </div>
      )}

      {/* Main Chat Workspace */}
      <div className="flex min-w-0 flex-1 flex-col gap-2.5 min-h-0">
        {/* Top Status Bar */}
        <GlassCard className="shrink-0 px-3.5 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSidebarOpenMobile(true)}
                aria-label="打开历史对话列表"
                className="inline-flex items-center justify-center rounded-xl border border-white/15 bg-white/10 p-1.5 text-white/80 hover:bg-white/15 md:hidden"
              >
                <PanelLeft className="h-4 w-4" />
              </button>

              {aiConfig.hasApiKey ? (
                <GlassBadge
                  tone="success"
                  className="gap-1.5 bg-gradient-to-r from-emerald-500/25 to-sky-500/25 px-2.5 py-1 text-xs font-medium"
                >
                  <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
                  <Sparkles className="h-3.5 w-3.5 text-sky-200" />
                  <span>AI 模型模式 · {aiConfig.model}</span>
                </GlassBadge>
              ) : (
                <>
                  <GlassBadge
                    tone="warning"
                    className="gap-1.5 px-2.5 py-1 text-xs font-medium"
                  >
                    <span className="h-2 w-2 rounded-full bg-amber-400" />
                    <Cpu className="h-3.5 w-3.5 text-amber-200" />
                    <span>本地规则引擎模式（未配置 API Key）</span>
                  </GlassBadge>
                  <GlassButton
                    type="button"
                    size="sm"
                    onClick={() => setActiveTab("settings")}
                    className="h-7 rounded-full border-amber-300/40 bg-amber-400/20 px-2.5 text-[11.5px] text-amber-50 hover:bg-amber-400/30"
                  >
                    <KeyRound className="h-3 w-3" />
                    <span>前往配置 AI Key</span>
                  </GlassButton>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Grounded-data badge */}
              <GlassBadge
                tone="info"
                className="gap-1.5 px-2.5 py-1 text-[11.5px]"
              >
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                <span>所有回答严格基于真实天气数据上下文</span>
              </GlassBadge>

              {/* Active grounded city selector */}
              {activeCity && (
                <div className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-[11.5px] text-white/90">
                  <MapPin className="h-3 w-3 text-sky-300 shrink-0" />
                  {cities.length > 1 ? (
                    <select
                      aria-label="切换问答关联城市"
                      value={activeCity.id}
                      onChange={(e) => void selectCity(Number(e.target.value))}
                      className="cursor-pointer bg-transparent pr-1 text-[11.5px] font-medium text-white outline-none"
                    >
                      {cities.map((c) => (
                        <option
                          key={c.id}
                          value={c.id}
                          className="bg-slate-900 text-white"
                        >
                          {getCityDisplayName(c)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="font-medium">
                      {getCityDisplayName(activeCity)}
                    </span>
                  )}
                  {activeWeather && (
                    <span className="border-l border-white/15 pl-1.5 text-sky-200 tabular-nums">
                      {formatTemperature(
                        activeWeather.current.temperature2m,
                        settings.temperatureUnit,
                        false
                      )}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        </GlassCard>

        {/* 9 Scenario Chips + Optional Comparison & History Range Controls */}
        <GlassCard className="shrink-0 px-3.5 py-2.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium tracking-wide text-white/60">
              一键天气助手场景
            </span>

            {/* Optional quick comparison multi-select & history date range toggle pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setComparePanelOpen((v) => !v);
                  setHistoryPanelOpen(false);
                }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  comparePanelOpen || (includeCompare && selectedCompareIds.length > 0)
                    ? "border-sky-300/45 bg-sky-500/25 text-sky-100"
                    : "border-white/15 bg-white/[0.07] text-white/75 hover:bg-white/15 hover:text-white"
                }`}
              >
                <GitCompareArrows className="h-3 w-3" />
                <span>
                  对比城市
                  {selectedCompareIds.length > 0
                    ? ` (${selectedCompareIds.length})`
                    : ""}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setHistoryPanelOpen((v) => !v);
                  setComparePanelOpen(false);
                }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  historyPanelOpen || includeHistory
                    ? "border-violet-300/45 bg-violet-500/25 text-violet-100"
                    : "border-white/15 bg-white/[0.07] text-white/75 hover:bg-white/15 hover:text-white"
                }`}
              >
                <CalendarRange className="h-3 w-3" />
                <span className="tabular-nums">
                  {includeHistory
                    ? `历史区间 · ${historyStartDate.slice(5)}~${historyEndDate.slice(5)}`
                    : "历史日期范围"}
                </span>
              </button>
            </div>
          </div>

          {/* All 9 Required Scenario Chips */}
          <div className="flex flex-wrap gap-1.5">
            {SCENARIO_CHIPS.map((chip) => {
              const Icon = chip.icon;
              return (
                <button
                  key={chip.intent}
                  type="button"
                  disabled={aiAsking || !activeCity}
                  onClick={() => void handleScenarioClick(chip)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.08] px-2.5 py-1 text-[11.5px] font-medium text-white/90 transition-all hover:border-sky-300/40 hover:bg-sky-400/20 hover:text-white active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Icon className="h-3.5 w-3.5 text-sky-300" />
                  <span>{chip.label}</span>
                </button>
              );
            })}
          </div>

          {/* Collapsible Comparison City Multi-Select Drawer */}
          {comparePanelOpen && (
            <div className="mt-2.5 rounded-xl border border-sky-300/25 bg-slate-950/50 p-2.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-medium text-sky-100">
                  选择要与「{activeCity ? getCityDisplayName(activeCity) : "当前城市"}
                  」对比的城市
                </span>
                <div className="flex items-center gap-2 text-[11px]">
                  {otherCities.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCompareIds(otherCities.map((c) => c.id));
                          setIncludeCompare(true);
                        }}
                        className="text-sky-300 hover:text-sky-200"
                      >
                        全选
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCompareIds([]);
                          setIncludeCompare(false);
                        }}
                        className="text-white/55 hover:text-white"
                      >
                        清空
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setComparePanelOpen(false)}
                    aria-label="收起对比城市选择"
                    className="text-white/50 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {otherCities.length === 0 ? (
                <div className="flex items-center justify-between gap-2 text-[11.5px] text-white/65">
                  <span>目前仅收藏了 1 个城市，添加更多城市即可多城对比。</span>
                  <button
                    type="button"
                    onClick={() => setActiveTab("cities")}
                    className="shrink-0 rounded-lg border border-sky-300/35 bg-sky-500/20 px-2 py-1 text-[11px] text-sky-100 hover:bg-sky-500/30"
                  >
                    前往添加城市
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {otherCities.map((city) => {
                    const checked = selectedCompareIds.includes(city.id);
                    return (
                      <button
                        key={city.id}
                        type="button"
                        onClick={() => toggleCompareCity(city.id)}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] transition-colors ${
                          checked
                            ? "border-sky-300/50 bg-sky-500/30 text-white"
                            : "border-white/15 bg-white/[0.06] text-white/75 hover:bg-white/12"
                        }`}
                      >
                        {checked && <Check className="h-3 w-3 text-sky-200" />}
                        <span>{getCityDisplayName(city)}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Collapsible History Date Range Drawer */}
          {historyPanelOpen && (
            <div className="mt-2.5 rounded-xl border border-violet-300/25 bg-slate-950/50 p-2.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[11.5px] font-medium text-violet-100">
                    历史天气上下文日期范围
                  </span>
                  <div className="flex items-center gap-1">
                    {[7, 14, 30].map((days) => (
                      <button
                        key={days}
                        type="button"
                        onClick={() => applyHistoryPreset(days)}
                        className="rounded-md border border-white/15 bg-white/10 px-1.5 py-0.5 text-[10.5px] text-white/80 hover:border-violet-300/40 hover:bg-violet-500/25 hover:text-white"
                      >
                        近 {days} 天
                      </button>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setHistoryPanelOpen(false)}
                  aria-label="收起历史日期设置"
                  className="text-white/50 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <label className="flex items-center gap-1.5 text-[11.5px] text-white/75">
                  <span>开始</span>
                  <input
                    type="date"
                    value={historyStartDate}
                    max={historyEndDate || maxHistoryDate}
                    onChange={(e) => {
                      setHistoryStartDate(e.target.value);
                      setIncludeHistory(true);
                    }}
                    className="glass-input px-2 py-1 text-xs tabular-nums [color-scheme:dark]"
                  />
                </label>

                <label className="flex items-center gap-1.5 text-[11.5px] text-white/75">
                  <span>结束</span>
                  <input
                    type="date"
                    value={historyEndDate}
                    min={historyStartDate}
                    max={maxHistoryDate}
                    onChange={(e) => {
                      setHistoryEndDate(e.target.value);
                      setIncludeHistory(true);
                    }}
                    className="glass-input px-2 py-1 text-xs tabular-nums [color-scheme:dark]"
                  />
                </label>

                <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-[11.5px] text-white/80">
                  <input
                    type="checkbox"
                    checked={includeHistory}
                    onChange={(e) => setIncludeHistory(e.target.checked)}
                    className="h-3.5 w-3.5 accent-sky-400"
                  />
                  <span>提问时附带此历史区间</span>
                </label>
              </div>
            </div>
          )}
        </GlassCard>

        {/* Error Banner */}
        {aiError && (
          <div className="shrink-0">
            <ErrorState
              compact
              title="AI 助手请求失败"
              message={aiError}
              onRetry={
                lastRequestRef.current
                  ? () => {
                      if (lastRequestRef.current) {
                        void askAi(lastRequestRef.current);
                      }
                    }
                  : undefined
              }
            />
          </div>
        )}

        {/* Chat Message List */}
        <GlassCard className="flex min-h-0 flex-1 flex-col overflow-hidden p-3.5">
          <div className="flex-1 min-h-0 overflow-y-auto weather-scroll space-y-3.5 pr-1">
            {!activeCity ? (
              <div className="flex h-full min-h-[220px] items-center justify-center p-4">
                <EmptyState
                  title="请先添加一个城市"
                  description="AI 天气助手严格基于真实气象观测与预报数据进行回答。添加或定位城市后即可开启智能天气问答。"
                  action={
                    <GlassButton
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => setActiveTab("cities")}
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      <span>前往城市管理</span>
                    </GlassButton>
                  }
                />
              </div>
            ) : aiMessages.length === 0 && !aiAsking ? (
              <div className="flex h-full min-h-[220px] flex-col items-center justify-center px-6 text-center">
                <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/20 bg-white/10 shadow-lg">
                  {activeWeather ? (
                    <WeatherIcon
                      weatherCode={activeWeather.current.weatherCode}
                      isDay={activeWeather.current.isDay}
                      size={40}
                      animated={animationsActive}
                    />
                  ) : (
                    <Sparkles className="h-7 w-7 text-sky-300" />
                  )}
                </div>
                <h3 className="text-base font-semibold tracking-tight text-white">
                  你好，我是你的 AI 天气助手
                </h3>
                <p className="mt-1.5 max-w-md text-xs leading-relaxed text-white/70">
                  当前已绑定{" "}
                  <span className="font-medium text-white">
                    {getCityDisplayName(activeCity)}
                  </span>
                  {activeWeather && activeWmo
                    ? `（实时 ${formatTemperature(
                        activeWeather.current.temperature2m,
                        settings.temperatureUnit,
                        true
                      )} · ${activeWmo.labelZh}）`
                    : ""}
                  。所有回答严格基于真实天气数据上下文，支持穿衣、出行、运动、降雨、多城对比与历史天气分析。
                </p>
                <p className="mt-2 text-[11.5px] text-sky-200/75">
                  点击上方任意场景标签一键提问，或在下方输入框自由提问
                </p>
              </div>
            ) : (
              <>
                {aiMessages.map((msg) => (
                  <MessageBubble key={msg.id} message={msg} />
                ))}

                {/* Loading Typing Indicator */}
                {aiAsking && (
                  <div className="flex justify-start">
                    <div className="inline-flex items-center gap-3 rounded-2xl rounded-tl-sm border border-white/15 bg-slate-950/55 px-4 py-3 text-xs text-white/85 backdrop-blur-xl">
                      <div className="flex items-center gap-1">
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
                        {aiConfig.hasApiKey
                          ? `正在结合真实天气上下文调用 ${aiConfig.model} 生成回答...`
                          : "正在通过本地规则引擎分析真实天气数据..."}
                      </span>
                    </div>
                  </div>
                )}
              </>
            )}
            <div ref={messagesEndRef} />
          </div>
        </GlassCard>

        {/* Bottom Input Bar */}
        <GlassCard className="shrink-0 p-2.5">
          {((includeCompare && selectedCompareIds.length > 0) || includeHistory) && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5 px-1">
              <span className="text-[10.5px] text-white/50">将附带上下文：</span>
              {includeCompare && selectedCompareIds.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-sky-300/35 bg-sky-500/20 px-2 py-0.5 text-[10.5px] text-sky-100">
                  <GitCompareArrows className="h-3 w-3" />
                  <span>对比 {selectedCompareIds.length} 个城市</span>
                  <button
                    type="button"
                    onClick={() => {
                      setIncludeCompare(false);
                      setSelectedCompareIds([]);
                    }}
                    aria-label="移除对比城市上下文"
                    className="ml-0.5 text-sky-200/70 hover:text-white"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </span>
              )}
              {includeHistory && (
                <span className="inline-flex items-center gap-1 rounded-full border border-violet-300/35 bg-violet-500/20 px-2 py-0.5 text-[10.5px] text-violet-100 tabular-nums">
                  <CalendarRange className="h-3 w-3" />
                  <span>
                    历史 {historyStartDate} ~ {historyEndDate}
                  </span>
                  <button
                    type="button"
                    onClick={() => setIncludeHistory(false)}
                    aria-label="移除历史日期上下文"
                    className="ml-0.5 text-violet-200/70 hover:text-white"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </span>
              )}
            </div>
          )}

          <div className="flex items-end gap-2">
            <textarea
              ref={textareaRef}
              rows={1}
              value={promptInput}
              disabled={aiAsking || !activeCity}
              onChange={handleTextareaChange}
              onKeyDown={handleTextareaKeyDown}
              placeholder={
                activeCity
                  ? `向天气助手提问（当前：${getCityDisplayName(
                      activeCity
                    )}），Enter 发送，Shift+Enter 换行...`
                  : "请先在城市管理中添加城市..."
              }
              className="glass-input max-h-28 min-h-[40px] flex-1 resize-none px-3.5 py-2.5 text-[13px] leading-snug weather-scroll disabled:opacity-50"
            />
            <GlassButton
              type="button"
              variant="primary"
              disabled={!promptInput.trim() || aiAsking || !activeCity}
              loading={aiAsking}
              onClick={() => void handleSendManual()}
              title="发送消息"
              className="h-10 shrink-0 px-4 text-xs"
            >
              {!aiAsking && <Send className="h-3.5 w-3.5" />}
              <span>发送</span>
            </GlassButton>
          </div>
        </GlassCard>
      </div>
    </div>
  );
}

export default AiAssistantPage;
