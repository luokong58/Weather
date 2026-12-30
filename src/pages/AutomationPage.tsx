import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  CloudLightning,
  CloudRain,
  Columns3,
  Cpu,
  Filter,
  Flame,
  GitBranch,
  History,
  KeyRound,
  Lock,
  Maximize2,
  Palette,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Rows3,
  Save,
  ShieldCheck,
  Sparkles,
  Sun,
  Thermometer,
  Timer,
  Trash2,
  Volume2,
  Wind,
  Workflow,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import {
  EmptyState,
  ErrorState,
  GlassBadge,
  GlassButton,
  GlassCard,
  GlassToggle,
  LoadingState,
} from "@/components/GlassPrimitives";
import { useV2Store } from "@/stores/useV2Store";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type {
  AutomationAction,
  AutomationCondition,
  AutomationExecution,
  AutomationRule,
  AutomationRuleInput,
  AutomationTrigger,
} from "@/types/v2";

// ============================================================================
// Constants & Strict Allowlist Metadata (1:1 mirror of automation_engine.rs)
// ============================================================================

type TriggerKind =
  | "temperature"
  | "precipitation_probability"
  | "wind_speed"
  | "weather_alert"
  | "air_quality"
  | "sunrise_sunset"
  | "schedule";

type OperatorKind = "gt" | "gte" | "lt" | "lte" | "eq" | "contains" | "any";

type ConditionKind =
  | "time_window"
  | "city"
  | "weather_state"
  | "temperature_range";

type AllowlistedActionKind =
  | "windows_notification"
  | "switch_ambient_theme"
  | "expand_widget"
  | "play_alert_sound"
  | "generate_ai_summary";

interface TriggerMeta {
  kind: TriggerKind;
  label: string;
  unit: string;
  defaultOp: OperatorKind;
  defaultThreshold: number | null;
  defaultValueText: string | null;
  valueMode: "number" | "alert" | "solar" | "schedule";
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

const TRIGGER_OPTIONS: TriggerMeta[] = [
  {
    kind: "temperature",
    label: "温度",
    unit: "°C",
    defaultOp: "gte",
    defaultThreshold: 35,
    defaultValueText: null,
    valueMode: "number",
    description: "监测城市实时 2m 气温",
    icon: Thermometer,
  },
  {
    kind: "precipitation_probability",
    label: "降雨概率",
    unit: "%",
    defaultOp: "gte",
    defaultThreshold: 60,
    defaultValueText: null,
    valueMode: "number",
    description: "监测未来 6 小时最高降水概率",
    icon: CloudRain,
  },
  {
    kind: "wind_speed",
    label: "风速",
    unit: "km/h",
    defaultOp: "gte",
    defaultThreshold: 40,
    defaultValueText: null,
    valueMode: "number",
    description: "监测当前 10m 实时风速",
    icon: Wind,
  },
  {
    kind: "weather_alert",
    label: "天气预警",
    unit: "",
    defaultOp: "any",
    defaultThreshold: null,
    defaultValueText: null,
    valueMode: "alert",
    description: "监测官方生效气象预警事件或等级",
    icon: AlertTriangle,
  },
  {
    kind: "air_quality",
    label: "空气质量",
    unit: "AQI",
    defaultOp: "gte",
    defaultThreshold: 150,
    defaultValueText: null,
    valueMode: "number",
    description: "监测当前 US/EU 空气质量指数",
    icon: Wind,
  },
  {
    kind: "sunrise_sunset",
    label: "日出日落",
    unit: "",
    defaultOp: "eq",
    defaultThreshold: null,
    defaultValueText: "sunset",
    valueMode: "solar",
    description: "监测日出或日落 ±45 分钟时段",
    icon: Sun,
  },
  {
    kind: "schedule",
    label: "定时条件",
    unit: "时",
    defaultOp: "eq",
    defaultThreshold: 8,
    defaultValueText: null,
    valueMode: "schedule",
    description: "按城市本地整点小时定时评估",
    icon: Clock,
  },
];

const OPERATOR_OPTIONS: Array<{
  value: OperatorKind;
  symbol: string;
  label: string;
}> = [
  { value: "gt", symbol: ">", label: "> (大于)" },
  { value: "gte", symbol: ">=", label: ">= (大于等于)" },
  { value: "lt", symbol: "<", label: "< (小于)" },
  { value: "lte", symbol: "<=", label: "<= (小于等于)" },
  { value: "eq", symbol: "=", label: "= (等于)" },
  { value: "contains", symbol: "包含", label: "包含 (contains)" },
  { value: "any", symbol: "任意", label: "任意 (any)" },
];

const CONDITION_KIND_OPTIONS: Array<{
  kind: ConditionKind;
  label: string;
  shortDesc: string;
}> = [
  { kind: "time_window", label: "时间窗口", shortDesc: "限定本地小时时段" },
  { kind: "city", label: "指定城市", shortDesc: "仅针对特定关注城市" },
  { kind: "weather_state", label: "天气状态", shortDesc: "匹配当前天气场景" },
  { kind: "temperature_range", label: "温度区间", shortDesc: "限定实时温度范围" },
];

const WEATHER_SCENE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "clear", label: "晴朗 (clear)" },
  { value: "partly-cloudy", label: "局部多云 (partly-cloudy)" },
  { value: "cloudy", label: "阴天 (cloudy)" },
  { value: "fog", label: "有雾 (fog)" },
  { value: "rain", label: "降雨 (rain)" },
  { value: "snow", label: "降雪 (snow)" },
  { value: "thunderstorm", label: "雷暴 (thunderstorm)" },
  { value: "sunrise", label: "日出时段 (sunrise)" },
  { value: "sunset", label: "日落时段 (sunset)" },
  { value: "night", label: "夜间 (night)" },
  { value: "any", label: "任意天气 (any)" },
];

interface AllowlistedActionMeta {
  kind: AllowlistedActionKind;
  label: string;
  shortLabel: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

const ALLOWLISTED_ACTION_OPTIONS: AllowlistedActionMeta[] = [
  {
    kind: "windows_notification",
    label: "Windows 系统通知",
    shortLabel: "系统通知",
    description: "推送原生 Windows 桌面通知卡片",
    icon: Bell,
  },
  {
    kind: "switch_ambient_theme",
    label: "切换天气主题",
    shortLabel: "切换主题",
    description: "平滑切换内置玻璃氛围桌面主题",
    icon: Palette,
  },
  {
    kind: "expand_widget",
    label: "展开桌面小组件",
    shortLabel: "展开小组件",
    description: "自动展开桌面天气浮窗展示详细实况",
    icon: Maximize2,
  },
  {
    kind: "play_alert_sound",
    label: "播放系统提示音",
    shortLabel: "系统提示音",
    description: "调用 Win32 MessageBeep 原生安全提示音",
    icon: Volume2,
  },
  {
    kind: "generate_ai_summary",
    label: "生成 AI 天气摘要",
    shortLabel: "AI 摘要",
    description: "结合实况与空气质量生成智能简报",
    icon: Sparkles,
  },
];

const BUILTIN_THEME_OPTIONS: Array<{
  slug: string;
  name: string;
  accentColor: string;
}> = [
  { slug: "weather-auto-clear", name: "晴空蔚蓝", accentColor: "#38bdf8" },
  { slug: "weather-sunrise-gold", name: "晨曦金辉", accentColor: "#fbbf24" },
  { slug: "weather-sunset-amber", name: "落日琥珀", accentColor: "#fb7185" },
  { slug: "weather-night-indigo", name: "静谧夜蓝", accentColor: "#818cf8" },
  { slug: "weather-rain-slate", name: "烟雨青灰", accentColor: "#2dd4bf" },
  { slug: "weather-snow-frost", name: "霜雪银白", accentColor: "#e0f2fe" },
];

const SOUND_KIND_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "default", label: "标准提示音 (Default / MB_OK)" },
  { value: "info", label: "信息提示音 (Info / Asterisk)" },
  { value: "warning", label: "警告提示音 (Warning / Exclamation)" },
  { value: "error", label: "严重告警音 (Critical / Hand)" },
  { value: "question", label: "询问提示音 (Question)" },
];

const SOLAR_PHASE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "sunrise", label: "日出 (sunrise)" },
  { value: "sunset", label: "日落 (sunset)" },
  { value: "any", label: "日出或日落 (any)" },
];

const COOLDOWN_PRESETS = [0, 15, 30, 60, 120, 360] as const;
const MAX_RETRY_OPTIONS = [0, 1, 2, 3, 4, 5] as const;

interface QuickPresetSpec {
  key: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  accentClass: string;
  buildInput: () => AutomationRuleInput;
}

const QUICK_PRESETS: QuickPresetSpec[] = [
  {
    key: "rain-alert",
    label: "降雨预警通知",
    icon: CloudRain,
    accentClass: "border-sky-300/35 bg-sky-500/16 text-sky-100 hover:bg-sky-500/26",
    buildInput: () => ({
      id: null,
      name: "降雨预警通知",
      description: "未来 6 小时降水概率达到 65% 及以上时，在日间出行窗口发送 Windows 系统通知",
      enabled: true,
      trigger: {
        kind: "precipitation_probability",
        operator: "gte",
        threshold: 65,
        valueText: null,
      },
      conditions: [
        {
          kind: "time_window",
          logic: "and",
          startHour: 7,
          endHour: 22,
          cityId: null,
          minValue: null,
          maxValue: null,
          weatherScene: null,
        },
      ],
      actions: [
        {
          kind: "windows_notification",
          title: "降雨出行预警",
          message: "未来 6 小时降雨概率较高，外出请记得随身携带雨具。",
          themeSlug: null,
          soundKind: null,
        },
      ],
      cooldownMinutes: 60,
      maxRetries: 1,
    }),
  },
  {
    key: "heat-expand",
    label: "高温展开小组件",
    icon: Flame,
    accentClass: "border-amber-300/35 bg-amber-500/16 text-amber-100 hover:bg-amber-500/26",
    buildInput: () => ({
      id: null,
      name: "高温展开小组件",
      description: "当实时气温达到 35°C 及以上时自动展开桌面小组件并发送防暑降温提醒",
      enabled: true,
      trigger: {
        kind: "temperature",
        operator: "gte",
        threshold: 35,
        valueText: null,
      },
      conditions: [],
      actions: [
        {
          kind: "expand_widget",
          title: null,
          message: null,
          themeSlug: null,
          soundKind: null,
        },
        {
          kind: "windows_notification",
          title: "高温防暑提醒",
          message: "当前室外气温已达到 35°C 以上，请注意防暑防晒并及时补水。",
          themeSlug: null,
          soundKind: null,
        },
      ],
      cooldownMinutes: 120,
      maxRetries: 1,
    }),
  },
  {
    key: "storm-theme-sound",
    label: "雷雨切换主题并提示音",
    icon: CloudLightning,
    accentClass: "border-violet-300/35 bg-violet-500/16 text-violet-100 hover:bg-violet-500/26",
    buildInput: () => ({
      id: null,
      name: "雷雨切换主题并提示音",
      description: "监测到雷雨/风暴天气时切换烟雨青灰氛围主题并播放原生系统警示提示音",
      enabled: true,
      trigger: {
        kind: "weather_alert",
        operator: "any",
        threshold: null,
        valueText: null,
      },
      conditions: [
        {
          kind: "weather_state",
          logic: "and",
          weatherScene: "thunderstorm",
          cityId: null,
          startHour: null,
          endHour: null,
          minValue: null,
          maxValue: null,
        },
      ],
      actions: [
        {
          kind: "switch_ambient_theme",
          title: null,
          message: null,
          themeSlug: "weather-rain-slate",
          soundKind: null,
        },
        {
          kind: "play_alert_sound",
          title: null,
          message: null,
          themeSlug: null,
          soundKind: "warning",
        },
      ],
      cooldownMinutes: 45,
      maxRetries: 2,
    }),
  },
  {
    key: "aqi-ai-summary",
    label: "差空气质量生成 AI 摘要",
    icon: Sparkles,
    accentClass: "border-emerald-300/35 bg-emerald-500/16 text-emerald-100 hover:bg-emerald-500/26",
    buildInput: () => ({
      id: null,
      name: "差空气质量生成 AI 摘要",
      description: "当空气质量指数 AQI 达到 150 及以上时自动生成 AI 防护摘要并发送桌面提醒",
      enabled: true,
      trigger: {
        kind: "air_quality",
        operator: "gte",
        threshold: 150,
        valueText: null,
      },
      conditions: [],
      actions: [
        {
          kind: "generate_ai_summary",
          title: "空气质量防护 AI 摘要",
          message: "结合当前 AQI 与风向风速，生成户外运动与室内通风防护建议。",
          themeSlug: null,
          soundKind: null,
        },
        {
          kind: "windows_notification",
          title: "空气质量偏低提醒",
          message: "当前 AQI 已超过 150，建议减少户外剧烈活动并佩戴防护口罩。",
          themeSlug: null,
          soundKind: null,
        },
      ],
      cooldownMinutes: 180,
      maxRetries: 2,
    }),
  },
];

