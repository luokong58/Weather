import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Bot,
  Camera,
  Car,
  ChevronDown,
  ChevronUp,
  Compass,
  Cpu,
  Database,
  MapPin,
  RefreshCw,
  Shirt,
  Sparkles,
  Sun,
} from "lucide-react";
import {
  EmptyState,
  ErrorState,
  GlassBadge,
  GlassButton,
  GlassCard,
} from "@/components/GlassPrimitives";
import type { GlassBadgeProps } from "@/components/GlassPrimitives";
import { useV2Store } from "@/stores/useV2Store";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type { LifestyleRecommendation } from "@/types/v2";
import { formatUpdatedTime } from "@/utils/units";

interface CategoryMeta {
  key: string;
  labelZh: string;
  order: number;
  icon: React.ComponentType<{ className?: string }>;
  iconBgClass: string;
  iconColorClass: string;
}

const CATEGORY_META_MAP: Record<string, CategoryMeta> = {
  clothing: {
    key: "clothing",
    labelZh: "穿衣",
    order: 0,
    icon: Shirt,
    iconBgClass: "bg-sky-400/18 border-sky-300/30",
    iconColorClass: "text-sky-200",
  },
  exercise: {
    key: "exercise",
    labelZh: "运动",
    order: 1,
    icon: Activity,
    iconBgClass: "bg-emerald-400/18 border-emerald-300/30",
    iconColorClass: "text-emerald-200",
  },
  commute: {
    key: "commute",
    labelZh: "出行",
    order: 2,
    icon: Car,
    iconBgClass: "bg-indigo-400/18 border-indigo-300/30",
    iconColorClass: "text-indigo-200",
  },
  laundry: {
    key: "laundry",
    labelZh: "洗晒",
    order: 3,
    icon: Sun,
    iconBgClass: "bg-amber-400/18 border-amber-300/30",
    iconColorClass: "text-amber-200",
  },
  photography: {
    key: "photography",
    labelZh: "摄影",
    order: 4,
    icon: Camera,
    iconBgClass: "bg-violet-400/18 border-violet-300/30",
    iconColorClass: "text-violet-200",
  },
  outdoor: {
    key: "outdoor",
    labelZh: "户外活动",
    order: 5,
    icon: Compass,
    iconBgClass: "bg-teal-400/18 border-teal-300/30",
    iconColorClass: "text-teal-200",
  },
};

function getCategoryMeta(category: string): CategoryMeta {
  return (
    CATEGORY_META_MAP[category] ?? {
      key: category,
      labelZh: category,
      order: 99,
      icon: Compass,
      iconBgClass: "bg-white/12 border-white/20",
      iconColorClass: "text-white/85",
    }
  );
}

interface ScoreStyle {
  strokeHex: string;
  barGradient: string;
  textClass: string;
  dotClass: string;
  badgeTone: NonNullable<GlassBadgeProps["tone"]>;
}

function getScoreStyle(score: number): ScoreStyle {
  if (score >= 85) {
    return {
      strokeHex: "#34d399",
      barGradient: "from-emerald-400 to-teal-300",
      textClass: "text-emerald-200",
      dotClass: "bg-emerald-300",
      badgeTone: "success",
    };
  }
  if (score >= 70) {
    return {
      strokeHex: "#38bdf8",
      barGradient: "from-sky-400 to-cyan-300",
      textClass: "text-sky-200",
      dotClass: "bg-sky-300",
      badgeTone: "info",
    };
  }
  if (score >= 55) {
    return {
      strokeHex: "#fbbf24",
      barGradient: "from-amber-400 to-yellow-300",
      textClass: "text-amber-200",
      dotClass: "bg-amber-300",
      badgeTone: "warning",
    };
  }
  if (score >= 35) {
    return {
      strokeHex: "#fb923c",
      barGradient: "from-orange-400 to-amber-400",
      textClass: "text-orange-200",
      dotClass: "bg-orange-300",
      badgeTone: "warning",
    };
  }
  return {
    strokeHex: "#fb7185",
    barGradient: "from-rose-500 to-pink-400",
    textClass: "text-rose-200",
    dotClass: "bg-rose-400",
    badgeTone: "danger",
  };
}

