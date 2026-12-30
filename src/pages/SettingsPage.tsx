import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  Bell,
  CalendarDays,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Cpu,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderArchive,
  Globe,
  Info,
  KeyRound,
  LayoutGrid,
  Loader2,
  MapPin,
  Palette,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Workflow,
  Zap,
} from "lucide-react";
import {
  ErrorState,
  GlassBadge,
  GlassButton,
  GlassToggle,
  LoadingState,
} from "@/components/GlassPrimitives";
import { weatherIpc } from "@/services/ipc";
import { useV2Store } from "@/stores/useV2Store";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type { PrimaryNavSection } from "@/types/v2";
import type {
  AiTestResult,
  AlertSeverity,
  DatabaseInfo,
  TemperatureUnit,
  WidgetSizePreset,
  WindSpeedUnit,
} from "@/types/weather";

interface AiPreset {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
}

const AI_PRESETS: AiPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
  },
  {
    id: "siliconflow",
    label: "硅基流动",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "Qwen/Qwen2.5-7B-Instruct",
  },
  {
    id: "qwen",
    label: "通义千问",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
  },
];

const REFRESH_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0, label: "关闭" },
  { value: 5, label: "5分钟" },
  { value: 15, label: "15分钟" },
  { value: 30, label: "30分钟" },
  { value: 60, label: "60分钟" },
];

const SEVERITY_OPTIONS: Array<{
  value: AlertSeverity;
  label: string;
  sublabel: string;
  activeClass: string;
}> = [
  {
    value: "Extreme",
    label: "Extreme",
    sublabel: "极端",
    activeClass: "bg-rose-500/30 text-rose-100 border-rose-400/50",
  },
  {
    value: "Severe",
    label: "Severe",
    sublabel: "严重",
    activeClass: "bg-orange-500/30 text-orange-100 border-orange-400/50",
  },
  {
    value: "Moderate",
    label: "Moderate",
    sublabel: "中等",
    activeClass: "bg-amber-500/30 text-amber-100 border-amber-400/50",
  },
  {
    value: "Minor",
    label: "Minor",
    sublabel: "轻微",
    activeClass: "bg-sky-500/30 text-sky-100 border-sky-400/50",
  },
];

const TECH_STACK = [
  "Tauri 2",
  "Rust",
  "React 19",
  "TypeScript",
  "Tailwind CSS",
  "Framer Motion",
  "Recharts",
  "MapLibre GL JS",
  "SQLite",
];

const DATA_SOURCES = [
  {
    name: "Open-Meteo",
    desc: "全球实时气象、逐小时/16天预报、空气质量与历史再分析数据",
    url: "https://open-meteo.com/",
  },
  {
    name: "RainViewer",
    desc: "实时降水雷达瓦片图层与过去 2 小时降水动画帧",
    url: "https://www.rainviewer.com/",
  },
  {
    name: "NWS (National Weather Service)",
    desc: "官方灾害性天气实时预警推送（覆盖美国及领地）",
    url: "https://www.weather.gov/",
  },
  {
    name: "OpenFreeMap",
    desc: "免费开放矢量底图瓦片服务（用于天气雷达底图）",
    url: "https://openfreemap.org/",
  },
];

const SECTION_LINKS = [
  { id: "sec-general", label: "常规与单位" },
  { id: "sec-widget", label: "小组件与窗口" },
  { id: "sec-appearance", label: "外观与性能" },
  { id: "sec-alerts", label: "气象预警" },
  { id: "sec-ai", label: "AI 助手" },
  { id: "sec-database", label: "数据管理" },
  { id: "sec-event-bus", label: "事件总线" },
  { id: "sec-about", label: "关于" },
];

const V2_QUICK_JUMP_CARDS: Array<{
  section: PrimaryNavSection;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  accentClass: string;
}> = [
  {
    section: "ambient",
    title: "桌面感知",
    subtitle: "主题联动与动态壁纸",
    icon: Palette,
    accentClass: "text-amber-300",
  },
  {
    section: "automation",
    title: "天气自动化",
    subtitle: "触发规则与执行日志",
    icon: Workflow,
    accentClass: "text-sky-300",
  },
  {
    section: "calendar",
    title: "天气日历",
    subtitle: "日程源同步与出行风险",
    icon: CalendarDays,
    accentClass: "text-emerald-300",
  },
  {
    section: "travel",
    title: "旅行规划",
    subtitle: "目的地打包与气候评分",
    icon: Compass,
    accentClass: "text-indigo-300",
  },
];

function getEventBadgeTone(
  eventType: string
): "default" | "info" | "success" | "warning" | "danger" {
  const lower = eventType.toLowerCase();
  if (lower.includes("alert") || lower.includes("error")) return "danger";
  if (lower.includes("automation") || lower.includes("trigger"))
    return "warning";
  if (lower.includes("ambient") || lower.includes("theme") || lower.includes("wallpaper"))
    return "info";
  if (lower.includes("weather") || lower.includes("sync")) return "success";
  return "default";
}

function formatEventTime(iso: string): string {
  if (!iso) return "--";
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso.slice(0, 19).replace("T", " ");
    return new Intl.DateTimeFormat("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(dt);
  } catch {
    return iso.slice(0, 19).replace("T", " ");
  }
}

function summarizeEventPayload(payload: Record<string, unknown>): string {
  const keys = Object.keys(payload);
  if (keys.length === 0) return "";
  try {
    const text = JSON.stringify(payload);
    return text.length > 140 ? `${text.slice(0, 137)}...` : text;
  } catch {
    return "";
  }
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "--";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function extractError(err: unknown): string {
  if (typeof err === "string") return err;
  if (
    err &&
    typeof err === "object" &&
    "message" in err &&
    typeof (err as { message: unknown }).message === "string"
  ) {
    return (err as { message: string }).message;
  }
  return "操作失败，请稍后重试";
}

interface SettingRowProps {
  title: string;
  description?: string;
  children: React.ReactNode;
}

function SettingRow({ title, description, children }: SettingRowProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3.5 first:pt-1 last:pb-1">
      <div className="min-w-0 flex-1 pr-2">
        <div className="text-sm font-medium text-white/95">{title}</div>
        {description && (
          <p className="text-xs text-white/58 mt-0.5 leading-relaxed">
            {description}
          </p>
        )}
      </div>
      <div className="shrink-0 flex items-center gap-2">{children}</div>
    </div>
  );
}