// ============================================================================
// Pure Helpers
// ============================================================================

function createBlankDraft(): AutomationRuleInput {
  return {
    id: null,
    name: "自定义气象自动化规则",
    description: "当满足触发条件与过滤规则时，安全执行白名单桌面动作",
    enabled: true,
    trigger: {
      kind: "precipitation_probability",
      operator: "gte",
      threshold: 60,
      valueText: null,
    },
    conditions: [],
    actions: [
      {
        kind: "windows_notification",
        title: "天气自动化提醒",
        message: "检测到天气指标满足规则条件，请关注最新实况变化。",
        themeSlug: null,
        soundKind: null,
      },
    ],
    cooldownMinutes: 60,
    maxRetries: 1,
  };
}

function ruleToDraft(rule: AutomationRule): AutomationRuleInput {
  return {
    id: rule.id,
    name: rule.name,
    description: rule.description,
    enabled: rule.enabled,
    trigger: {
      kind: rule.trigger.kind,
      operator: rule.trigger.operator,
      threshold: rule.trigger.threshold ?? null,
      valueText: rule.trigger.valueText ?? null,
    },
    conditions: rule.conditions.map((c) => ({
      kind: c.kind,
      logic: c.logic?.toLowerCase() === "or" ? "or" : "and",
      cityId: c.cityId ?? null,
      startHour: c.startHour ?? null,
      endHour: c.endHour ?? null,
      minValue: c.minValue ?? null,
      maxValue: c.maxValue ?? null,
      weatherScene: c.weatherScene ?? null,
    })),
    actions: rule.actions.map((a) => ({
      kind: a.kind,
      title: a.title ?? null,
      message: a.message ?? null,
      themeSlug: a.themeSlug ?? null,
      soundKind: a.soundKind ?? null,
    })),
    cooldownMinutes: rule.cooldownMinutes,
    maxRetries: Math.min(5, Math.max(0, rule.maxRetries)),
  };
}

function createDefaultCondition(
  kind: ConditionKind,
  logic: "and" | "or",
  defaultCityId: number | null
): AutomationCondition {
  switch (kind) {
    case "time_window":
      return {
        kind: "time_window",
        logic,
        startHour: 7,
        endHour: 22,
        cityId: null,
        minValue: null,
        maxValue: null,
        weatherScene: null,
      };
    case "city":
      return {
        kind: "city",
        logic,
        cityId: defaultCityId,
        startHour: null,
        endHour: null,
        minValue: null,
        maxValue: null,
        weatherScene: null,
      };
    case "weather_state":
      return {
        kind: "weather_state",
        logic,
        weatherScene: "rain",
        cityId: null,
        startHour: null,
        endHour: null,
        minValue: null,
        maxValue: null,
      };
    case "temperature_range":
      return {
        kind: "temperature_range",
        logic,
        minValue: 10,
        maxValue: 30,
        cityId: null,
        startHour: null,
        endHour: null,
        weatherScene: null,
      };
  }
}

function createDefaultAction(kind: AllowlistedActionKind): AutomationAction {
  switch (kind) {
    case "windows_notification":
      return {
        kind: "windows_notification",
        title: "天气自动化提醒",
        message: "当前天气已满足自动化规则条件，请留意出行安排。",
        themeSlug: null,
        soundKind: null,
      };
    case "switch_ambient_theme":
      return {
        kind: "switch_ambient_theme",
        title: null,
        message: null,
        themeSlug: "weather-rain-slate",
        soundKind: null,
      };
    case "expand_widget":
      return {
        kind: "expand_widget",
        title: null,
        message: null,
        themeSlug: null,
        soundKind: null,
      };
    case "play_alert_sound":
      return {
        kind: "play_alert_sound",
        title: null,
        message: null,
        themeSlug: null,
        soundKind: "warning",
      };
    case "generate_ai_summary":
      return {
        kind: "generate_ai_summary",
        title: "AI 天气防护摘要",
        message: "结合最新气象指标生成简明出行与防护建议。",
        themeSlug: null,
        soundKind: null,
      };
  }
}

function getTriggerMeta(kind: string): TriggerMeta {
  return (
    TRIGGER_OPTIONS.find((item) => item.kind === kind) ?? TRIGGER_OPTIONS[0]
  );
}

function getOperatorSymbol(op: string): string {
  return (
    OPERATOR_OPTIONS.find((item) => item.value === op.toLowerCase())?.symbol ??
    op
  );
}

function getActionMeta(kind: string): AllowlistedActionMeta | null {
  return (
    ALLOWLISTED_ACTION_OPTIONS.find((item) => item.kind === kind) ?? null
  );
}

function formatTriggerSentence(trigger: AutomationTrigger): string {
  const meta = getTriggerMeta(trigger.kind);
  const op = trigger.operator.toLowerCase();
  const sym = getOperatorSymbol(op);

  if (trigger.kind === "sunrise_sunset") {
    if (op === "any") return `当处于 日出 / 日落 任意阶段 时触发`;
    const phaseLabel =
      SOLAR_PHASE_OPTIONS.find((p) => p.value === trigger.valueText)?.label ??
      trigger.valueText ??
      "日出/日落";
    return `当太阳阶段 ${sym} ${phaseLabel} 时触发`;
  }

  if (trigger.kind === "weather_alert") {
    const val = trigger.valueText?.trim();
    if (op === "any" && !val) return `当监测到任意生效官方气象预警时触发`;
    if (val) return `当天气预警 ${sym}「${val}」时触发`;
    if (trigger.threshold !== null && trigger.threshold !== undefined) {
      return `当生效预警数量 ${sym} ${trigger.threshold} 条时触发`;
    }
    return `当存在官方天气预警时触发`;
  }

  if (trigger.kind === "schedule") {
    if (op === "any") return `每个本地整点周期检查触发`;
    if (op === "contains" && trigger.valueText?.trim()) {
      return `当本地整点包含 [${trigger.valueText.trim()}] 时触发`;
    }
    if (trigger.threshold !== null && trigger.threshold !== undefined) {
      const hh = String(Math.max(0, Math.min(23, Math.round(trigger.threshold)))).padStart(2, "0");
      return `当本地时间 ${sym} ${hh}:00 时触发`;
    }
    return `按定时条件 (${sym}) 触发`;
  }

  if (op === "any") {
    return `当获取任意 ${meta.label} 数据时触发`;
  }

  if (trigger.threshold !== null && trigger.threshold !== undefined && Number.isFinite(trigger.threshold)) {
    return `当 ${meta.label} ${sym} ${trigger.threshold}${meta.unit ? ` ${meta.unit}` : ""} 时触发`;
  }

  return `当 ${meta.label} ${sym} 设定阈值时触发`;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "尚未触发";
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    return new Intl.DateTimeFormat("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(dt);
  } catch {
    return iso;
  }
}

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return "尚未触发";
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    return new Intl.DateTimeFormat("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(dt);
  } catch {
    return iso;
  }
}

function formatExecutedActionLabel(raw: string): string {
  const colonIdx = raw.indexOf(":");
  const kind = colonIdx >= 0 ? raw.slice(0, colonIdx).trim() : raw.trim();
  const detail = colonIdx >= 0 ? raw.slice(colonIdx + 1).trim() : "";
  const meta = getActionMeta(kind);
  if (!meta) return raw;
  return detail ? `${meta.shortLabel} · ${detail}` : meta.label;
}

interface ExecutionStatusStyle {
  tone: "default" | "info" | "success" | "warning" | "danger";
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}

function getExecutionStatusStyle(status: string): ExecutionStatusStyle {
  switch (status) {
    case "success":
      return {
        tone: "success",
        label: "success · 执行成功",
        Icon: CheckCircle2,
      };
    case "retried_success":
      return {
        tone: "warning",
        label: "retried_success · 重试成功",
        Icon: RotateCcw,
      };
    case "skipped_cooldown":
      return {
        tone: "info",
        label: "skipped_cooldown · 冷却跳过",
        Icon: Timer,
      };
    case "failed":
      return {
        tone: "danger",
        label: "failed · 执行失败",
        Icon: XCircle,
      };
    default:
      return {
        tone: "default",
        label: status || "unknown",
        Icon: Activity,
      };
  }
}

function isDraftEqualToRule(
  draft: AutomationRuleInput,
  rule: AutomationRule | null
): boolean {
  if (!rule) return false;
  return JSON.stringify(draft) === JSON.stringify(ruleToDraft(rule));
}

// ============================================================================
// Animated SVG Bezier Flow Connector (Vertical & Horizontal Modes)
// ============================================================================

interface FlowBezierConnectorProps {
  orientation: "vertical" | "horizontal";
  label: string;
  tone: "sky" | "emerald";
  reduceMotion: boolean;
}