interface ScoreRingProps {
  score: number;
  strokeHex: string;
  textClass: string;
}

const ScoreRing: React.FC<ScoreRingProps> = ({ score, strokeHex, textClass }) => {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const size = 54;
  const strokeWidth = 4.5;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);

  return (
    <div
      className="relative flex h-[54px] w-[54px] shrink-0 items-center justify-center"
      aria-label={`评分 ${clamped} 分（满分 100）`}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        aria-hidden="true"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.12)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={strokeHex}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          style={{ transition: "stroke-dashoffset 400ms ease" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span className={`text-[15px] font-bold tabular-nums ${textClass}`}>
          {clamped}
        </span>
        <span className="mt-0.5 text-[9px] text-white/45 tabular-nums">/100</span>
      </div>
    </div>
  );
};

interface LifestyleCardProps {
  rec: LifestyleRecommendation;
  isAiApiMode: boolean;
}

const LifestyleCard: React.FC<LifestyleCardProps> = ({ rec, isAiApiMode }) => {
  const [evidenceExpanded, setEvidenceExpanded] = useState(true);
  const meta = getCategoryMeta(rec.category);
  const scoreStyle = getScoreStyle(rec.score);
  const Icon = meta.icon;
  const clampedScore = Math.max(0, Math.min(100, Math.round(rec.score)));
  const hasAiExplanation = Boolean(rec.aiExplanation && rec.aiExplanation.trim().length > 0);
  const isLocalNarrative =
    hasAiExplanation &&
    (!isAiApiMode || Boolean(rec.aiExplanation?.trim().startsWith("【本地规则解读】")));

  return (
    <GlassCard className="flex h-full flex-col justify-between gap-3.5 p-4 sm:p-5">
      <div className="space-y-3.5">
        {/* Card Header: Icon, Title, Level Badge & Score Ring */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border shadow-inner ${meta.iconBgClass} ${meta.iconColorClass}`}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-[15px] font-semibold tracking-tight text-white">
                  {rec.title || `${meta.labelZh}指数`}
                </h2>
                <GlassBadge tone={scoreStyle.badgeTone}>{rec.level}</GlassBadge>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-white/55">
                <span>{meta.labelZh}场景</span>
                <span>·</span>
                <span className="tabular-nums">评分 {clampedScore}/100</span>
              </div>
            </div>
          </div>

          <ScoreRing
            score={clampedScore}
            strokeHex={scoreStyle.strokeHex}
            textClass={scoreStyle.textClass}
          />
        </div>

        {/* Sleek Linear Score Bar */}
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.1]">
          <div
            className={`h-full rounded-full bg-gradient-to-r ${scoreStyle.barGradient}`}
            style={{
              width: `${clampedScore}%`,
              transition: "width 400ms ease",
            }}
          />
        </div>

        {/* Concise Summary */}
        <p className="text-[13px] leading-relaxed text-white/90">{rec.summary}</p>

        {/* Actionable Bullet Tips */}
        {rec.tips.length > 0 && (
          <ul className="space-y-1.5">
            {rec.tips.map((tip, idx) => (
              <li
                key={`${rec.category}-tip-${idx}`}
                className="flex items-start gap-2 text-xs leading-relaxed text-white/78"
              >
                <span
                  className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${scoreStyle.dotClass}`}
                  aria-hidden="true"
                />
                <span>{tip}</span>
              </li>
            ))}
          </ul>
        )}

        {/* Optional AI / Local Deep Explanation Block */}
        {hasAiExplanation && (
          <div
            className={`rounded-2xl border px-3.5 py-2.5 text-xs leading-relaxed ${
              isLocalNarrative
                ? "border-amber-300/25 bg-amber-400/[0.08] text-amber-50/90"
                : "border-sky-300/30 bg-gradient-to-br from-sky-400/[0.14] to-indigo-400/[0.1] text-sky-50/95"
            }`}
          >
            <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold">
              {isLocalNarrative ? (
                <>
                  <Cpu className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                  <span className="text-amber-200">本地规则深度解读</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
                  <span className="text-sky-200">AI 深度解释</span>
                </>
              )}
            </div>
            <p className="select-text whitespace-pre-wrap">{rec.aiExplanation}</p>
          </div>
        )}
      </div>

      {/* Expandable / Visible Traceable Weather Evidence Pills */}
      {rec.evidence.length > 0 && (
        <div className="border-t border-white/10 pt-3">
          <button
            type="button"
            onClick={() => setEvidenceExpanded((prev) => !prev)}
            aria-expanded={evidenceExpanded}
            className="flex w-full items-center justify-between gap-2 text-left text-[11px] font-medium text-white/65 transition-colors hover:text-white/95"
          >
            <span className="inline-flex items-center gap-1.5">
              <Database className="h-3.5 w-3.5 text-sky-300/85" aria-hidden="true" />
              <span>可追溯气象依据（{rec.evidence.length} 项）</span>
            </span>
            <span className="inline-flex items-center gap-1 text-[10.5px] text-white/50">
              <span>{evidenceExpanded ? "收起" : "展开"}</span>
              {evidenceExpanded ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </span>
          </button>

          {evidenceExpanded && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {rec.evidence.map((ev, idx) => (
                <div
                  key={`${rec.category}-ev-${idx}`}
                  className="inline-flex max-w-full flex-wrap items-baseline gap-x-1 rounded-xl border border-white/[0.12] bg-white/[0.06] px-2.5 py-1.5 text-[11px] leading-snug text-white/85"
                >
                  <span className="font-medium text-sky-200/95">{ev.metric}:</span>
                  <span className="font-semibold text-white tabular-nums">{ev.value}</span>
                  <span className="text-white/45">—</span>
                  <span className="text-white/68">{ev.impact}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </GlassCard>
  );
};

interface LifestyleSkeletonProps {
  reduceMotion: boolean;
}

const LifestyleSkeleton: React.FC<LifestyleSkeletonProps> = ({ reduceMotion }) => {
  const pulseClass = reduceMotion ? "" : "animate-pulse";

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="正在计算生活建议..."
      className="mx-auto max-w-[1060px] space-y-4 pb-6"
    >
      <GlassCard className={`p-4 sm:p-5 ${pulseClass}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-2">
            <div className="h-6 w-48 rounded-lg bg-white/15" />
            <div className="h-3.5 w-64 rounded-md bg-white/10" />
          </div>
          <div className="flex items-center gap-2">
            <div className="h-8 w-28 rounded-xl bg-white/12" />
            <div className="h-8 w-24 rounded-xl bg-white/12" />
            <div className="h-8 w-28 rounded-xl bg-white/12" />
          </div>
        </div>
      </GlassCard>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {Array.from({ length: 6 }).map((_, idx) => (
          <GlassCard key={`lifestyle-skeleton-${idx}`} className={`space-y-3.5 p-5 ${pulseClass}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-2xl bg-white/15" />
                <div className="space-y-2">
                  <div className="h-4 w-32 rounded bg-white/15" />
                  <div className="h-3 w-24 rounded bg-white/10" />
                </div>
              </div>
              <div className="h-[54px] w-[54px] rounded-full bg-white/12" />
            </div>
            <div className="h-1.5 w-full rounded-full bg-white/10" />
            <div className="space-y-1.5">
              <div className="h-3.5 w-full rounded bg-white/12" />
              <div className="h-3.5 w-4/5 rounded bg-white/10" />
            </div>
            <div className="space-y-1.5 pt-1">
              <div className="h-3 w-5/6 rounded bg-white/10" />
              <div className="h-3 w-3/4 rounded bg-white/10" />
            </div>
            <div className="flex flex-wrap gap-1.5 border-t border-white/10 pt-3">
              <div className="h-6 w-40 rounded-xl bg-white/10" />
              <div className="h-6 w-48 rounded-xl bg-white/10" />
            </div>
          </GlassCard>
        ))}
      </div>
    </div>
  );
};

export const LifestylePage: React.FC = () => {
  const cities = useWeatherStore((s) => s.cities);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const settings = useWeatherStore((s) => s.settings);
  const setActiveTab = useWeatherStore((s) => s.setActiveTab);

  const lifestyleByCity = useV2Store((s) => s.lifestyleByCity);
  const lifestyleLoading = useV2Store((s) => s.lifestyleLoading);
  const lifestyleError = useV2Store((s) => s.lifestyleError);
  const loadLifestyle = useV2Store((s) => s.loadLifestyle);
  const setCopilotSidebarOpen = useV2Store((s) => s.setCopilotSidebarOpen);
  const setPrimarySection = useV2Store((s) => s.setPrimarySection);
  const setHomeSubTab = useV2Store((s) => s.setHomeSubTab);

  const [pendingAction, setPendingAction] = useState<"refresh" | "ai" | null>(null);
  const lastAutoLoadedCityRef = useRef<number | null>(null);

  const activeCity = useMemo(
    () => cities.find((c) => c.id === activeCityId) ?? null,
    [cities, activeCityId]
  );

  const bundle = activeCityId !== null ? lifestyleByCity[activeCityId] : undefined;

  useEffect(() => {
    if (activeCityId === null) {
      lastAutoLoadedCityRef.current = null;
      return;
    }
    if (bundle) {
      lastAutoLoadedCityRef.current = activeCityId;
      return;
    }
    if (lastAutoLoadedCityRef.current === activeCityId) {
      return;
    }
    lastAutoLoadedCityRef.current = activeCityId;
    void loadLifestyle(activeCityId, false);
  }, [activeCityId, bundle, loadLifestyle]);

  useEffect(() => {
    if (!lifestyleLoading) {
      setPendingAction(null);
    }
  }, [lifestyleLoading]);

  const sortedRecommendations = useMemo(() => {
    if (!bundle) return [];
    return [...bundle.recommendations].sort(
      (a, b) => getCategoryMeta(a.category).order - getCategoryMeta(b.category).order
    );
  }, [bundle]);

  const summaryMetrics = useMemo(() => {
    if (sortedRecommendations.length === 0) {
      return { avgScore: 0, suitableCount: 0, hasAnyAiExplanation: false };
    }
    const sum = sortedRecommendations.reduce((acc, item) => acc + item.score, 0);
    const suitableCount = sortedRecommendations.filter((item) => item.score >= 70).length;
    const hasAnyAiExplanation = sortedRecommendations.some(
      (item) => Boolean(item.aiExplanation && item.aiExplanation.trim().length > 0)
    );
    return {
      avgScore: Math.round(sum / sortedRecommendations.length),
      suitableCount,
      hasAnyAiExplanation,
    };
  }, [sortedRecommendations]);

  const handleGoToCities = () => {
    setPrimarySection("home");
    setHomeSubTab("cities");
    setActiveTab("cities");
  };

  const handleRefresh = () => {
    if (activeCityId === null || lifestyleLoading) return;
    setPendingAction("refresh");
    void loadLifestyle(activeCityId, false);
  };

  const handleGenerateAiExplanation = () => {
    if (activeCityId === null || lifestyleLoading) return;
    setPendingAction("ai");
    void loadLifestyle(activeCityId, true);
  };

  if (!activeCity) {
    return (
      <div className="flex min-h-[420px] items-center justify-center">
        <EmptyState
          title="暂未选择关注城市"
          description="添加并选择城市后，将基于实时气象与预报数据计算穿衣、运动、出行、洗晒、摄影与户外活动 6 大生活建议。"
          action={
            <GlassButton
              type="button"
              variant="primary"
              size="sm"
              onClick={handleGoToCities}
            >
              <MapPin className="h-4 w-4" aria-hidden="true" />
              <span>前往城市管理</span>
            </GlassButton>
          }
        />
      </div>
    );
  }

  if (lifestyleLoading && !bundle) {
    return <LifestyleSkeleton reduceMotion={settings.reduceMotion} />;
  }

  if (lifestyleError && !bundle) {
    return (
      <div className="flex min-h-[420px] items-center justify-center">
        <ErrorState
          title="生活建议评估失败"
          message={lifestyleError}
          onRetry={handleRefresh}
        />
      </div>
    );
  }

  const cityDisplayName = bundle?.cityName || activeCity.localName || activeCity.name;
  const regionLabel = [activeCity.admin1, activeCity.country].filter(Boolean).join(" · ");
  const isAiApiMode = bundle?.aiMode === "ai_api";
  const hasRecommendations = sortedRecommendations.length > 0;

  return (
    <div className="mx-auto max-w-[1060px] space-y-4 pb-6">
      {/* Top Bar: City, Mode Pill & Action Controls */}
      <GlassCard elevated className="p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
                生活建议 · {cityDisplayName}
              </h1>
              <GlassBadge tone={isAiApiMode ? "info" : "default"}>
                {isAiApiMode ? (
                  <>
                    <Sparkles className="h-3 w-3 text-sky-200" aria-hidden="true" />
                    <span>规则计算 + AI 深度解释</span>
                  </>
                ) : (
                  <>
                    <Cpu className="h-3 w-3 text-white/75" aria-hidden="true" />
                    <span>规则计算</span>
                  </>
                )}
              </GlassBadge>
              {!isAiApiMode && summaryMetrics.hasAnyAiExplanation && (
                <GlassBadge tone="warning">本地规则解读已生成</GlassBadge>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-white/60">
              {regionLabel && <span>{regionLabel}</span>}
              {bundle?.computedAt && (
                <span className="tabular-nums">
                  评估时间 {formatUpdatedTime(bundle.computedAt, activeCity.timezone)}
                </span>
              )}
              {hasRecommendations && (
                <span className="tabular-nums text-white/75">
                  综合指数 {summaryMetrics.avgScore}/100 · {summaryMetrics.suitableCount}/
                  {sortedRecommendations.length} 项适宜
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <GlassButton
              type="button"
              variant="primary"
              size="sm"
              loading={lifestyleLoading && pendingAction === "ai"}
              disabled={lifestyleLoading}
              onClick={handleGenerateAiExplanation}
              title="基于实时气象依据调用 AI 生成深度生活解释"
            >
              {!(lifestyleLoading && pendingAction === "ai") && (
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>生成 AI 深度解释</span>
            </GlassButton>

            <GlassButton
              type="button"
              variant="default"
              size="sm"
              disabled={lifestyleLoading}
              onClick={handleRefresh}
              title="重新执行实时气象规则评估"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${
                  lifestyleLoading && pendingAction !== "ai"
                    ? "animate-spin text-sky-300"
                    : ""
                }`}
                aria-hidden="true"
              />
              <span>刷新评估</span>
            </GlassButton>

            <GlassButton
              type="button"
              variant="default"
              size="sm"
              onClick={() => setCopilotSidebarOpen(true)}
              title="展开 AI Copilot 侧边栏进行多轮追问"
            >
              <Bot className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
              <span>打开 AI Copilot</span>
            </GlassButton>
          </div>
        </div>
      </GlassCard>

      {/* Non-blocking inline error banner if refresh failed while cached bundle exists */}
      {lifestyleError && bundle && (
        <ErrorState
          compact
          title="刷新生活建议失败"
          message={lifestyleError}
          onRetry={handleRefresh}
        />
      )}

      {/* Main 2-Column Lifestyle Card Grid or Empty State */}
      {!hasRecommendations ? (
        <EmptyState
          title="暂无生活建议评估结果"
          description="点击下方按钮，系统将根据当前城市的实时气温、体感、湿度、风速、降水与空气质量计算 6 大生活场景指数。"
          action={
            <GlassButton
              type="button"
              variant="primary"
              size="sm"
              loading={lifestyleLoading}
              onClick={handleRefresh}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>立即计算生活建议</span>
            </GlassButton>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {sortedRecommendations.map((rec) => (
            <LifestyleCard
              key={`${rec.cityId}-${rec.category}`}
              rec={rec}
              isAiApiMode={isAiApiMode}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export default LifestylePage;