interface SectionCardProps {
  id: string;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  subtitle?: string;
  badge?: React.ReactNode;
  children: React.ReactNode;
}

function SectionCard({
  id,
  icon: Icon,
  title,
  subtitle,
  badge,
  children,
}: SectionCardProps) {
  return (
    <section id={id} className="glass-card p-5 space-y-4 scroll-mt-4">
      <div className="flex items-start justify-between gap-3 pb-3 border-b border-white/12">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-white/12 border border-white/16 flex items-center justify-center shrink-0">
            <Icon className="w-4 h-4 text-sky-300" />
          </div>
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-white/96 tracking-tight">
              {title}
            </h2>
            {subtitle && (
              <p className="text-xs text-white/55 mt-0.5">{subtitle}</p>
            )}
          </div>
        </div>
        {badge && <div className="shrink-0">{badge}</div>}
      </div>
      <div className="divide-y divide-white/10">{children}</div>
    </section>
  );
}

export function SettingsPage() {
  const isTauri = useWeatherStore((s) => s.isTauri);
  const settings = useWeatherStore((s) => s.settings);
  const cities = useWeatherStore((s) => s.cities);
  const aiConfig = useWeatherStore((s) => s.aiConfig);
  const updateSettings = useWeatherStore((s) => s.updateSettings);
  const setDefaultCity = useWeatherStore((s) => s.setDefaultCity);
  const detectAndAddLocation = useWeatherStore((s) => s.detectAndAddLocation);
  const refreshAiConfig = useWeatherStore((s) => s.refreshAiConfig);
  const initialize = useWeatherStore((s) => s.initialize);
  const showToast = useWeatherStore((s) => s.showToast);

  const recentEvents = useV2Store((s) => s.recentEvents);
  const loadRecentEvents = useV2Store((s) => s.loadRecentEvents);
  const setPrimarySection = useV2Store((s) => s.setPrimarySection);

  // Event bus diagnostic refresh state
  const [eventsRefreshing, setEventsRefreshing] = useState(false);

  // Geolocation action state
  const [locating, setLocating] = useState(false);

  // Autostart OS-synced state
  const [autostartEnabled, setAutostartEnabled] = useState<boolean>(
    settings.launchAtStartup
  );
  const [autostartBusy, setAutostartBusy] = useState(false);

  // AI BYOK local form state
  const [aiBaseUrl, setAiBaseUrl] = useState<string>(
    aiConfig.baseUrl || settings.aiBaseUrl || "https://api.openai.com/v1"
  );
  const [aiModel, setAiModel] = useState<string>(
    aiConfig.model || settings.aiModel || "gpt-4o-mini"
  );
  const [aiApiKey, setAiApiKey] = useState<string>("");
  const [showApiKey, setShowApiKey] = useState<boolean>(false);
  const [aiTemperature, setAiTemperature] = useState<number>(
    Number.isFinite(aiConfig.temperature)
      ? aiConfig.temperature
      : settings.aiTemperature
  );
  const [aiSaving, setAiSaving] = useState(false);
  const [aiTesting, setAiTesting] = useState(false);
  const [aiClearing, setAiClearing] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<AiTestResult | null>(null);

  // Database management state
  const [dbInfo, setDbInfo] = useState<DatabaseInfo | null>(null);
  const [dbLoading, setDbLoading] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [lastBackupPath, setLastBackupPath] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState(false);
  const [restorePath, setRestorePath] = useState("");
  const [confirmingRestore, setConfirmingRestore] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);

  // Keep AI form synced when store's aiConfig updates
  useEffect(() => {
    setAiBaseUrl(aiConfig.baseUrl || "https://api.openai.com/v1");
    setAiModel(aiConfig.model || "gpt-4o-mini");
    setAiTemperature(
      Number.isFinite(aiConfig.temperature) ? aiConfig.temperature : 0.4
    );
  }, [aiConfig.baseUrl, aiConfig.model, aiConfig.temperature]);

  const loadDatabaseInfo = useCallback(async () => {
    if (!isTauri) {
      setDbInfo(null);
      setDbError(null);
      return;
    }
    setDbLoading(true);
    setDbError(null);
    try {
      const info = await weatherIpc.getDatabaseInfo();
      setDbInfo(info);
    } catch (err) {
      setDbError(extractError(err));
    } finally {
      setDbLoading(false);
    }
  }, [isTauri]);

  // Sync autostart status, AI config, and SQLite DB info on mount
  useEffect(() => {
    if (!isTauri) {
      return;
    }

    let cancelled = false;

    void weatherIpc
      .getAutostartStatus()
      .then((status) => {
        if (!cancelled) {
          setAutostartEnabled(status);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAutostartEnabled(
            useWeatherStore.getState().settings.launchAtStartup
          );
        }
      });

    void refreshAiConfig();
    void loadDatabaseInfo();
    void loadRecentEvents(20);

    return () => {
      cancelled = true;
    };
  }, [isTauri, refreshAiConfig, loadDatabaseInfo, loadRecentEvents]);

  const handleRefreshEvents = useCallback(async () => {
    setEventsRefreshing(true);
    try {
      await loadRecentEvents(20);
    } finally {
      setEventsRefreshing(false);
    }
  }, [loadRecentEvents]);

  useEffect(() => {
    if (!isTauri) {
      setAutostartEnabled(settings.launchAtStartup);
    }
  }, [isTauri, settings.launchAtStartup]);

  const defaultCityId =
    cities.find((c) => c.isDefault)?.id ?? cities[0]?.id ?? "";

  const scrollToSection = (sectionId: string) => {
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({
        behavior: settings.reduceMotion ? "auto" : "smooth",
        block: "start",
      });
    }
  };

  // Handlers
  const handleLocateNow = async () => {
    setLocating(true);
    try {
      await detectAndAddLocation();
    } finally {
      setLocating(false);
    }
  };

  const handleToggleAutostart = async (next: boolean) => {
    if (!isTauri) {
      setAutostartEnabled(next);
      await updateSettings({ launchAtStartup: next });
      return;
    }

    setAutostartBusy(true);
    try {
      const confirmed = await weatherIpc.setAutostart(next);
      setAutostartEnabled(confirmed);
      await updateSettings({ launchAtStartup: confirmed });
      showToast(
        confirmed ? "已开启开机自启动" : "已关闭开机自启动",
        "success"
      );
    } catch (err) {
      showToast(`设置开机自启动失败：${extractError(err)}`, "error");
    } finally {
      setAutostartBusy(false);
    }
  };

  const handleSaveAiConfig = async () => {
    const trimmedBase = aiBaseUrl.trim() || "https://api.openai.com/v1";
    const trimmedModel = aiModel.trim() || "gpt-4o-mini";

    if (!isTauri) {
      showToast("AI 配置保存仅在 Windows 桌面客户端可用", "warning");
      return;
    }

    setAiSaving(true);
    try {
      const savedConfig = await weatherIpc.saveAiConfig({
        baseUrl: trimmedBase,
        model: trimmedModel,
        apiKey: aiApiKey.trim() ? aiApiKey.trim() : null,
        temperature: aiTemperature,
      });
      // Immediately clear API key from component memory after persisting to Windows Credential Manager
      setAiApiKey("");
      setShowApiKey(false);
      setAiTestResult(null);
      // Keep store settings in sync so subsequent updateSettings calls preserve saved AI metadata
      useWeatherStore.setState((s) => ({
        aiConfig: savedConfig,
        settings: {
          ...s.settings,
          aiBaseUrl: savedConfig.baseUrl,
          aiModel: savedConfig.model,
          aiTemperature: savedConfig.temperature,
        },
      }));
      await refreshAiConfig();
      showToast("AI 助手配置已安全保存", "success");
    } catch (err) {
      showToast(`保存 AI 配置失败：${extractError(err)}`, "error");
    } finally {
      setAiSaving(false);
    }
  };

  const handleTestAiConnection = async () => {
    if (!isTauri) {
      showToast("连接测试仅在 Windows 桌面客户端可用", "warning");
      return;
    }

    setAiTesting(true);
    setAiTestResult(null);
    try {
      const result = await weatherIpc.testAiConnection();
      setAiTestResult(result);
      showToast(
        result.ok
          ? `连接成功 (${result.latencyMs} ms)`
          : `连接测试未通过：${result.message}`,
        result.ok ? "success" : "warning"
      );
    } catch (err) {
      const msg = extractError(err);
      setAiTestResult({
        ok: false,
        latencyMs: 0,
        model: aiModel,
        message: msg,
      });
      showToast(`AI 连接测试失败：${msg}`, "error");
    } finally {
      setAiTesting(false);
    }
  };

  const handleClearAiKey = async () => {
    if (!isTauri) {
      showToast("清除密钥仅在 Windows 桌面客户端可用", "warning");
      return;
    }

    setAiClearing(true);
    try {
      await weatherIpc.clearAiApiKey();
      setAiApiKey("");
      setShowApiKey(false);
      setAiTestResult(null);
      await refreshAiConfig();
      showToast("已从 Windows 凭据管理器清除 API 密钥", "info");
    } catch (err) {
      showToast(`清除密钥失败：${extractError(err)}`, "error");
    } finally {
      setAiClearing(false);
    }
  };

  const handleBackupDatabase = async () => {
    if (!isTauri) {
      showToast("数据库备份仅在 Windows 桌面客户端可用", "warning");
      return;
    }
    setBackingUp(true);
    try {
      const savedPath = await weatherIpc.backupDatabase();
      setLastBackupPath(savedPath);
      setCopiedPath(false);
      showToast("数据库备份已保存", "success");
    } catch (err) {
      showToast(`备份数据库失败：${extractError(err)}`, "error");
    } finally {
      setBackingUp(false);
    }
  };

  const handleCopyBackupPath = async () => {
    if (!lastBackupPath) return;
    try {
      await navigator.clipboard.writeText(lastBackupPath);
      setCopiedPath(true);
      window.setTimeout(() => setCopiedPath(false), 2000);
    } catch {
      showToast("复制路径失败，请手动复制", "warning");
    }
  };

  const handleRestoreDatabase = async () => {
    const trimmed = restorePath.trim();
    if (!trimmed) {
      showToast("请先输入备份数据库文件路径", "warning");
      return;
    }
    if (!isTauri) {
      showToast("数据库恢复仅在 Windows 桌面客户端可用", "warning");
      return;
    }
    setRestoring(true);
    try {
      const updatedInfo = await weatherIpc.restoreDatabase(trimmed);
      setDbInfo(updatedInfo);
      setRestorePath("");
      setConfirmingRestore(false);
      await initialize();
      showToast("数据库已恢复并重新加载所有配置与城市", "success");
    } catch (err) {
      showToast(`恢复数据库失败：${extractError(err)}`, "error");
    } finally {
      setRestoring(false);
    }
  };

  const handleClearWeatherCache = async () => {
    if (!isTauri) {
      showToast("清理缓存仅在 Windows 桌面客户端可用", "warning");
      return;
    }
    setClearingCache(true);
    try {
      const cleared = await weatherIpc.clearWeatherCache();
      await loadDatabaseInfo();
      showToast(`已清理 ${cleared} 条本地天气缓存`, "success");
    } catch (err) {
      showToast(`清理缓存失败：${extractError(err)}`, "error");
    } finally {
      setClearingCache(false);
    }
  };

  const handleOpenExternal = async (url: string) => {
    if (isTauri) {
      try {
        await weatherIpc.openExternalUrl(url);
        return;
      } catch {
        // Fallback to window.open below
      }
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const hasUnsavedAiChanges =
    aiApiKey.trim().length > 0 ||
    aiBaseUrl.trim() !== aiConfig.baseUrl ||
    aiModel.trim() !== aiConfig.model ||
    Math.abs(aiTemperature - aiConfig.temperature) > 0.005;

  return (
    <div className="max-w-3xl mx-auto space-y-5 pb-8">
      {/* Page Header & Quick Section Jump Pills */}
      <div className="space-y-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white/96">
            设置
          </h1>
          <p className="text-xs text-white/60 mt-1">
            管理单位偏好、桌面小组件外观、性能功耗、预警通知、AI 模型与本地数据库
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {SECTION_LINKS.map((sec) => (
            <button
              key={sec.id}
              type="button"
              onClick={() => scrollToSection(sec.id)}
              className="px-3 py-1 rounded-full text-xs text-white/75 hover:text-white bg-white/10 hover:bg-white/18 border border-white/12 transition-colors"
            >
              {sec.label}
            </button>
          ))}
        </div>

        {/* v2.0.0 Workspace Quick-Jump Cards */}
        <div
          className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1"
          data-testid="settings-v2-quick-jumps"
        >
          {V2_QUICK_JUMP_CARDS.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.section}
                type="button"
                onClick={() => setPrimarySection(card.section)}
                className="group text-left p-2.5 rounded-2xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/12 hover:border-white/24 transition-all backdrop-blur-md"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <Icon className={`w-3.5 h-3.5 shrink-0 ${card.accentClass}`} />
                    <span className="text-xs font-semibold text-white/95 truncate">
                      {card.title}
                    </span>
                  </span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-white/40 group-hover:text-sky-300 transition-colors shrink-0" />
                </div>
                <p className="text-[10.5px] text-white/55 mt-1 truncate">
                  {card.subtitle}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* 1. 常规与单位 */}
      <SectionCard
        id="sec-general"
        icon={Globe}
        title="常规与单位"
        subtitle="语言、计量单位、数据同步与默认定位"
      >
        {/* 1. 语言 */}
        <SettingRow
          title="界面语言"
          description="切换界面显示与天气状况描述语言"
        >
          <div className="inline-flex p-0.5 rounded-xl bg-black/25 border border-white/12">
            {(
              [
                { value: "zh-CN", label: "简体中文" },
                { value: "en-US", label: "English" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => void updateSettings({ language: opt.value })}
                className={`px-3 py-1.5 rounded-[10px] text-xs font-medium transition-all ${
                  settings.language === opt.value
                    ? "bg-white/22 text-white shadow-sm"
                    : "text-white/65 hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </SettingRow>

        {/* 2. 温度单位 */}
        <SettingRow
          title="温度单位"
          description="全局实时温度、体感温度、预报与图表单位"
        >
          <div className="inline-flex p-0.5 rounded-xl bg-black/25 border border-white/12">
            {(
              [
                { value: "celsius", label: "°C 摄氏度" },
                { value: "fahrenheit", label: "°F 华氏度" },
              ] as Array<{ value: TemperatureUnit; label: string }>
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() =>
                  void updateSettings({ temperatureUnit: opt.value })
                }
                className={`px-3 py-1.5 rounded-[10px] text-xs font-medium transition-all ${
                  settings.temperatureUnit === opt.value
                    ? "bg-white/22 text-white shadow-sm"
                    : "text-white/65 hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </SettingRow>

        {/* 3. 风速单位 */}
        <SettingRow
          title="风速单位"
          description="用于实时风速、阵风及预报趋势展示"
        >
          <div className="inline-flex p-0.5 rounded-xl bg-black/25 border border-white/12">
            {(
              [
                { value: "kmh", label: "km/h" },
                { value: "ms", label: "m/s" },
                { value: "mph", label: "mph" },
              ] as Array<{ value: WindSpeedUnit; label: string }>
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() =>
                  void updateSettings({ windSpeedUnit: opt.value })
                }
                className={`px-3 py-1.5 rounded-[10px] text-xs font-medium transition-all ${
                  settings.windSpeedUnit === opt.value
                    ? "bg-white/22 text-white shadow-sm"
                    : "text-white/65 hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </SettingRow>

        {/* 4. 自动刷新频率 */}
        <SettingRow
          title="自动刷新频率"
          description="窗口可见时按间隔后台静默更新天气与预警数据"
        >
          <div className="inline-flex flex-wrap p-0.5 rounded-xl bg-black/25 border border-white/12">
            {REFRESH_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() =>
                  void updateSettings({ autoRefreshMinutes: opt.value })
                }
                className={`px-2.5 py-1.5 rounded-[10px] text-xs font-medium transition-all ${
                  settings.autoRefreshMinutes === opt.value
                    ? "bg-white/22 text-white shadow-sm"
                    : "text-white/65 hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </SettingRow>

        {/* 5. 默认城市选择器 */}
        <SettingRow
          title="默认城市"
          description="启动应用时优先加载并展示的默认城市"
        >
          {cities.length > 0 ? (
            <select
              aria-label="选择默认城市"
              value={defaultCityId}
              onChange={(e) => {
                const nextId = Number(e.target.value);
                if (Number.isFinite(nextId)) {
                  void setDefaultCity(nextId);
                }
              }}
              className="glass-input h-9 px-3 text-xs min-w-[180px] max-w-[240px] cursor-pointer"
            >
              {cities.map((city) => (
                <option
                  key={city.id}
                  value={city.id}
                  className="bg-slate-900 text-white"
                >
                  {city.localName || city.name}
                  {city.admin1 ? ` · ${city.admin1}` : ""}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-xs text-white/50">
              暂无城市，请先添加或定位
            </span>
          )}
        </SettingRow>

        {/* 6. 自动定位开关 + 立即定位 */}
        <SettingRow
          title="自动定位"
          description="允许通过 Windows 位置服务或网络定位获取当前所在城市"
        >
          <GlassButton
            size="sm"
            variant="primary"
            loading={locating}
            onClick={() => void handleLocateNow()}
          >
            {!locating && <MapPin className="w-3.5 h-3.5" />}
            <span>{locating ? "定位中..." : "立即定位"}</span>
          </GlassButton>
          <GlassToggle
            checked={settings.autoLocationEnabled}
            onChange={(next) =>
              void updateSettings({ autoLocationEnabled: next })
            }
          />
        </SettingRow>
      </SectionCard>

      {/* 2. 桌面小组件与窗口 */}
      <SectionCard
        id="sec-widget"
        icon={LayoutGrid}
        title="桌面小组件与窗口"
        subtitle="自定义浮窗尺寸、半透明质感、置顶锁定与系统启动行为"
      >
        {/* 7. 小组件尺寸 */}
        <SettingRow
          title="紧凑小组件尺寸"
          description="调整紧凑桌面卡片的默认宽高比例（小 / 中 / 大）"
        >
          <div className="inline-flex p-0.5 rounded-xl bg-black/25 border border-white/12">
            {(
              [
                { value: "small", label: "小" },
                { value: "medium", label: "中" },
                { value: "large", label: "大" },
              ] as Array<{ value: WidgetSizePreset; label: string }>
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => void updateSettings({ widgetSize: opt.value })}
                className={`px-4 py-1.5 rounded-[10px] text-xs font-medium transition-all ${
                  settings.widgetSize === opt.value
                    ? "bg-white/22 text-white shadow-sm"
                    : "text-white/65 hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </SettingRow>

        {/* 8. 透明度滑块 */}
        <SettingRow
          title="毛玻璃背景透明度"
          description="调节天气背景层的不透明度（55%–100%）"
        >
          <div className="flex items-center gap-3 min-w-[200px]">
            <input
              type="range"
              min={0.55}
              max={1}
              step={0.01}
              aria-label="窗口背景透明度"
              value={settings.widgetOpacity}
              onChange={(e) =>
                void updateSettings({ widgetOpacity: Number(e.target.value) })
              }
              className="weather-range flex-1"
            />
            <span className="text-xs font-semibold text-white/90 tabular-nums w-10 text-right">
              {Math.round(settings.widgetOpacity * 100)}%
            </span>
          </div>
        </SettingRow>

        {/* 9. 始终置顶 */}
        <SettingRow
          title="始终置顶"
          description="保持桌面天气浮窗位于其他普通应用窗口之上"
        >
          <GlassToggle
            checked={settings.alwaysOnTop}
            onChange={(next) => void updateSettings({ alwaysOnTop: next })}
          />
        </SettingRow>

        {/* 10. 锁定窗口位置 */}
        <SettingRow
          title="锁定窗口位置"
          description="开启后禁止拖动与缩放窗口，防止日常操作误触移动"
        >
          <GlassToggle
            checked={settings.positionLocked}
            onChange={(next) => void updateSettings({ positionLocked: next })}
          />
        </SettingRow>

        {/* 11. 开机自启动 */}
        <SettingRow
          title="开机自启动"
          description="登录 Windows 时自动启动 Weather 并恢复上次窗口位置"
        >
          {autostartBusy && (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-300" />
          )}
          <GlassToggle
            checked={autostartEnabled}
            disabled={autostartBusy}
            onChange={(next) => void handleToggleAutostart(next)}
          />
        </SettingRow>
      </SectionCard>

      {/* 3. 外观与性能 */}
      <SectionCard
        id="sec-appearance"
        icon={Cpu}
        title="外观与性能"
        subtitle="精细平衡实时动态气象画布与轻量化桌面资源占用"
      >
        {/* 12. 动态天气背景动画开关 */}
        <SettingRow
          title="动态天气背景动画"
          description="根据当前实时天气渲染晴空光晕、流云、雨滴、飘雪、雾霭与闪电效果"
        >
          <GlassToggle
            checked={settings.animationsEnabled}
            onChange={(next) =>
              void updateSettings({ animationsEnabled: next })
            }
          />
        </SettingRow>

        {/* 13. 减少动态效果 */}
        <SettingRow
          title="减少动态效果"
          description="减弱页面切换过渡与图标微动效，适合偏好静态视觉的用户"
        >
          <GlassToggle
            checked={settings.reduceMotion}
            onChange={(next) => void updateSettings({ reduceMotion: next })}
          />
        </SettingRow>

        {/* 14. 低功耗模式 */}
        <SettingRow
          title="低功耗模式"
          description="启用 CPU/FPS 节流与粒子降采样：将天气画布帧率限制至低频模式、削减粒子数量，并在窗口失焦或隐藏到托盘时立即挂起渲染，显著降低笔记本 CPU 与 GPU 占用"
        >
          {settings.lowPowerMode && (
            <GlassBadge tone="success">
              <Zap className="w-3 h-3" />
              节能中
            </GlassBadge>
          )}
          <GlassToggle
            checked={settings.lowPowerMode}
            onChange={(next) => void updateSettings({ lowPowerMode: next })}
          />
        </SettingRow>
      </SectionCard>

      {/* 4. 气象预警通知 */}
      <SectionCard
        id="sec-alerts"
        icon={Bell}
        title="气象预警通知"
        subtitle="检测到新触发的高级别灾害天气预警时发送 Windows 系统通知"
      >
        {/* 15. 启用系统预警通知 */}
        <SettingRow
          title="启用系统预警通知"
          description="当关注城市出现新的官方气象预警时推送桌面提醒（自动去重，避免重复打扰）"
        >
          <GlassToggle
            checked={settings.notificationsEnabled}
            onChange={(next) =>
              void updateSettings({ notificationsEnabled: next })
            }
          />
        </SettingRow>

        {/* 16. 最低通知级别 */}
        <SettingRow
          title="最低通知级别"
          description="仅当预警严重程度达到或高于所选等级时弹出系统通知"
        >
          <div
            className={`inline-flex flex-wrap gap-1.5 transition-opacity ${
              settings.notificationsEnabled ? "opacity-100" : "opacity-50"
            }`}
          >
            {SEVERITY_OPTIONS.map((opt) => {
              const active = settings.alertMinSeverity === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() =>
                    void updateSettings({ alertMinSeverity: opt.value })
                  }
                  className={`px-2.5 py-1.5 rounded-xl text-xs font-medium border transition-all ${
                    active
                      ? opt.activeClass
                      : "bg-white/8 text-white/65 border-white/12 hover:bg-white/14 hover:text-white"
                  }`}
                >
                  <span>{opt.label}</span>
                  <span className="ml-1 text-[10px] opacity-75">
                    {opt.sublabel}
                  </span>
                </button>
              );
            })}
          </div>
        </SettingRow>
      </SectionCard>

      {/* 5. AI 天气助手 (BYOK) */}
      <SectionCard
        id="sec-ai"
        icon={Sparkles}
        title="AI 天气助手 (BYOK)"
        subtitle="支持任意 OpenAI 兼容接口；未配置密钥时自动切换本地气象规则引擎"
        badge={
          aiConfig.hasApiKey ? (
            <GlassBadge tone="success">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
              已配置密钥
            </GlassBadge>
          ) : (
            <GlassBadge tone="default">
              <KeyRound className="w-3.5 h-3.5" />
              未配置 · 本地引擎模式
            </GlassBadge>
          )
        }
      >
        <div className="pt-2 space-y-4">
          {/* Quick Provider Presets */}
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-white/75">
              快速填充常用服务商预设
            </div>
            <div className="flex flex-wrap gap-2">
              {AI_PRESETS.map((preset) => {
                const isSelected =
                  aiBaseUrl.trim().replace(/\/+$/, "") ===
                  preset.baseUrl.replace(/\/+$/, "");
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setAiBaseUrl(preset.baseUrl);
                      setAiModel(preset.model);
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-all ${
                      isSelected
                        ? "bg-sky-400/25 text-sky-100 border-sky-300/45"
                        : "bg-white/8 text-white/75 border-white/14 hover:bg-white/15 hover:text-white"
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* API Base URL & Model Name */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-white/80">
                API Base URL
              </span>
              <input
                type="url"
                value={aiBaseUrl}
                onChange={(e) => setAiBaseUrl(e.target.value)}
                placeholder="https://api.openai.com/v1"
                spellCheck={false}
                className="glass-input w-full h-9 px-3 text-xs"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-white/80">
                Model Name
              </span>
              <input
                type="text"
                value={aiModel}
                onChange={(e) => setAiModel(e.target.value)}
                placeholder="gpt-4o-mini"
                spellCheck={false}
                className="glass-input w-full h-9 px-3 text-xs"
              />
            </label>
          </div>

          {/* API Key Input with Eye Toggle & Security Notice */}
          <div className="space-y-2">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-white/80">API Key</span>
              <div className="relative">
                <input
                  type={showApiKey ? "text" : "password"}
                  value={aiApiKey}
                  onChange={(e) => setAiApiKey(e.target.value)}
                  placeholder={
                    aiConfig.hasApiKey
                      ? "已保存安全密钥（留空则保持现有密钥不变）"
                      : "输入 OpenAI 兼容 API Key (sk-...)"
                  }
                  autoComplete="off"
                  spellCheck={false}
                  className="glass-input w-full h-9 pl-3 pr-10 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowApiKey((v) => !v)}
                  aria-label={showApiKey ? "隐藏 API 密钥" : "显示 API 密钥"}
                  title={showApiKey ? "隐藏密钥" : "显示密钥"}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-lg text-white/55 hover:text-white hover:bg-white/10 transition-colors"
                >
                  {showApiKey ? (
                    <EyeOff className="w-3.5 h-3.5" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </label>

            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-400/20 text-[11px] text-emerald-100/90">
              <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0" />
              <span>
                密钥仅保存在 Windows 凭据管理器，不写入源码、数据库或日志
              </span>
            </div>
          </div>

          {/* Temperature Slider */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-white/80">
                生成温度 (Temperature)
              </span>
              <span className="text-xs font-semibold text-sky-200 tabular-nums">
                {aiTemperature.toFixed(2)}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-[11px] text-white/50 shrink-0">
                0.0 严谨准确
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                aria-label="AI 生成温度"
                value={aiTemperature}
                onChange={(e) => setAiTemperature(Number(e.target.value))}
                className="weather-range flex-1"
              />
              <span className="text-[11px] text-white/50 shrink-0">
                1.0 创意自然
              </span>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <GlassButton
              variant="primary"
              loading={aiSaving}
              onClick={() => void handleSaveAiConfig()}
            >
              {!aiSaving && <Save className="w-3.5 h-3.5" />}
              <span>保存配置</span>
            </GlassButton>

            <GlassButton
              variant="default"
              loading={aiTesting}
              onClick={() => void handleTestAiConnection()}
            >
              {!aiTesting && <Zap className="w-3.5 h-3.5 text-amber-300" />}
              <span>{aiTesting ? "测试中..." : "测试连接"}</span>
            </GlassButton>

            <GlassButton
              variant="danger"
              loading={aiClearing}
              disabled={!aiConfig.hasApiKey}
              onClick={() => void handleClearAiKey()}
            >
              {!aiClearing && <Trash2 className="w-3.5 h-3.5" />}
              <span>清除密钥</span>
            </GlassButton>

            {hasUnsavedAiChanges && (
              <span className="text-[11px] text-amber-200/90 ml-auto">
                有未保存的更改，请先点击「保存配置」
              </span>
            )}
          </div>

          {/* Connection Test Result Banner */}
          {aiTestResult && (
            <div
              className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs ${
                aiTestResult.ok
                  ? "bg-emerald-500/14 border-emerald-400/35 text-emerald-100"
                  : "bg-rose-500/14 border-rose-400/35 text-rose-100"
              }`}
            >
              {aiTestResult.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
              )}
              <div className="space-y-0.5 min-w-0">
                <div className="font-medium flex flex-wrap items-center gap-2">
                  <span>
                    {aiTestResult.ok ? "AI API 连接正常" : "AI API 连接失败"}
                  </span>
                  {aiTestResult.latencyMs > 0 && (
                    <span className="px-1.5 py-0.5 rounded-md bg-black/25 text-[11px] tabular-nums">
                      延迟 {aiTestResult.latencyMs} ms
                    </span>
                  )}
                  {aiTestResult.model && (
                    <span className="text-[11px] opacity-80">
                      模型：{aiTestResult.model}
                    </span>
                  )}
                </div>
                <p className="text-[11px] opacity-85 break-words">
                  {aiTestResult.message}
                </p>
              </div>
            </div>
          )}
        </div>
      </SectionCard>

      {/* 6. 数据管理 (SQLite) */}
      <SectionCard
        id="sec-database"
        icon={Database}
        title="数据管理 (SQLite)"
        subtitle="查看本地 SQLite 存储状态、一键备份/恢复数据库或清理天气缓存"
        badge={
          <GlassButton
            size="sm"
            variant="default"
            disabled={dbLoading || !isTauri}
            onClick={() => void loadDatabaseInfo()}
          >
            <RefreshCw
              className={`w-3 h-3 ${dbLoading ? "animate-spin" : ""}`}
            />
            <span>刷新状态</span>
          </GlassButton>
        }
      >
        <div className="pt-2 space-y-4">
          {/* DB Path & Summary Metadata */}
          {dbLoading && !dbInfo ? (
            <LoadingState compact message="正在读取 SQLite 数据库信息..." />
          ) : dbError ? (
            <ErrorState
              compact
              title="读取数据库信息失败"
              message={dbError}
              onRetry={() => void loadDatabaseInfo()}
            />
          ) : dbInfo ? (
            <div className="space-y-3">
              <div className="p-3 rounded-xl bg-black/22 border border-white/10 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-white/55">
                    数据库路径
                  </span>
                  <div className="flex items-center gap-1.5">
                    <GlassBadge tone="info">
                      {dbInfo.isPortable ? "便携模式" : "标准应用数据目录"}
                    </GlassBadge>
                    <GlassBadge tone="default" className="tabular-nums">
                      Schema v{dbInfo.schemaVersion}
                    </GlassBadge>
                    <GlassBadge tone="default" className="tabular-nums">
                      {formatBytes(dbInfo.sizeBytes)}
                    </GlassBadge>
                  </div>
                </div>
                <div className="text-xs font-mono text-white/85 break-all select-text">
                  {dbInfo.dbPath}
                </div>
              </div>

              {/* Row Counts */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {[
                  { label: "城市", count: dbInfo.cityCount },
                  { label: "缓存", count: dbInfo.cacheCount },
                  { label: "历史", count: dbInfo.historyCount },
                  { label: "本地记录", count: dbInfo.recordCount },
                  { label: "预警", count: dbInfo.alertCount },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="p-2.5 rounded-xl bg-white/[0.07] border border-white/10 text-center"
                  >
                    <div className="text-base font-semibold text-white/95 tabular-nums">
                      {stat.count}
                    </div>
                    <div className="text-[11px] text-white/55 mt-0.5">
                      {stat.label}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-white/[0.06] border border-white/10 text-xs text-white/60">
              默认路径：
              <span className="font-mono text-white/80">
                %APPDATA%/com.weather.desktop/weather.db
              </span>
              （桌面运行时自动加载实时统计）
            </div>
          )}

          {/* Backup & Clear Cache Actions */}
          <div className="flex flex-wrap items-center gap-2.5">
            <GlassButton
              variant="primary"
              loading={backingUp}
              onClick={() => void handleBackupDatabase()}
            >
              {!backingUp && <Download className="w-3.5 h-3.5" />}
              <span>{backingUp ? "备份中..." : "备份数据库"}</span>
            </GlassButton>

            <GlassButton
              variant="default"
              loading={clearingCache}
              onClick={() => void handleClearWeatherCache()}
            >
              {!clearingCache && <Trash2 className="w-3.5 h-3.5 text-amber-300" />}
              <span>{clearingCache ? "清理中..." : "清理天气缓存"}</span>
            </GlassButton>
          </div>

          {/* Saved Backup Path Display */}
          {lastBackupPath && (
            <div className="p-3 rounded-xl bg-emerald-500/14 border border-emerald-400/30 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-200">
                  <FolderArchive className="w-3.5 h-3.5" />
                  备份文件已保存
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyBackupPath()}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] bg-white/12 hover:bg-white/20 text-white transition-colors"
                >
                  {copiedPath ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-300" />
                      <span>已复制</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>复制路径</span>
                    </>
                  )}
                </button>
              </div>
              <div className="text-[11px] font-mono text-emerald-100/90 break-all select-text">
                {lastBackupPath}
              </div>
            </div>
          )}

          {/* Restore Database Form */}
          <div className="pt-3 border-t border-white/10 space-y-2.5">
            <div className="text-xs font-medium text-white/85">恢复数据库</div>
            <p className="text-[11px] text-white/55">
              输入此前导出的 <span className="font-mono">.db</span>{" "}
              备份文件完整路径，恢复后将自动重新加载所有设置、城市与历史记录。
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={restorePath}
                onChange={(e) => {
                  setRestorePath(e.target.value);
                  setConfirmingRestore(false);
                }}
                placeholder="例如：C:\Users\...\weather-backup-20261229.db"
                spellCheck={false}
                className="glass-input flex-1 h-9 px-3 text-xs font-mono"
              />
              {!confirmingRestore ? (
                <GlassButton
                  variant="default"
                  disabled={restoring}
                  onClick={() => {
                    if (!restorePath.trim()) {
                      showToast("请先输入备份数据库文件路径", "warning");
                      return;
                    }
                    setConfirmingRestore(true);
                  }}
                >
                  <RotateCcw className="w-3.5 h-3.5 text-amber-300" />
                  <span>恢复数据库</span>
                </GlassButton>
              ) : (
                <div className="flex items-center gap-1.5 shrink-0">
                  <GlassButton
                    variant="danger"
                    loading={restoring}
                    onClick={() => void handleRestoreDatabase()}
                  >
                    {!restoring && <Check className="w-3.5 h-3.5" />}
                    <span>{restoring ? "恢复中..." : "确认覆盖恢复"}</span>
                  </GlassButton>
                  <GlassButton
                    variant="ghost"
                    disabled={restoring}
                    onClick={() => setConfirmingRestore(false)}
                  >
                    取消
                  </GlassButton>
                </div>
              )}
            </div>
          </div>
        </div>
      </SectionCard>

      {/* 6.5 Weather Event Bus 最近事件诊断 */}
      <SectionCard
        id="sec-event-bus"
        icon={Activity}
        title="Weather Event Bus 最近事件诊断"
        subtitle="实时观测桌面感知、气象刷新、预警与自动化引擎的内部事件流（只读诊断视图）"
        badge={
          <div className="flex items-center gap-2">
            <GlassBadge tone="default" className="tabular-nums">
              {recentEvents.length} 条记录
            </GlassBadge>
            <GlassButton
              size="sm"
              variant="default"
              disabled={eventsRefreshing || !isTauri}
              onClick={() => void handleRefreshEvents()}
            >
              <RefreshCw
                className={`w-3 h-3 ${eventsRefreshing ? "animate-spin" : ""}`}
              />
              <span>刷新事件</span>
            </GlassButton>
          </div>
        }
      >
        <div className="pt-2 space-y-2" data-testid="event-bus-diagnostics">
          {recentEvents.length === 0 ? (
            <div className="p-3.5 rounded-xl bg-white/[0.05] border border-white/10 text-xs text-white/60">
              暂无最近事件记录（事件总线在天气同步、主题切换、预警到达或自动化触发时自动写入）。
            </div>
          ) : (
            <div className="max-h-60 overflow-y-auto weather-scroll space-y-1.5 pr-1">
              {recentEvents.slice(0, 20).map((evt) => {
                const payloadPreview = summarizeEventPayload(evt.payload);
                return (
                  <div
                    key={evt.eventId}
                    className="p-2.5 rounded-xl bg-black/22 border border-white/10 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <GlassBadge tone={getEventBadgeTone(evt.eventType)}>
                          {evt.eventType}
                        </GlassBadge>
                        <span className="text-[11px] text-white/65 truncate">
                          {evt.source}
                        </span>
                        <span className="text-[10px] text-white/40 font-mono">
                          v{evt.schemaVersion}
                        </span>
                      </div>
                      <span className="text-[10.5px] text-white/50 tabular-nums shrink-0">
                        {formatEventTime(evt.occurredAt)}
                      </span>
                    </div>
                    {payloadPreview && (
                      <div className="text-[10.5px] font-mono text-white/55 truncate select-text">
                        {payloadPreview}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </SectionCard>

      {/* 7. 关于 Weather v2.0.0 */}
      <SectionCard
        id="sec-about"
        icon={Info}
        title="关于 Weather v2.0.0"
        subtitle="Intelligent Weather Desktop Environment · Apple 风格 Windows 智能桌面气象环境"
        badge={<GlassBadge tone="info">v2.0.0</GlassBadge>}
      >
        <div className="pt-2 space-y-4">
          {/* Tech Stack */}
          <div className="space-y-2">
            <div className="text-xs font-medium text-white/75">技术栈</div>
            <div className="flex flex-wrap gap-1.5">
              {TECH_STACK.map((tech) => (
                <GlassBadge key={tech} tone="default" className="rounded-lg">
                  {tech}
                </GlassBadge>
              ))}
            </div>
          </div>

          {/* Data Source Attributions */}
          <div className="space-y-2">
            <div className="text-xs font-medium text-white/75">
              气象数据与地图来源声明
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {DATA_SOURCES.map((source) => (
                <button
                  key={source.name}
                  type="button"
                  onClick={() => void handleOpenExternal(source.url)}
                  className="text-left p-3 rounded-xl bg-white/[0.06] hover:bg-white/12 border border-white/10 transition-colors group"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white/92">
                      {source.name}
                    </span>
                    <ExternalLink className="w-3.5 h-3.5 text-white/45 group-hover:text-sky-300 transition-colors shrink-0" />
                  </div>
                  <p className="text-[11px] text-white/58 mt-1 leading-relaxed">
                    {source.desc}
                  </p>
                </button>
              ))}
            </div>
          </div>

          {/* Privacy Statement */}
          <div className="p-3.5 rounded-xl bg-black/22 border border-white/10 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-medium text-white/90">
              <ShieldCheck className="w-4 h-4 text-sky-300" />
              <span>隐私与本地优先承诺</span>
            </div>
            <p className="text-[11px] text-white/62 leading-relaxed">
              Weather 采用本地优先架构：所有城市偏好、天气缓存、历史记录与 AI
              对话均保存在您的本地 SQLite
              数据库中，不收集或上传任何用户遥测数据。可选的 AI 天气助手采用
              BYOK（自带密钥）模式，API 密钥通过 Windows
              凭据管理器加密托管，绝不写入源码、数据库或运行日志；位置服务仅在您主动开启自动定位或点击「立即定位」时触发。
            </p>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}

export default SettingsPage;