const FlowBezierConnector: React.FC<FlowBezierConnectorProps> = ({
  orientation,
  label,
  tone,
  reduceMotion,
}) => {
  const uid = useId().replace(/:/g, "");
  const gradId = `flow-grad-${uid}`;
  const glowId = `flow-glow-${uid}`;

  const strokeStart = tone === "sky" ? "#38bdf8" : "#fbbf24";
  const strokeEnd = tone === "sky" ? "#fbbf24" : "#34d399";
  const pillClass =
    tone === "sky"
      ? "border-sky-300/35 bg-sky-950/75 text-sky-100"
      : "border-emerald-300/35 bg-emerald-950/75 text-emerald-100";

  if (orientation === "horizontal") {
    return (
      <div
        className="relative flex w-14 shrink-0 flex-col items-center justify-center self-stretch py-6"
        aria-hidden="true"
      >
        <span
          className={`mb-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-medium backdrop-blur-md ${pillClass}`}
        >
          {label}
        </span>
        <svg
          viewBox="0 0 64 96"
          className="h-24 w-14 overflow-visible"
          fill="none"
        >
          <defs>
            <linearGradient id={gradId} x1="0%" y1="50%" x2="100%" y2="50%">
              <stop offset="0%" stopColor={strokeStart} stopOpacity="0.95" />
              <stop offset="100%" stopColor={strokeEnd} stopOpacity="0.95" />
            </linearGradient>
            <filter id={glowId} x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="2.4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Subtle Bezier branch harmonics */}
          <path
            d="M 2 34 C 22 34, 30 48, 54 48"
            stroke={`url(#${gradId})`}
            strokeOpacity="0.22"
            strokeWidth="1.25"
          />
          <path
            d="M 2 62 C 22 62, 30 48, 54 48"
            stroke={`url(#${gradId})`}
            strokeOpacity="0.22"
            strokeWidth="1.25"
          />

          {/* Main static track */}
          <path
            d="M 2 48 C 20 34, 36 62, 54 48"
            stroke={`url(#${gradId})`}
            strokeOpacity="0.32"
            strokeWidth="3.5"
            strokeLinecap="round"
          />

          {/* Animated flowing dash Bezier */}
          <motion.path
            d="M 2 48 C 20 34, 36 62, 54 48"
            stroke={`url(#${gradId})`}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeDasharray="6 6"
            filter={`url(#${glowId})`}
            animate={reduceMotion ? undefined : { strokeDashoffset: [24, 0] }}
            transition={
              reduceMotion
                ? undefined
                : { duration: 1.35, repeat: Infinity, ease: "linear" }
            }
          />

          {/* Source port, traveling energy pulse, & target arrowhead */}
          <circle cx="4" cy="48" r="3" fill={strokeStart} />
          {!reduceMotion && (
            <motion.circle
              cy="48"
              r="3.2"
              fill={strokeEnd}
              filter={`url(#${glowId})`}
              animate={{ cx: [6, 52], opacity: [0.2, 1, 0.2] }}
              transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
            />
          )}
          <path
            d="M 49 42.5 L 58 48 L 49 53.5"
            stroke={strokeEnd}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    );
  }

  return (
    <div
      className="relative flex h-12 w-full items-center justify-center"
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 260 48"
        className="h-12 w-64 overflow-visible"
        fill="none"
      >
        <defs>
          <linearGradient id={gradId} x1="50%" y1="0%" x2="50%" y2="100%">
            <stop offset="0%" stopColor={strokeStart} stopOpacity="0.95" />
            <stop offset="100%" stopColor={strokeEnd} stopOpacity="0.95" />
          </linearGradient>
          <filter id={glowId} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="2.4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Symmetric outer Bezier ribbons */}
        <path
          d="M 106 2 C 106 20, 130 22, 130 41"
          stroke={`url(#${gradId})`}
          strokeOpacity="0.22"
          strokeWidth="1.25"
        />
        <path
          d="M 154 2 C 154 20, 130 22, 130 41"
          stroke={`url(#${gradId})`}
          strokeOpacity="0.22"
          strokeWidth="1.25"
        />

        {/* Main vertical Bezier track */}
        <path
          d="M 130 2 C 118 16, 142 28, 130 41"
          stroke={`url(#${gradId})`}
          strokeOpacity="0.32"
          strokeWidth="3.5"
          strokeLinecap="round"
        />

        {/* Animated dashed flow */}
        <motion.path
          d="M 130 2 C 118 16, 142 28, 130 41"
          stroke={`url(#${gradId})`}
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeDasharray="6 6"
          filter={`url(#${glowId})`}
          animate={reduceMotion ? undefined : { strokeDashoffset: [24, 0] }}
          transition={
            reduceMotion
              ? undefined
              : { duration: 1.25, repeat: Infinity, ease: "linear" }
          }
        />

        {/* Port dot, traveling energy pulse, & arrowhead */}
        <circle cx="130" cy="4" r="3" fill={strokeStart} />
        {!reduceMotion && (
          <motion.circle
            cx="130"
            r="3.2"
            fill={strokeEnd}
            filter={`url(#${glowId})`}
            animate={{ cy: [6, 40], opacity: [0.2, 1, 0.2] }}
            transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
          />
        )}
        <path
          d="M 124.5 36.5 L 130 45 L 135.5 36.5"
          stroke={strokeEnd}
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>

      <span
        className={`absolute right-4 sm:right-[calc(50%-148px)] rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium backdrop-blur-md ${pillClass}`}
      >
        {label}
      </span>
    </div>
  );
};

// ============================================================================
// Main Page Component
// ============================================================================

type LogFilterKind =
  | "all"
  | "success"
  | "retried_success"
  | "skipped_cooldown"
  | "failed"
  | "test"
  | "event";

export const AutomationPage: React.FC = () => {
  const automationRules = useV2Store((s) => s.automationRules);
  const automationExecutions = useV2Store((s) => s.automationExecutions);
  const automationLoading = useV2Store((s) => s.automationLoading);
  const automationError = useV2Store((s) => s.automationError);
  const ambientState = useV2Store((s) => s.ambientState);

  const loadAutomationData = useV2Store((s) => s.loadAutomationData);
  const loadAmbientState = useV2Store((s) => s.loadAmbientState);
  const saveAutomationRule = useV2Store((s) => s.saveAutomationRule);
  const toggleAutomationRule = useV2Store((s) => s.toggleAutomationRule);
  const deleteAutomationRule = useV2Store((s) => s.deleteAutomationRule);
  const testAutomationRule = useV2Store((s) => s.testAutomationRule);

  const cities = useWeatherStore((s) => s.cities);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const isTauri = useWeatherStore((s) => s.isTauri);
  const settings = useWeatherStore((s) => s.settings);
  const showToast = useWeatherStore((s) => s.showToast);

  // Selection & draft editor state
  const [selectedRuleId, setSelectedRuleId] = useState<number | null>(null);
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [draft, setDraft] = useState<AutomationRuleInput>(() =>
    createBlankDraft()
  );
  const [flowOrientation, setFlowOrientation] = useState<
    "vertical" | "horizontal"
  >("vertical");

  // Interactive operation states
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [togglingRuleId, setTogglingRuleId] = useState<number | null>(null);
  const [deletingRuleId, setDeletingRuleId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [creatingPresetKey, setCreatingPresetKey] = useState<string | null>(
    null
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const [lastTestResult, setLastTestResult] =
    useState<AutomationExecution | null>(null);
  const [logFilter, setLogFilter] = useState<LogFilterKind>("all");

  const ambientRequestedRef = useRef(false);

  // Load automation rules + executions on mount
  useEffect(() => {
    void loadAutomationData();
  }, [loadAutomationData]);

  // Hydrate ambient themes once for the switch_ambient_theme dropdown
  useEffect(() => {
    if (!ambientState && !ambientRequestedRef.current) {
      ambientRequestedRef.current = true;
      void loadAmbientState(activeCityId);
    }
  }, [ambientState, activeCityId, loadAmbientState]);

  const selectedRule = useMemo(
    () =>
      selectedRuleId !== null
        ? (automationRules.find((r) => r.id === selectedRuleId) ?? null)
        : null,
    [automationRules, selectedRuleId]
  );

  // Auto-select the first rule when data arrives and user isn't explicitly creating a new draft
  useEffect(() => {
    if (isCreatingNew) return;
    if (selectedRuleId === null && automationRules.length > 0) {
      const first = automationRules[0];
      setSelectedRuleId(first.id);
      setDraft(ruleToDraft(first));
      return;
    }
    if (selectedRuleId !== null && !selectedRule) {
      if (automationRules.length > 0) {
        const next = automationRules[0];
        setSelectedRuleId(next.id);
        setDraft(ruleToDraft(next));
      } else {
        setSelectedRuleId(null);
      }
    }
  }, [automationRules, isCreatingNew, selectedRule, selectedRuleId]);

  // Available ambient themes (live store themes merged with built-in defaults)
  const themeOptions = useMemo(() => {
    const map = new Map<
      string,
      { slug: string; name: string; accentColor: string }
    >();
    for (const item of BUILTIN_THEME_OPTIONS) {
      map.set(item.slug, item);
    }
    if (ambientState?.themes) {
      for (const t of ambientState.themes) {
        map.set(t.slug, {
          slug: t.slug,
          name: t.name,
          accentColor: t.accentColor || "#38bdf8",
        });
      }
    }
    return Array.from(map.values());
  }, [ambientState?.themes]);

  const ruleMapById = useMemo(() => {
    const m = new Map<number, AutomationRule>();
    for (const r of automationRules) {
      m.set(r.id, r);
    }
    return m;
  }, [automationRules]);

  const enabledRuleCount = useMemo(
    () => automationRules.filter((r) => r.enabled).length,
    [automationRules]
  );

  const hasUnsavedChanges = useMemo(() => {
    if (isCreatingNew || !selectedRule) return true;
    return !isDraftEqualToRule(draft, selectedRule);
  }, [draft, isCreatingNew, selectedRule]);

  const testTargetCity = useMemo(() => {
    if (activeCityId !== null) {
      const found = cities.find((c) => c.id === activeCityId);
      if (found) return found;
    }
    return cities[0] ?? null;
  }, [activeCityId, cities]);

  // Overall condition combinator (AND vs OR) for Node 2 header toggle
  const conditionCombinator: "and" | "or" = useMemo(() => {
    if (draft.conditions.length < 2) {
      const firstLogic = draft.conditions[0]?.logic?.toLowerCase();
      return firstLogic === "or" ? "or" : "and";
    }
    const allOr = draft.conditions
      .slice(1)
      .every((c) => c.logic.toLowerCase() === "or");
    return allOr ? "or" : "and";
  }, [draft.conditions]);

  const filteredExecutions = useMemo(() => {
    return automationExecutions.filter((exec) => {
      switch (logFilter) {
        case "all":
          return true;
        case "test":
          return exec.isTest;
        case "event":
          return !exec.isTest;
        default:
          return exec.status === logFilter;
      }
    });
  }, [automationExecutions, logFilter]);

  // --------------------------------------------------------------------------
  // Handlers
  // --------------------------------------------------------------------------

  const handleSelectRule = useCallback((rule: AutomationRule) => {
    setIsCreatingNew(false);
    setSelectedRuleId(rule.id);
    setDraft(ruleToDraft(rule));
    setValidationError(null);
    setConfirmDeleteId(null);
  }, []);

  const handleStartNewRule = useCallback(() => {
    setIsCreatingNew(true);
    setSelectedRuleId(null);
    setDraft(createBlankDraft());
    setValidationError(null);
    setLastTestResult(null);
    setConfirmDeleteId(null);
  }, []);

  const handleCreatePreset = useCallback(
    async (preset: QuickPresetSpec) => {
      setCreatingPresetKey(preset.key);
      setValidationError(null);
      const input = preset.buildInput();
      try {
        const saved = await saveAutomationRule(input);
        if (saved) {
          setIsCreatingNew(false);
          setSelectedRuleId(saved.id);
          setDraft(ruleToDraft(saved));
          setLastTestResult(null);
          showToast(`已创建预设规则「${saved.name}」(v${saved.ruleVersion})`, "success");
        } else {
          // Non-Tauri preview or save declined: hydrate directly into editor so user can inspect/edit
          setIsCreatingNew(true);
          setSelectedRuleId(null);
          setDraft(input);
          if (!isTauri) {
            showToast(
              `已将预设「${preset.label}」载入可视化流编辑器（桌面端可保存持久化）`,
              "info"
            );
          }
        }
      } finally {
        setCreatingPresetKey(null);
      }
    },
    [isTauri, saveAutomationRule, showToast]
  );

  const handleToggleRule = useCallback(
    async (ruleId: number, enabled: boolean) => {
      setTogglingRuleId(ruleId);
      try {
        await toggleAutomationRule(ruleId, enabled);
        if (selectedRuleId === ruleId) {
          setDraft((prev) => ({ ...prev, enabled }));
        }
      } finally {
        setTogglingRuleId(null);
      }
    },
    [selectedRuleId, toggleAutomationRule]
  );

  const handleDeleteRule = useCallback(
    async (rule: AutomationRule) => {
      setDeletingRuleId(rule.id);
      try {
        await deleteAutomationRule(rule.id);
        setConfirmDeleteId(null);
        if (selectedRuleId === rule.id) {
          setSelectedRuleId(null);
          setLastTestResult(null);
        }
        showToast(`已删除规则「${rule.name}」`, "info");
      } finally {
        setDeletingRuleId(null);
      }
    },
    [deleteAutomationRule, selectedRuleId, showToast]
  );

  const handleTriggerKindChange = useCallback((nextKind: TriggerKind) => {
    const meta = getTriggerMeta(nextKind);
    setDraft((prev) => ({
      ...prev,
      trigger: {
        kind: meta.kind,
        operator: meta.defaultOp,
        threshold: meta.defaultThreshold,
        valueText: meta.defaultValueText,
      },
    }));
    setValidationError(null);
  }, []);

  const handleTriggerOperatorChange = useCallback((nextOp: OperatorKind) => {
    setDraft((prev) => {
      const meta = getTriggerMeta(prev.trigger.kind);
      let nextThreshold = prev.trigger.threshold ?? null;
      let nextValueText = prev.trigger.valueText ?? null;

      if (nextOp === "any") {
        nextThreshold = null;
      } else if (meta.valueMode === "number" && nextThreshold === null) {
        nextThreshold = meta.defaultThreshold ?? 0;
      } else if (
        meta.valueMode === "schedule" &&
        nextOp !== "contains" &&
        nextThreshold === null
      ) {
        nextThreshold = 8;
      } else if (
        meta.valueMode === "schedule" &&
        nextOp === "contains" &&
        !nextValueText
      ) {
        nextValueText = "08:00, 18:00";
      }

      return {
        ...prev,
        trigger: {
          ...prev.trigger,
          operator: nextOp,
          threshold: nextThreshold,
          valueText: nextValueText,
        },
      };
    });
    setValidationError(null);
  }, []);

  const handleAddCondition = useCallback(
    (kind: ConditionKind) => {
      setDraft((prev) => {
        const logic = conditionCombinator;
        const nextCond = createDefaultCondition(
          kind,
          logic,
          testTargetCity?.id ?? null
        );
        return {
          ...prev,
          conditions: [...prev.conditions, nextCond],
        };
      });
    },
    [conditionCombinator, testTargetCity?.id]
  );

  const handleUpdateCondition = useCallback(
    (index: number, patch: Partial<AutomationCondition>) => {
      setDraft((prev) => ({
        ...prev,
        conditions: prev.conditions.map((cond, i) =>
          i === index ? { ...cond, ...patch } : cond
        ),
      }));
    },
    []
  );

  const handleRemoveCondition = useCallback((index: number) => {
    setDraft((prev) => ({
      ...prev,
      conditions: prev.conditions.filter((_, i) => i !== index),
    }));
  }, []);

  const handleSetAllConditionLogic = useCallback((logic: "and" | "or") => {
    setDraft((prev) => ({
      ...prev,
      conditions: prev.conditions.map((c) => ({ ...c, logic })),
    }));
  }, []);

  const handleAddAction = useCallback((kind: AllowlistedActionKind) => {
    setDraft((prev) => ({
      ...prev,
      actions: [...prev.actions, createDefaultAction(kind)],
    }));
    setValidationError(null);
  }, []);

  const handleUpdateAction = useCallback(
    (index: number, patch: Partial<AutomationAction>) => {
      setDraft((prev) => ({
        ...prev,
        actions: prev.actions.map((act, i) =>
          i === index ? { ...act, ...patch } : act
        ),
      }));
    },
    []
  );

  const handleRemoveAction = useCallback((index: number) => {
    setDraft((prev) => ({
      ...prev,
      actions: prev.actions.filter((_, i) => i !== index),
    }));
  }, []);

  const validateDraft = useCallback((input: AutomationRuleInput): string | null => {
    if (!input.name.trim()) {
      return "请输入自动化规则名称。";
    }
    if (input.actions.length === 0) {
      return "请至少添加一个白名单安全动作。";
    }
    if (!Number.isFinite(input.cooldownMinutes) || input.cooldownMinutes < 0) {
      return "冷却时间必须为大于或等于 0 的分钟数。";
    }
    if (
      !Number.isInteger(input.maxRetries) ||
      input.maxRetries < 0 ||
      input.maxRetries > 5
    ) {
      return "失败自动重试次数必须在 0 到 5 之间。";
    }
    const meta = getTriggerMeta(input.trigger.kind);
    const op = input.trigger.operator.toLowerCase();
    if (
      meta.valueMode === "number" &&
      op !== "any" &&
      (input.trigger.threshold === null ||
        input.trigger.threshold === undefined ||
        !Number.isFinite(input.trigger.threshold))
    ) {
      return `触发器「${meta.label}」在操作符 ${getOperatorSymbol(op)} 下需要有效的数值阈值。`;
    }
    return null;
  }, []);

  const handleSaveRule = useCallback(async () => {
    const err = validateDraft(draft);
    if (err) {
      setValidationError(err);
      return;
    }
    setValidationError(null);
    setSaving(true);
    try {
      const payload: AutomationRuleInput = {
        ...draft,
        name: draft.name.trim(),
        description: draft.description.trim(),
        cooldownMinutes: Math.max(0, Math.round(draft.cooldownMinutes)),
        maxRetries: Math.min(5, Math.max(0, Math.round(draft.maxRetries))),
      };
      const saved = await saveAutomationRule(payload);
      if (saved) {
        setIsCreatingNew(false);
        setSelectedRuleId(saved.id);
        setDraft(ruleToDraft(saved));
        showToast(
          `规则「${saved.name}」已保存，当前版本 v${saved.ruleVersion}`,
          "success"
        );
      } else if (!isTauri) {
        showToast("保存自动化规则需要在 Windows 桌面客户端中运行", "info");
      }
    } finally {
      setSaving(false);
    }
  }, [draft, isTauri, saveAutomationRule, showToast, validateDraft]);

  const handleTestRule = useCallback(async () => {
    const ruleId = draft.id ?? selectedRule?.id ?? null;
    if (ruleId === null) {
      setValidationError("请先点击「保存规则 (升级版本)」创建规则，然后再立即测试。");
      return;
    }
    const cityId = activeCityId ?? cities[0]?.id ?? null;
    if (cityId === null) {
      showToast("请先在城市管理中添加或选择一个城市，再运行规则测试", "warning");
      return;
    }
    setValidationError(null);
    setTesting(true);
    try {
      const exec = await testAutomationRule(ruleId, cityId);
      if (exec) {
        setLastTestResult(exec);
        const st = getExecutionStatusStyle(exec.status);
        showToast(
          `规则测试完成：${st.label}`,
          exec.status === "failed" ? "error" : "success"
        );
      } else if (!isTauri) {
        showToast("立即测试规则需要在 Windows 桌面客户端中运行", "info");
      }
    } finally {
      setTesting(false);
    }
  }, [
    activeCityId,
    cities,
    draft.id,
    isTauri,
    selectedRule?.id,
    showToast,
    testAutomationRule,
  ]);

  const activeTriggerMeta = getTriggerMeta(draft.trigger.kind);
  const ActiveTriggerIcon = activeTriggerMeta.icon;
  const normalizedTriggerOp = draft.trigger.operator.toLowerCase();

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 pb-6">
      {/* ================================================================== */}
      {/* Top Header: Title + Green Security Allowlist Badge + Quick Presets */}
      {/* ================================================================== */}
      <GlassCard elevated className="space-y-4 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-sky-300/35 bg-gradient-to-br from-sky-400/35 via-indigo-500/30 to-emerald-400/25 shadow-inner">
              <Workflow className="h-5 w-5 text-sky-200" />
            </div>
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-lg font-semibold tracking-tight text-white">
                  Weather Automation · 自动化规则引擎
                </h1>
                {/* Prominent Green Security Badge */}
                <span
                  data-testid="automation-security-badge"
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/50 bg-emerald-500/22 px-3 py-1 text-xs font-semibold text-emerald-100 shadow-[0_0_18px_rgba(16,185,129,0.22)] backdrop-blur-md"
                >
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                  <span>白名单安全动作模式 · 禁止任意 Shell/PowerShell 执行</span>
                </span>
              </div>
              <p className="text-xs leading-relaxed text-white/65">
                基于实时天气事件流的可视化节点编排（Trigger → Condition → Action），内置冷却防抖、失败重试与完整执行审计日志。
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <GlassButton
              size="sm"
              variant="default"
              loading={automationLoading}
              onClick={() => void loadAutomationData()}
              title="刷新自动化规则与执行日志"
            >
              {!automationLoading && <RefreshCw className="h-3.5 w-3.5" />}
              <span>刷新</span>
            </GlassButton>
            <GlassButton
              size="sm"
              variant="primary"
              onClick={handleStartNewRule}
            >
              <span>+ 新建规则</span>
            </GlassButton>
          </div>
        </div>

        {/* Quick-Create Presets Strip */}
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/10 bg-black/20 px-3 py-2.5">
          <div className="flex items-center gap-1.5 pr-1 text-[11px] font-semibold uppercase tracking-wider text-white/60">
            <Zap className="h-3.5 w-3.5 text-amber-300" />
            <span>快速创建预设</span>
          </div>
          {QUICK_PRESETS.map((preset) => {
            const Icon = preset.icon;
            const busy = creatingPresetKey === preset.key;
            return (
              <button
                key={preset.key}
                type="button"
                disabled={creatingPresetKey !== null}
                onClick={() => void handleCreatePreset(preset)}
                className={[
                  "inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium backdrop-blur-md transition-all",
                  "disabled:cursor-not-allowed disabled:opacity-55 active:scale-[0.98]",
                  preset.accentClass,
                ].join(" ")}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{busy ? "创建中..." : preset.label}</span>
              </button>
            );
          })}
        </div>
      </GlassCard>

      {/* Top-Level Non-Destructive Error Banner */}
      {automationError && (
        <ErrorState
          compact
          title="自动化引擎状态异常"
          message={automationError}
          onRetry={() => void loadAutomationData()}
        />
      )}

      {/* ================================================================== */}
      {/* Two-Pane Main Workspace: Left Rule List + Right Visual Node Editor */}
      {/* ================================================================== */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[276px_minmax(0,1fr)] xl:grid-cols-[312px_minmax(0,1fr)]">
        {/* ==================== Left Pane: Rule List ==================== */}
        <GlassCard
          className="flex flex-col p-3.5"
          title="规则列表"
          subtitle={`已启用 ${enabledRuleCount} / 共 ${automationRules.length} 条`}
          icon={<GitBranch className="h-3.5 w-3.5 text-sky-300" />}
          action={
            <GlassBadge tone={enabledRuleCount > 0 ? "success" : "default"}>
              {enabledRuleCount} 运行中
            </GlassBadge>
          }
        >
          {/* Unsaved New Draft Indicator */}
          {isCreatingNew && (
            <div className="mb-2.5 rounded-2xl border border-sky-300/45 bg-sky-500/18 p-3 shadow-[0_6px_18px_rgba(56,189,248,0.16)]">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold text-white">
                  {draft.name.trim() || "未命名新规则"}
                </span>
                <GlassBadge tone="info">新建草稿</GlassBadge>
              </div>
              <p className="mt-1 text-[11px] text-sky-100/75">
                正在右侧节点画布中编辑，点击保存生成 v1。
              </p>
            </div>
          )}

          {automationLoading && automationRules.length === 0 ? (
            <LoadingState compact message="正在加载自动化规则..." />
          ) : automationRules.length === 0 ? (
            <EmptyState
              title="暂无自动化规则"
              description="点击上方「+ 新建规则」或任一预设模板，即可编排你的第一条气象自动化流。"
              action={
                <GlassButton
                  size="sm"
                  variant="primary"
                  onClick={handleStartNewRule}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>创建规则</span>
                </GlassButton>
              }
            />
          ) : (
            <div className="max-h-[760px] space-y-2.5 overflow-y-auto pr-0.5 weather-scroll">
              {automationRules.map((rule) => {
                const isSelected = !isCreatingNew && selectedRuleId === rule.id;
                const isConfirming = confirmDeleteId === rule.id;
                const isDeleting = deletingRuleId === rule.id;
                const isToggling = togglingRuleId === rule.id;
                const trigMeta = getTriggerMeta(rule.trigger.kind);
                const TrigIcon = trigMeta.icon;

                return (
                  <div
                    key={rule.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleSelectRule(rule)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        handleSelectRule(rule);
                      }
                    }}
                    className={[
                      "group relative rounded-2xl border p-3 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/75",
                      isSelected
                        ? "border-sky-300/55 bg-sky-400/16 shadow-[0_10px_26px_rgba(14,165,233,0.2)]"
                        : "border-white/12 bg-white/[0.05] hover:border-white/24 hover:bg-white/[0.1]",
                    ].join(" ")}
                  >
                    {/* Top Row: Name + Toggle */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              rule.enabled
                                ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]"
                                : "bg-white/30"
                            }`}
                          />
                          <h4 className="truncate text-[13px] font-semibold text-white">
                            {rule.name}
                          </h4>
                        </div>
                        {rule.description && (
                          <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-white/58">
                            {rule.description}
                          </p>
                        )}
                      </div>

                      {/* Stop propagation so toggling doesn't interfere with selection */}
                      <div
                        className="shrink-0 pt-0.5"
                        title={rule.enabled ? `停用规则 ${rule.name}` : `启用规则 ${rule.name}`}
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        <GlassToggle
                          checked={rule.enabled}
                          disabled={isToggling}
                          onChange={(checked) =>
                            void handleToggleRule(rule.id, checked)
                          }
                        />
                      </div>
                    </div>

                    {/* Version & Schema Pills */}
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <GlassBadge tone="info" className="tabular-nums">
                        v{rule.ruleVersion}
                      </GlassBadge>
                      <span className="rounded-full border border-white/12 bg-black/25 px-2 py-0.5 font-mono text-[10px] text-white/65">
                        schema {rule.schemaVersion}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.07] px-2 py-0.5 text-[10.5px] text-white/75">
                        <TrigIcon className="h-3 w-3 text-sky-300" />
                        <span>{trigMeta.label}</span>
                      </span>
                      <span className="rounded-full border border-emerald-300/25 bg-emerald-400/12 px-2 py-0.5 text-[10.5px] text-emerald-100 tabular-nums">
                        {rule.actions.length} 动作
                      </span>
                    </div>

                    {/* Cooldown + Last Triggered + Delete Row */}
                    <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-white/10 pt-2 text-[11px] text-white/58">
                      <div className="min-w-0 space-y-0.5 tabular-nums">
                        <div className="flex items-center gap-1.5 truncate">
                          <Timer className="h-3 w-3 shrink-0 text-amber-300/80" />
                          <span>冷却 {rule.cooldownMinutes} 分钟</span>
                          <span className="text-white/30">·</span>
                          <span>重试 {rule.maxRetries}</span>
                        </div>
                        <div className="flex items-center gap-1.5 truncate">
                          <Clock className="h-3 w-3 shrink-0 text-white/45" />
                          <span>
                            上次触发：{formatShortTime(rule.lastTriggeredAt)}
                          </span>
                        </div>
                      </div>

                      <div
                        className="flex shrink-0 items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        {isConfirming ? (
                          <>
                            <GlassButton
                              size="sm"
                              variant="danger"
                              loading={isDeleting}
                              className="h-7 px-2 text-[11px]"
                              onClick={() => void handleDeleteRule(rule)}
                            >
                              确认删除
                            </GlassButton>
                            <GlassButton
                              size="sm"
                              variant="ghost"
                              disabled={isDeleting}
                              className="h-7 px-2 text-[11px]"
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              取消
                            </GlassButton>
                          </>
                        ) : (
                          <button
                            type="button"
                            title={`删除规则 ${rule.name}`}
                            aria-label={`删除规则 ${rule.name}`}
                            onClick={() => setConfirmDeleteId(rule.id)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-transparent text-white/50 transition-colors hover:border-rose-400/35 hover:bg-rose-500/20 hover:text-rose-200"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </GlassCard>

        {/* ============ Right Pane: Visual Node-Based Flow Editor ============ */}
        <GlassCard elevated className="space-y-4 p-4">
          {/* Editor Header & Metadata Inputs */}
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/12 pb-3.5">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold tracking-tight text-white">
                  可视化节点流编辑器
                </h2>
                <span className="rounded-full border border-white/15 bg-white/[0.08] px-2.5 py-0.5 text-[11px] font-medium text-white/80">
                  Trigger → Condition → Action
                </span>
                {selectedRule && !isCreatingNew ? (
                  <>
                    <GlassBadge tone="info" className="tabular-nums">
                      #{selectedRule.id} · v{selectedRule.ruleVersion}
                    </GlassBadge>
                    <span className="rounded-full border border-white/12 bg-black/25 px-2 py-0.5 font-mono text-[10px] text-white/60">
                      schema {selectedRule.schemaVersion}
                    </span>
                  </>
                ) : (
                  <GlassBadge tone="warning">新建规则 · 未保存</GlassBadge>
                )}
                {hasUnsavedChanges && selectedRule && !isCreatingNew && (
                  <GlassBadge tone="warning">有未保存修改</GlassBadge>
                )}
              </div>
              <p className="text-[11px] text-white/58">
                修改任意节点并保存将自动递增规则版本号，保障历史审计记录可追溯。
              </p>
            </div>

            {/* Canvas Orientation Switcher */}
            <div className="flex items-center gap-2">
              <div
                role="group"
                aria-label="节点流排列方向"
                className="inline-flex items-center rounded-xl border border-white/12 bg-black/25 p-0.5"
              >
                <button
                  type="button"
                  onClick={() => setFlowOrientation("vertical")}
                  className={[
                    "inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors",
                    flowOrientation === "vertical"
                      ? "bg-white/20 text-white shadow-sm"
                      : "text-white/60 hover:text-white",
                  ].join(" ")}
                  title="纵向节点流布局"
                >
                  <Rows3 className="h-3.5 w-3.5" />
                  <span>纵向流</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFlowOrientation("horizontal")}
                  className={[
                    "inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors",
                    flowOrientation === "horizontal"
                      ? "bg-white/20 text-white shadow-sm"
                      : "text-white/60 hover:text-white",
                  ].join(" ")}
                  title="横向节点流布局"
                >
                  <Columns3 className="h-3.5 w-3.5" />
                  <span>横向流</span>
                </button>
              </div>
            </div>
          </div>

          {/* Rule Name, Description, & Active State */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <div className="md:col-span-5">
              <label
                htmlFor="automation-rule-name"
                className="mb-1 block text-[11px] font-medium text-white/68"
              >
                规则名称
              </label>
              <input
                id="automation-rule-name"
                type="text"
                value={draft.name}
                onChange={(e) => {
                  setDraft((prev) => ({ ...prev, name: e.target.value }));
                  setValidationError(null);
                }}
                placeholder="例如：降雨出行预警通知"
                className="glass-input h-9 w-full px-3 text-xs"
              />
            </div>

            <div className="md:col-span-5">
              <label
                htmlFor="automation-rule-desc"
                className="mb-1 block text-[11px] font-medium text-white/68"
              >
                规则说明（可选）
              </label>
              <input
                id="automation-rule-desc"
                type="text"
                value={draft.description}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, description: e.target.value }))
                }
                placeholder="简要描述规则用途与触发场景"
                className="glass-input h-9 w-full px-3 text-xs"
              />
            </div>

            <div className="flex items-end md:col-span-2">
              <div className="flex h-9 w-full items-center justify-between rounded-xl border border-white/14 bg-black/22 px-3">
                <span className="text-[11px] font-medium text-white/75">
                  {draft.enabled ? "已启用" : "已禁用"}
                </span>
                <GlassToggle
                  checked={draft.enabled}
                  onChange={(checked) =>
                    setDraft((prev) => ({ ...prev, enabled: checked }))
                  }
                />
              </div>
            </div>
          </div>

          {/* ============================================================== */}
          {/* Dot-Grid Visual Workflow Canvas (3 Connected Glass Nodes)       */}
          {/* ============================================================== */}
          <div
            className="relative overflow-x-auto rounded-2xl border border-white/12 bg-slate-950/38 p-4 weather-scroll"
            style={{
              backgroundImage:
                "radial-gradient(rgba(255,255,255,0.09) 1px, transparent 1px)",
              backgroundSize: "18px 18px",
            }}
          >
            <div
              className={
                flowOrientation === "horizontal"
                  ? "flex min-w-[820px] items-stretch"
                  : "flex flex-col"
              }
            >
              {/* ---------------- NODE 1: TRIGGER 触发器 ---------------- */}
              <div
                data-testid="node-trigger"
                className={[
                  "relative rounded-2xl border border-sky-300/38 bg-gradient-to-br from-sky-950/60 via-slate-900/55 to-slate-950/65 p-4 shadow-[0_12px_30px_rgba(14,165,233,0.16)] backdrop-blur-xl",
                  flowOrientation === "horizontal" ? "min-w-0 flex-1" : "w-full",
                ].join(" ")}
              >
                {/* Node Header */}
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-xl border border-sky-300/40 bg-sky-400/20 text-sky-200">
                      <ActiveTriggerIcon className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-sky-400/25 px-1.5 py-0.5 font-mono text-[10px] font-bold text-sky-200">
                          NODE 01
                        </span>
                        <h3 className="text-[13px] font-semibold text-white">
                          Trigger 触发器
                        </h3>
                      </div>
                      <p className="text-[11px] text-white/58">
                        {activeTriggerMeta.description}
                      </p>
                    </div>
                  </div>
                  <GlassBadge tone="info">7 种气象事件源</GlassBadge>
                </div>

                {/* Trigger Controls Grid */}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {/* Trigger Kind Selector */}
                  <div>
                    <label
                      htmlFor="trigger-kind-select"
                      className="mb-1 block text-[11px] font-medium text-white/65"
                    >
                      触发指标
                    </label>
                    <select
                      id="trigger-kind-select"
                      value={draft.trigger.kind}
                      onChange={(e) =>
                        handleTriggerKindChange(e.target.value as TriggerKind)
                      }
                      className="glass-input h-9 w-full px-2.5 text-xs"
                    >
                      {TRIGGER_OPTIONS.map((opt) => (
                        <option
                          key={opt.kind}
                          value={opt.kind}
                          className="bg-slate-900 text-white"
                        >
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Operator Selector */}
                  <div>
                    <label
                      htmlFor="trigger-operator-select"
                      className="mb-1 block text-[11px] font-medium text-white/65"
                    >
                      比较操作符
                    </label>
                    <select
                      id="trigger-operator-select"
                      value={normalizedTriggerOp}
                      onChange={(e) =>
                        handleTriggerOperatorChange(
                          e.target.value as OperatorKind
                        )
                      }
                      className="glass-input h-9 w-full px-2.5 text-xs"
                    >
                      {OPERATOR_OPTIONS.map((op) => (
                        <option
                          key={op.value}
                          value={op.value}
                          className="bg-slate-900 text-white"
                        >
                          {op.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Dynamic Threshold / Value Input */}
                  <div>
                    <label
                      htmlFor="trigger-value-input"
                      className="mb-1 block text-[11px] font-medium text-white/65"
                    >
                      {activeTriggerMeta.valueMode === "solar"
                        ? "目标太阳阶段"
                        : activeTriggerMeta.valueMode === "alert"
                          ? "预警关键词 / 严重等级"
                          : activeTriggerMeta.valueMode === "schedule"
                            ? normalizedTriggerOp === "contains"
                              ? "计划整点列表"
                              : "目标本地小时 (0–23)"
                            : `阈值 (${activeTriggerMeta.unit})`}
                    </label>

                    {activeTriggerMeta.valueMode === "solar" ? (
                      <select
                        id="trigger-value-input"
                        value={draft.trigger.valueText ?? "sunset"}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            trigger: {
                              ...prev.trigger,
                              valueText: e.target.value,
                              threshold: null,
                            },
                          }))
                        }
                        className="glass-input h-9 w-full px-2.5 text-xs"
                      >
                        {SOLAR_PHASE_OPTIONS.map((opt) => (
                          <option
                            key={opt.value}
                            value={opt.value}
                            className="bg-slate-900 text-white"
                          >
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    ) : activeTriggerMeta.valueMode === "alert" ? (
                      <input
                        id="trigger-value-input"
                        type="text"
                        value={draft.trigger.valueText ?? ""}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            trigger: {
                              ...prev.trigger,
                              valueText: e.target.value || null,
                            },
                          }))
                        }
                        placeholder="留空匹配任意，如 Severe / Storm"
                        className="glass-input h-9 w-full px-2.5 text-xs"
                      />
                    ) : activeTriggerMeta.valueMode === "schedule" &&
                      normalizedTriggerOp === "contains" ? (
                      <input
                        id="trigger-value-input"
                        type="text"
                        value={draft.trigger.valueText ?? ""}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            trigger: {
                              ...prev.trigger,
                              valueText: e.target.value || null,
                              threshold: null,
                            },
                          }))
                        }
                        placeholder="例如 08:00, 18:00"
                        className="glass-input h-9 w-full px-2.5 text-xs"
                      />
                    ) : normalizedTriggerOp === "any" ? (
                      <div
                        id="trigger-value-input"
                        className="flex h-9 items-center rounded-xl border border-white/12 bg-white/[0.06] px-2.5 text-xs text-white/55"
                      >
                        任意值均可触发（无需阈值）
                      </div>
                    ) : (
                      <div className="relative">
                        <input
                          id="trigger-value-input"
                          type="number"
                          step={
                            activeTriggerMeta.kind === "schedule" ? "1" : "any"
                          }
                          min={
                            activeTriggerMeta.kind === "schedule"
                              ? 0
                              : activeTriggerMeta.kind ===
                                    "precipitation_probability" ||
                                  activeTriggerMeta.kind === "wind_speed" ||
                                  activeTriggerMeta.kind === "air_quality"
                                ? 0
                                : undefined
                          }
                          max={
                            activeTriggerMeta.kind === "schedule"
                              ? 23
                              : activeTriggerMeta.kind ===
                                  "precipitation_probability"
                                ? 100
                                : undefined
                          }
                          value={
                            draft.trigger.threshold === null ||
                            draft.trigger.threshold === undefined
                              ? ""
                              : String(draft.trigger.threshold)
                          }
                          onChange={(e) => {
                            const raw = e.target.value;
                            const parsed = raw === "" ? null : Number(raw);
                            setDraft((prev) => ({
                              ...prev,
                              trigger: {
                                ...prev.trigger,
                                threshold:
                                  parsed !== null && Number.isFinite(parsed)
                                    ? parsed
                                    : null,
                              },
                            }));
                            setValidationError(null);
                          }}
                          placeholder="输入阈值"
                          className="glass-input h-9 w-full pl-2.5 pr-12 text-xs tabular-nums"
                        />
                        {activeTriggerMeta.unit && (
                          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-medium text-white/50">
                            {activeTriggerMeta.unit}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Live Trigger Preview */}
                <div className="mt-3 flex items-center gap-2 rounded-xl border border-sky-300/20 bg-sky-400/10 px-3 py-1.5 text-[11.5px] text-sky-100">
                  <Zap className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                  <span className="truncate">
                    {formatTriggerSentence(draft.trigger)}
                  </span>
                </div>
              </div>

              {/* ---------------- CONNECTOR 1 → 2 ---------------- */}
              <FlowBezierConnector
                orientation={flowOrientation}
                label="触发匹配"
                tone="sky"
                reduceMotion={settings.reduceMotion}
              />

              {/* ---------------- NODE 2: CONDITION 条件过滤 ---------------- */}
              <div
                data-testid="node-condition"
                className={[
                  "relative rounded-2xl border border-amber-300/35 bg-gradient-to-br from-amber-950/45 via-slate-900/55 to-slate-950/65 p-4 shadow-[0_12px_30px_rgba(245,158,11,0.14)] backdrop-blur-xl",
                  flowOrientation === "horizontal" ? "min-w-0 flex-1" : "w-full",
                ].join(" ")}
              >
                {/* Node Header + Global AND / OR Combinator Toggle */}
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-xl border border-amber-300/40 bg-amber-400/20 text-amber-200">
                      <Filter className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-amber-400/25 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-200">
                          NODE 02
                        </span>
                        <h3 className="text-[13px] font-semibold text-white">
                          Condition 条件过滤
                        </h3>
                      </div>
                      <p className="text-[11px] text-white/58">
                        多条件精准过滤（留空则直接放行）
                      </p>
                    </div>
                  </div>

                  {/* AND / OR Combinator Toggle */}
                  <div
                    role="group"
                    aria-label="条件组合逻辑 AND / OR"
                    className="inline-flex items-center rounded-xl border border-amber-300/30 bg-black/30 p-0.5"
                  >
                    <button
                      type="button"
                      onClick={() => handleSetAllConditionLogic("and")}
                      className={[
                        "rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-all",
                        conditionCombinator === "and"
                          ? "bg-amber-400/30 text-amber-100 shadow-sm"
                          : "text-white/58 hover:text-white",
                      ].join(" ")}
                    >
                      AND 且
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSetAllConditionLogic("or")}
                      className={[
                        "rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-all",
                        conditionCombinator === "or"
                          ? "bg-amber-400/30 text-amber-100 shadow-sm"
                          : "text-white/58 hover:text-white",
                      ].join(" ")}
                    >
                      OR 或
                    </button>
                  </div>
                </div>

                {/* Condition List */}
                {draft.conditions.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-white/16 bg-black/20 px-3 py-3 text-center text-xs text-white/60">
                    当前无附加过滤条件 — 触发器满足后将直接进入白名单动作节点
                  </div>
                ) : (
                  <div className="space-y-2">
                    {draft.conditions.map((cond, idx) => (
                      <div key={`cond-${idx}`} className="space-y-2">
                        {/* Per-Edge AND / OR Pill Between Multiple Conditions */}
                        {idx > 0 && (
                          <div className="flex items-center justify-center gap-2">
                            <span className="h-px flex-1 bg-amber-300/20" />
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateCondition(idx, {
                                  logic:
                                    cond.logic.toLowerCase() === "or"
                                      ? "and"
                                      : "or",
                                })
                              }
                              title="点击切换当前条件与上一条件的逻辑关系"
                              className="rounded-full border border-amber-300/35 bg-amber-400/18 px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase text-amber-100 transition-colors hover:bg-amber-400/30"
                            >
                              {cond.logic.toLowerCase() === "or" ? "OR" : "AND"}
                            </button>
                            <span className="h-px flex-1 bg-amber-300/20" />
                          </div>
                        )}

                        <div className="rounded-xl border border-white/14 bg-black/26 p-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            {/* Condition Kind Selector */}
                            <select
                              aria-label={`条件 ${idx + 1} 类型`}
                              value={cond.kind}
                              onChange={(e) => {
                                const nextKind = e.target.value as ConditionKind;
                                const nextCond = createDefaultCondition(
                                  nextKind,
                                  cond.logic.toLowerCase() === "or"
                                    ? "or"
                                    : "and",
                                  testTargetCity?.id ?? null
                                );
                                handleUpdateCondition(idx, nextCond);
                              }}
                              className="glass-input h-8 w-32 shrink-0 px-2 text-xs"
                            >
                              {CONDITION_KIND_OPTIONS.map((opt) => (
                                <option
                                  key={opt.kind}
                                  value={opt.kind}
                                  className="bg-slate-900 text-white"
                                >
                                  {opt.label}
                                </option>
                              ))}
                              {cond.kind === "compound" && (
                                <option
                                  value="compound"
                                  className="bg-slate-900 text-white"
                                >
                                  复合条件
                                </option>
                              )}
                            </select>

                            {/* Condition-Specific Parameter Controls */}
                            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                              {cond.kind === "time_window" && (
                                <>
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[11px] text-white/60">
                                      从
                                    </span>
                                    <input
                                      type="number"
                                      min={0}
                                      max={23}
                                      aria-label={`条件 ${idx + 1} 开始小时`}
                                      value={cond.startHour ?? 0}
                                      onChange={(e) => {
                                        const v = Math.max(
                                          0,
                                          Math.min(23, Number(e.target.value) || 0)
                                        );
                                        handleUpdateCondition(idx, {
                                          startHour: v,
                                        });
                                      }}
                                      className="glass-input h-8 w-16 px-2 text-xs tabular-nums"
                                    />
                                    <span className="text-[11px] text-white/60">
                                      :00 至
                                    </span>
                                    <input
                                      type="number"
                                      min={0}
                                      max={23}
                                      aria-label={`条件 ${idx + 1} 结束小时`}
                                      value={cond.endHour ?? 23}
                                      onChange={(e) => {
                                        const v = Math.max(
                                          0,
                                          Math.min(23, Number(e.target.value) || 0)
                                        );
                                        handleUpdateCondition(idx, {
                                          endHour: v,
                                        });
                                      }}
                                      className="glass-input h-8 w-16 px-2 text-xs tabular-nums"
                                    />
                                    <span className="text-[11px] text-white/60">
                                      :00
                                    </span>
                                  </div>
                                </>
                              )}

                              {cond.kind === "city" && (
                                <select
                                  aria-label={`条件 ${idx + 1} 目标城市`}
                                  value={
                                    cond.cityId !== null &&
                                    cond.cityId !== undefined
                                      ? String(cond.cityId)
                                      : ""
                                  }
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    handleUpdateCondition(idx, {
                                      cityId: raw ? Number(raw) : null,
                                    });
                                  }}
                                  className="glass-input h-8 min-w-[140px] flex-1 px-2 text-xs"
                                >
                                  <option
                                    value=""
                                    className="bg-slate-900 text-white"
                                  >
                                    任意关注城市
                                  </option>
                                  {cities.map((c) => (
                                    <option
                                      key={c.id}
                                      value={String(c.id)}
                                      className="bg-slate-900 text-white"
                                    >
                                      {c.localName || c.name} ({c.country})
                                    </option>
                                  ))}
                                  {cond.cityId !== null &&
                                    cond.cityId !== undefined &&
                                    !cities.some((c) => c.id === cond.cityId) && (
                                      <option
                                        value={String(cond.cityId)}
                                        className="bg-slate-900 text-white"
                                      >
                                        城市 #{cond.cityId}
                                      </option>
                                    )}
                                </select>
                              )}

                              {cond.kind === "weather_state" && (
                                <select
                                  aria-label={`条件 ${idx + 1} 天气状态`}
                                  value={cond.weatherScene ?? "rain"}
                                  onChange={(e) =>
                                    handleUpdateCondition(idx, {
                                      weatherScene: e.target.value,
                                    })
                                  }
                                  className="glass-input h-8 min-w-[140px] flex-1 px-2 text-xs"
                                >
                                  {WEATHER_SCENE_OPTIONS.map((sc) => (
                                    <option
                                      key={sc.value}
                                      value={sc.value}
                                      className="bg-slate-900 text-white"
                                    >
                                      {sc.label}
                                    </option>
                                  ))}
                                </select>
                              )}

                              {cond.kind === "temperature_range" && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <input
                                    type="number"
                                    step="any"
                                    aria-label={`条件 ${idx + 1} 最低气温`}
                                    value={
                                      cond.minValue !== null &&
                                      cond.minValue !== undefined
                                        ? String(cond.minValue)
                                        : ""
                                    }
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      const parsed =
                                        raw === "" ? null : Number(raw);
                                      handleUpdateCondition(idx, {
                                        minValue:
                                          parsed !== null &&
                                          Number.isFinite(parsed)
                                            ? parsed
                                            : null,
                                      });
                                    }}
                                    placeholder="最低 °C"
                                    className="glass-input h-8 w-20 px-2 text-xs tabular-nums"
                                  />
                                  <span className="text-[11px] text-white/55">
                                    °C ~
                                  </span>
                                  <input
                                    type="number"
                                    step="any"
                                    aria-label={`条件 ${idx + 1} 最高气温`}
                                    value={
                                      cond.maxValue !== null &&
                                      cond.maxValue !== undefined
                                        ? String(cond.maxValue)
                                        : ""
                                    }
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      const parsed =
                                        raw === "" ? null : Number(raw);
                                      handleUpdateCondition(idx, {
                                        maxValue:
                                          parsed !== null &&
                                          Number.isFinite(parsed)
                                            ? parsed
                                            : null,
                                      });
                                    }}
                                    placeholder="最高 °C"
                                    className="glass-input h-8 w-20 px-2 text-xs tabular-nums"
                                  />
                                  <span className="text-[11px] text-white/55">
                                    °C
                                  </span>
                                </div>
                              )}

                              {cond.kind === "compound" && (
                                <span className="text-[11px] text-white/65">
                                  内置复合条件（可切换为标准单项条件）
                                </span>
                              )}
                            </div>

                            {/* Remove Condition Button */}
                            <button
                              type="button"
                              title="移除此条件"
                              aria-label={`移除条件 ${idx + 1}`}
                              onClick={() => handleRemoveCondition(idx)}
                              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-transparent text-white/50 transition-colors hover:border-rose-400/35 hover:bg-rose-500/20 hover:text-rose-200"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Quick Add Condition Buttons */}
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-white/52">添加条件：</span>
                  {CONDITION_KIND_OPTIONS.map((opt) => (
                    <button
                      key={opt.kind}
                      type="button"
                      onClick={() => handleAddCondition(opt.kind)}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-300/25 bg-amber-400/12 px-2.5 py-1 text-[11px] font-medium text-amber-100 transition-colors hover:bg-amber-400/24"
                    >
                      <Plus className="h-3 w-3" />
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* ---------------- CONNECTOR 2 → 3 ---------------- */}
              <FlowBezierConnector
                orientation={flowOrientation}
                label={
                  draft.conditions.length > 0 ? "条件通过" : "直通执行"
                }
                tone="emerald"
                reduceMotion={settings.reduceMotion}
              />

              {/* ---------------- NODE 3: ACTION 白名单动作 ---------------- */}
              <div
                data-testid="node-action"
                className={[
                  "relative rounded-2xl border border-emerald-300/40 bg-gradient-to-br from-emerald-950/55 via-slate-900/55 to-slate-950/65 p-4 shadow-[0_12px_30px_rgba(16,185,129,0.16)] backdrop-blur-xl",
                  flowOrientation === "horizontal" ? "min-w-0 flex-1" : "w-full",
                ].join(" ")}
              >
                {/* Node Header */}
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-xl border border-emerald-300/40 bg-emerald-400/20 text-emerald-200">
                      <ShieldCheck className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-emerald-400/25 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-200">
                          NODE 03
                        </span>
                        <h3 className="text-[13px] font-semibold text-white">
                          Action 白名单动作
                        </h3>
                      </div>
                      <p className="text-[11px] text-white/58">
                        严格限定 5 种内置安全动作，杜绝命令行注入
                      </p>
                    </div>
                  </div>
                  <GlassBadge tone="success">
                    <Lock className="h-3 w-3" />
                    <span>白名单锁保护</span>
                  </GlassBadge>
                </div>

                {/* Action Cards */}
                {draft.actions.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-rose-300/40 bg-rose-500/12 px-3 py-3 text-center text-xs text-rose-100">
                    请至少选择 1 个白名单内置安全动作才能保存此规则。
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {draft.actions.map((action, idx) => {
                      const actMeta = getActionMeta(action.kind);
                      const ActIcon = actMeta?.icon ?? ShieldCheck;
                      return (
                        <div
                          key={`act-${idx}`}
                          className="rounded-xl border border-white/14 bg-black/28 p-3 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-emerald-400/18 text-emerald-200">
                                <ActIcon className="h-3.5 w-3.5" />
                              </span>
                              <select
                                aria-label={`动作 ${idx + 1} 类型`}
                                value={action.kind}
                                onChange={(e) => {
                                  const nextKind = e.target
                                    .value as AllowlistedActionKind;
                                  handleUpdateAction(
                                    idx,
                                    createDefaultAction(nextKind)
                                  );
                                }}
                                className="glass-input h-8 flex-1 px-2 text-xs font-medium"
                              >
                                {ALLOWLISTED_ACTION_OPTIONS.map((opt) => (
                                  <option
                                    key={opt.kind}
                                    value={opt.kind}
                                    className="bg-slate-900 text-white"
                                  >
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <button
                              type="button"
                              title="移除此动作"
                              aria-label={`移除动作 ${idx + 1}`}
                              onClick={() => handleRemoveAction(idx)}
                              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-transparent text-white/50 transition-colors hover:border-rose-400/35 hover:bg-rose-500/20 hover:text-rose-200"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          {/* Action-Specific Parameter Editors */}
                          {action.kind === "windows_notification" && (
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              <div>
                                <label className="mb-1 block text-[10.5px] text-white/58">
                                  通知标题 (title)
                                </label>
                                <input
                                  type="text"
                                  value={action.title ?? ""}
                                  onChange={(e) =>
                                    handleUpdateAction(idx, {
                                      title: e.target.value,
                                    })
                                  }
                                  placeholder="例如：降雨出行预警"
                                  className="glass-input h-8 w-full px-2.5 text-xs"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-[10.5px] text-white/58">
                                  通知内容 (message)
                                </label>
                                <input
                                  type="text"
                                  value={action.message ?? ""}
                                  onChange={(e) =>
                                    handleUpdateAction(idx, {
                                      message: e.target.value,
                                    })
                                  }
                                  placeholder="例如：未来 6 小时有雨，请携带雨具"
                                  className="glass-input h-8 w-full px-2.5 text-xs"
                                />
                              </div>
                            </div>
                          )}

                          {action.kind === "switch_ambient_theme" && (
                            <div>
                              <label className="mb-1 block text-[10.5px] text-white/58">
                                目标桌面主题 (themeSlug)
                              </label>
                              <select
                                aria-label={`动作 ${idx + 1} 目标主题`}
                                value={action.themeSlug ?? "weather-rain-slate"}
                                onChange={(e) =>
                                  handleUpdateAction(idx, {
                                    themeSlug: e.target.value,
                                  })
                                }
                                className="glass-input h-8 w-full px-2.5 text-xs"
                              >
                                {themeOptions.map((theme) => (
                                  <option
                                    key={theme.slug}
                                    value={theme.slug}
                                    className="bg-slate-900 text-white"
                                  >
                                    {theme.name} ({theme.slug})
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          {action.kind === "expand_widget" && (
                            <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-white/70">
                              <Maximize2 className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                              <span>
                                触发后将自动展开桌面小组件并展示实时天气详情（无需额外参数）。
                              </span>
                            </div>
                          )}

                          {action.kind === "play_alert_sound" && (
                            <div>
                              <label className="mb-1 block text-[10.5px] text-white/58">
                                系统提示音类型 (soundKind · Win32 MessageBeep)
                              </label>
                              <select
                                aria-label={`动作 ${idx + 1} 提示音类型`}
                                value={action.soundKind ?? "warning"}
                                onChange={(e) =>
                                  handleUpdateAction(idx, {
                                    soundKind: e.target.value,
                                  })
                                }
                                className="glass-input h-8 w-full px-2.5 text-xs"
                              >
                                {SOUND_KIND_OPTIONS.map((snd) => (
                                  <option
                                    key={snd.value}
                                    value={snd.value}
                                    className="bg-slate-900 text-white"
                                  >
                                    {snd.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          {action.kind === "generate_ai_summary" && (
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              <div>
                                <label className="mb-1 block text-[10.5px] text-white/58">
                                  摘要主题 (title)
                                </label>
                                <input
                                  type="text"
                                  value={action.title ?? ""}
                                  onChange={(e) =>
                                    handleUpdateAction(idx, {
                                      title: e.target.value,
                                    })
                                  }
                                  placeholder="例如：空气质量防护摘要"
                                  className="glass-input h-8 w-full px-2.5 text-xs"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-[10.5px] text-white/58">
                                  分析关注点 (message)
                                </label>
                                <input
                                  type="text"
                                  value={action.message ?? ""}
                                  onChange={(e) =>
                                    handleUpdateAction(idx, {
                                      message: e.target.value,
                                    })
                                  }
                                  placeholder="例如：生成通勤与户外防护建议"
                                  className="glass-input h-8 w-full px-2.5 text-xs"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Add Allowlisted Safe Action Buttons (Strictly ONLY the 5 allowlisted actions) */}
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-white/52">添加白名单动作：</span>
                  {ALLOWLISTED_ACTION_OPTIONS.map((opt) => {
                    const Icon = opt.icon;
                    return (
                      <button
                        key={opt.kind}
                        type="button"
                        onClick={() => handleAddAction(opt.kind)}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-300/28 bg-emerald-400/12 px-2.5 py-1 text-[11px] font-medium text-emerald-100 transition-colors hover:bg-emerald-400/24"
                      >
                        <Icon className="h-3 w-3" />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* ============================================================== */}
          {/* Reliability Settings Bar: Cooldown Minutes & Max Retries (0–5) */}
          {/* ============================================================== */}
          <div className="grid grid-cols-1 gap-3 rounded-2xl border border-white/12 bg-black/22 p-3.5 md:grid-cols-2">
            {/* Cooldown Minutes */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="reliability-cooldown-input"
                  className="flex items-center gap-1.5 text-xs font-semibold text-white/90"
                >
                  <Timer className="h-3.5 w-3.5 text-amber-300" />
                  <span>防重复执行冷却时间</span>
                </label>
                <span className="text-[11px] text-white/55 tabular-nums">
                  {draft.cooldownMinutes === 0
                    ? "不限冷却"
                    : `${draft.cooldownMinutes} 分钟`}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-28">
                  <input
                    id="reliability-cooldown-input"
                    type="number"
                    min={0}
                    max={10080}
                    value={draft.cooldownMinutes}
                    onChange={(e) => {
                      const val = Math.max(0, Number(e.target.value) || 0);
                      setDraft((prev) => ({ ...prev, cooldownMinutes: val }));
                    }}
                    className="glass-input h-8 w-full pl-2.5 pr-10 text-xs tabular-nums"
                  />
                  <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-white/50">
                    分钟
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1">
                  {COOLDOWN_PRESETS.map((mins) => {
                    const active = draft.cooldownMinutes === mins;
                    return (
                      <button
                        key={mins}
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            cooldownMinutes: mins,
                          }))
                        }
                        className={[
                          "rounded-lg border px-2 py-1 text-[11px] font-medium tabular-nums transition-colors",
                          active
                            ? "border-amber-300/45 bg-amber-400/24 text-amber-100"
                            : "border-white/12 bg-white/[0.06] text-white/68 hover:bg-white/14 hover:text-white",
                        ].join(" ")}
                      >
                        {mins === 0 ? "0m" : `${mins}m`}
                      </button>
                    );
                  })}
                </div>
              </div>
              <p className="text-[11px] text-white/52">
                冷却期内相同规则将记录为 skipped_cooldown；手动点击测试不受冷却限制。
              </p>
            </div>

            {/* Max Retries (0–5) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-white/90">
                  <RotateCcw className="h-3.5 w-3.5 text-sky-300" />
                  <span>失败自动重试次数 (0–5)</span>
                </span>
                <span className="text-[11px] text-white/55 tabular-nums">
                  最多重试 {draft.maxRetries} 次（共 {draft.maxRetries + 1} 次尝试）
                </span>
              </div>

              <div
                role="radiogroup"
                aria-label="失败自动重试次数 0 到 5"
                className="flex items-center gap-1.5"
              >
                {MAX_RETRY_OPTIONS.map((count) => {
                  const selected = draft.maxRetries === count;
                  return (
                    <button
                      key={count}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() =>
                        setDraft((prev) => ({ ...prev, maxRetries: count }))
                      }
                      className={[
                        "flex-1 rounded-xl border py-1.5 text-xs font-semibold tabular-nums transition-all",
                        selected
                          ? "border-sky-300/55 bg-sky-400/28 text-white shadow-sm"
                          : "border-white/12 bg-white/[0.06] text-white/68 hover:bg-white/14 hover:text-white",
                      ].join(" ")}
                    >
                      {count} 次
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-white/52">
                任一白名单动作瞬时失败时自动按次数重试，恢复成功将标记为 retried_success。
              </p>
            </div>
          </div>

          {/* Inline Validation Alert */}
          {validationError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-rose-400/40 bg-rose-500/18 px-3.5 py-2.5 text-xs text-rose-100"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" />
              <span>{validationError}</span>
            </div>
          )}

          {/* ============================================================== */}
          {/* Action Footer: Save (Bump Version) + Immediate Rule Test       */}
          {/* ============================================================== */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/12 pt-3.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-white/65">
              <Cpu className="h-3.5 w-3.5 text-sky-300" />
              <span>
                测试目标城市：
                <strong className="font-medium text-white/90">
                  {testTargetCity
                    ? testTargetCity.localName || testTargetCity.name
                    : "未添加城市"}
                </strong>
              </span>
              {selectedRule && !isCreatingNew && (
                <span className="text-[11px] text-white/48 tabular-nums">
                  · 保存后升级至 v{selectedRule.ruleVersion + 1}
                  {hasUnsavedChanges ? "（测试将运行当前已保存版本）" : ""}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <GlassButton
                size="md"
                variant="default"
                loading={testing}
                disabled={
                  (draft.id === null && !selectedRule) || !testTargetCity
                }
                onClick={() => void handleTestRule()}
                title={
                  draft.id === null && !selectedRule
                    ? "请先保存规则后再执行测试"
                    : !testTargetCity
                      ? "请先在城市管理中添加城市"
                      : "使用当前城市实时气象数据立即试运行此规则"
                }
              >
                {!testing && <Play className="h-3.5 w-3.5 text-emerald-300" />}
                <span>立即测试规则</span>
              </GlassButton>

              <GlassButton
                size="md"
                variant="primary"
                loading={saving}
                onClick={() => void handleSaveRule()}
              >
                {!saving && <Save className="h-3.5 w-3.5" />}
                <span>保存规则 (升级版本)</span>
              </GlassButton>
            </div>
          </div>

          {/* Live Test Result Feedback Panel */}
          <AnimatePresence initial={false}>
            {lastTestResult && (
              <motion.div
                key={`test-res-${lastTestResult.id}-${lastTestResult.executedAt}`}
                initial={
                  settings.reduceMotion
                    ? { opacity: 1 }
                    : { opacity: 0, y: 6 }
                }
                animate={{ opacity: 1, y: 0 }}
                exit={
                  settings.reduceMotion
                    ? { opacity: 0 }
                    : { opacity: 0, y: -4 }
                }
                className={[
                  "rounded-2xl border p-3.5 space-y-2.5",
                  lastTestResult.status === "failed"
                    ? "border-rose-400/40 bg-rose-500/14"
                    : "border-emerald-300/38 bg-emerald-500/12",
                ].join(" ")}
              >
                {(() => {
                  const st = getExecutionStatusStyle(lastTestResult.status);
                  const StatusIcon = st.Icon;
                  return (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <GlassBadge tone={st.tone}>
                            <StatusIcon className="h-3 w-3" />
                            <span>{st.label}</span>
                          </GlassBadge>
                          <GlassBadge tone="info">
                            {lastTestResult.isTest ? "测试执行" : "事件触发"}
                          </GlassBadge>
                          <span className="text-xs font-medium text-white/85 tabular-nums">
                            规则 #{lastTestResult.ruleId} · v
                            {lastTestResult.ruleVersion} · 尝试{" "}
                            {lastTestResult.attempt} 次
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="text-[11px] text-white/55 tabular-nums">
                            {formatDateTime(lastTestResult.executedAt)}
                          </span>
                          <button
                            type="button"
                            aria-label="关闭测试结果提示"
                            onClick={() => setLastTestResult(null)}
                            className="rounded-lg p-1 text-white/55 hover:bg-white/10 hover:text-white"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <p className="text-xs leading-relaxed text-white/90">
                        {lastTestResult.triggerSummary}
                      </p>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {lastTestResult.actionsExecuted.length > 0 ? (
                          lastTestResult.actionsExecuted.map((act, i) => (
                            <span
                              key={`live-act-${i}`}
                              className="inline-flex items-center gap-1 rounded-full border border-emerald-300/30 bg-emerald-400/15 px-2.5 py-0.5 text-[11px] text-emerald-100"
                            >
                              <CheckCircle2 className="h-3 w-3 shrink-0" />
                              <span>{formatExecutedActionLabel(act)}</span>
                            </span>
                          ))
                        ) : (
                          <span className="text-[11px] text-white/58">
                            本次测试未执行任何动作
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px] text-white/55">
                        <span className="inline-flex items-center gap-1">
                          <KeyRound className="h-3 w-3" />
                          <span>dedup: {lastTestResult.dedupKey}</span>
                        </span>
                      </div>

                      {lastTestResult.errorMessage && (
                        <div className="rounded-xl border border-rose-400/35 bg-rose-950/45 px-3 py-2 text-xs text-rose-100">
                          {lastTestResult.errorMessage}
                        </div>
                      )}
                    </>
                  );
                })()}
              </motion.div>
            )}
          </AnimatePresence>
        </GlassCard>
      </div>

      {/* ================================================================== */}
      {/* Bottom Section: Execution Audit Log (automationExecutions)         */}
      {/* ================================================================== */}
      <GlassCard
        className="space-y-3.5 p-4"
        title="执行审计日志 · Execution Audit Log"
        subtitle="记录每次测试执行与实时事件触发的规则版本、状态、尝试次数、去重键与动作明细"
        icon={<History className="h-3.5 w-3.5 text-emerald-300" />}
        action={
          <div className="flex flex-wrap items-center gap-1.5">
            <GlassBadge tone="default" className="tabular-nums">
              共 {automationExecutions.length} 条记录
            </GlassBadge>
          </div>
        }
      >
        {/* Audit Log Status / Mode Filter Chips */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: "all", label: "全部" },
              { key: "success", label: "success" },
              { key: "retried_success", label: "retried_success" },
              { key: "skipped_cooldown", label: "skipped_cooldown" },
              { key: "failed", label: "failed" },
              { key: "test", label: "仅测试执行" },
              { key: "event", label: "仅事件触发" },
            ] as Array<{ key: LogFilterKind; label: string }>
          ).map((f) => {
            const active = logFilter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => setLogFilter(f.key)}
                className={[
                  "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                  active
                    ? "border-sky-300/45 bg-sky-400/24 text-white"
                    : "border-white/12 bg-white/[0.06] text-white/65 hover:bg-white/12 hover:text-white",
                ].join(" ")}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        {/* Log Content */}
        {automationLoading && automationExecutions.length === 0 ? (
          <LoadingState compact message="正在加载执行审计日志..." />
        ) : filteredExecutions.length === 0 ? (
          <EmptyState
            title={
              automationExecutions.length === 0
                ? "暂无自动化执行记录"
                : "当前筛选条件下无匹配日志"
            }
            description={
              automationExecutions.length === 0
                ? "启用自动化规则等待天气事件触发，或在右侧节点编辑器中点击「立即测试规则」生成首条审计记录。"
                : "可切换上方状态或模式筛选标签查看全部历史记录。"
            }
            action={
              logFilter !== "all" ? (
                <GlassButton
                  size="sm"
                  variant="default"
                  onClick={() => setLogFilter("all")}
                >
                  显示全部日志
                </GlassButton>
              ) : undefined
            }
          />
        ) : (
          <div className="max-h-[420px] space-y-2.5 overflow-y-auto pr-0.5 weather-scroll">
            {filteredExecutions.map((exec) => {
              const st = getExecutionStatusStyle(exec.status);
              const StatusIcon = st.Icon;
              const matchedRule = ruleMapById.get(exec.ruleId);

              return (
                <div
                  key={`${exec.id}-${exec.executedAt}-${exec.dedupKey}`}
                  className={[
                    "rounded-2xl border p-3.5 transition-colors",
                    exec.status === "failed"
                      ? "border-rose-400/35 bg-rose-500/[0.08]"
                      : "border-white/12 bg-white/[0.04] hover:bg-white/[0.07]",
                  ].join(" ")}
                >
                  {/* Top Meta Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {/* Timestamp */}
                      <span className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-black/25 px-2 py-0.5 text-[11px] font-medium text-white/80 tabular-nums">
                        <Clock className="h-3 w-3 text-white/50" />
                        <span>{formatDateTime(exec.executedAt)}</span>
                      </span>

                      {/* Rule ID + Version */}
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                        <span>
                          规则 #{exec.ruleId}
                          {matchedRule ? ` · ${matchedRule.name}` : ""}
                        </span>
                        <GlassBadge tone="info" className="tabular-nums">
                          v{exec.ruleVersion}
                        </GlassBadge>
                      </span>

                      {/* Mode Badge */}
                      <span
                        className={[
                          "inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-medium",
                          exec.isTest
                            ? "border-violet-300/40 bg-violet-400/20 text-violet-100"
                            : "border-cyan-300/35 bg-cyan-400/18 text-cyan-100",
                        ].join(" ")}
                      >
                        {exec.isTest ? "测试执行" : "事件触发"}
                      </span>
                    </div>

                    {/* Status Badge + Attempt Count */}
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full border border-white/12 bg-black/25 px-2 py-0.5 text-[10.5px] text-white/70 tabular-nums">
                        尝试 {exec.attempt} 次
                      </span>
                      <GlassBadge tone={st.tone}>
                        <StatusIcon className="h-3 w-3" />
                        <span>{st.label}</span>
                      </GlassBadge>
                    </div>
                  </div>

                  {/* Trigger Summary */}
                  <p className="mt-2 text-xs leading-relaxed text-white/88">
                    {exec.triggerSummary}
                  </p>

                  {/* Executed Actions + Dedup Key */}
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {exec.actionsExecuted.length > 0 ? (
                        exec.actionsExecuted.map((act, idx) => (
                          <span
                            key={`exec-${exec.id}-act-${idx}`}
                            className="inline-flex items-center gap-1 rounded-full border border-emerald-300/28 bg-emerald-400/14 px-2.5 py-0.5 text-[11px] text-emerald-100"
                          >
                            <CheckCircle2 className="h-3 w-3 shrink-0" />
                            <span>{formatExecutedActionLabel(act)}</span>
                          </span>
                        ))
                      ) : (
                        <span className="rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-0.5 text-[11px] text-white/52">
                          无动作执行
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px] text-white/52">
                      <span className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-black/25 px-2 py-0.5">
                        <KeyRound className="h-3 w-3 shrink-0 text-white/45" />
                        <span>{exec.dedupKey}</span>
                      </span>
                      {exec.eventId && (
                        <span className="rounded-lg border border-white/10 bg-black/25 px-2 py-0.5">
                          event: {exec.eventId}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Error Message (if any) */}
                  {exec.errorMessage && (
                    <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-rose-400/35 bg-rose-950/45 px-3 py-2 text-xs text-rose-100">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" />
                      <span className="leading-relaxed">
                        {exec.errorMessage}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </GlassCard>
    </div>
  );
};

export default AutomationPage;
