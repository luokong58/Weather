import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Clock,
  Info,
  Layers,
  MapPin,
  Pause,
  Play,
  Radar,
  RefreshCw,
  SkipBack,
  SkipForward,
} from "lucide-react";
import {
  EmptyState,
  ErrorState,
  GlassBadge,
  GlassButton,
  GlassCard,
  LoadingState,
} from "@/components/GlassPrimitives";
import { WeatherRadarMap } from "@/maps/WeatherRadarMap";
import { useWeatherStore } from "@/stores/useWeatherStore";
import { formatRadarFrameTime, formatUpdatedTime } from "@/utils/units";

const PLAYBACK_INTERVAL_MS = 650;
const MIN_OPACITY_PERCENT = 20;
const MAX_OPACITY_PERCENT = 100;
const DEFAULT_OPACITY = 0.78;

function formatRelativeFrameOffset(
  frameTimeSec: number,
  latestFrameTimeSec: number
): string {
  const diffMinutes = Math.round((latestFrameTimeSec - frameTimeSec) / 60);
  if (diffMinutes <= 0) {
    return "最新历史帧";
  }
  if (diffMinutes < 60) {
    return `约 ${diffMinutes} 分钟前`;
  }
  const hours = Math.floor(diffMinutes / 60);
  const remMinutes = diffMinutes % 60;
  return remMinutes > 0
    ? `约 ${hours} 小时 ${remMinutes} 分钟前`
    : `约 ${hours} 小时前`;
}

export function RadarPage() {
  const isTauri = useWeatherStore((s) => s.isTauri);
  const settings = useWeatherStore((s) => s.settings);
  const windowVisible = useWeatherStore((s) => s.windowVisible);
  const cities = useWeatherStore((s) => s.cities);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const setActiveTab = useWeatherStore((s) => s.setActiveTab);

  const radarManifest = useWeatherStore((s) => s.radarManifest);
  const radarLoading = useWeatherStore((s) => s.radarLoading);
  const radarError = useWeatherStore((s) => s.radarError);
  const fetchRadar = useWeatherStore((s) => s.fetchRadar);

  const autoRequestedRef = useRef(false);
  const [frameIndex, setFrameIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [opacity, setOpacity] = useState<number>(DEFAULT_OPACITY);

  const activeCity = useMemo(
    () => cities.find((c) => c.id === activeCityId) ?? cities[0] ?? null,
    [cities, activeCityId]
  );

  const pastFrames = useMemo(
    () => radarManifest?.pastFrames ?? [],
    [radarManifest]
  );

  // On-demand radar loading on page mount (Section 9 performance policy)
  useEffect(() => {
    if (!autoRequestedRef.current && !radarManifest && !radarLoading) {
      autoRequestedRef.current = true;
      void fetchRadar(false);
    }
  }, [radarManifest, radarLoading, fetchRadar]);

  // Jump to the latest historical frame whenever a new manifest arrives
  useEffect(() => {
    if (pastFrames.length > 0) {
      setFrameIndex(pastFrames.length - 1);
    } else {
      setFrameIndex(0);
      setIsPlaying(false);
    }
  }, [radarManifest?.generatedAt, pastFrames.length]);

  // Automatically pause animation whenever window is hidden / minimized to tray
  useEffect(() => {
    if (!windowVisible && isPlaying) {
      setIsPlaying(false);
    }
  }, [windowVisible, isPlaying]);

  // Step through historical radar frames every 650ms while playing & visible
  useEffect(() => {
    if (!isPlaying || !windowVisible || pastFrames.length <= 1) {
      return;
    }

    const timerId = window.setInterval(() => {
      setFrameIndex((prev) => (prev + 1) % pastFrames.length);
    }, PLAYBACK_INTERVAL_MS);

    return () => {
      window.clearInterval(timerId);
    };
  }, [isPlaying, windowVisible, pastFrames.length]);

  const safeFrameIndex =
    pastFrames.length > 0
      ? Math.min(Math.max(frameIndex, 0), pastFrames.length - 1)
      : 0;
  const activeFrame =
    pastFrames.length > 0 ? pastFrames[safeFrameIndex] : null;
  const firstFrame = pastFrames.length > 0 ? pastFrames[0] : null;
  const latestFrame =
    pastFrames.length > 0 ? pastFrames[pastFrames.length - 1] : null;

  const effectiveMaxZoom = useMemo(() => {
    const raw = radarManifest?.maxZoom ?? 7;
    return Math.max(1, Math.min(Math.floor(raw), 7));
  }, [radarManifest?.maxZoom]);

  const handleRefreshRadar = useCallback(() => {
    setIsPlaying(false);
    void fetchRadar(true);
  }, [fetchRadar]);

  const handleTogglePlay = useCallback(() => {
    if (pastFrames.length <= 1) return;
    setIsPlaying((prev) => !prev);
  }, [pastFrames.length]);

  const handlePrevFrame = useCallback(() => {
    if (pastFrames.length <= 1) return;
    setIsPlaying(false);
    setFrameIndex((prev) =>
      prev <= 0 ? pastFrames.length - 1 : prev - 1
    );
  }, [pastFrames.length]);

  const handleNextFrame = useCallback(() => {
    if (pastFrames.length <= 1) return;
    setIsPlaying(false);
    setFrameIndex((prev) => (prev + 1) % pastFrames.length);
  }, [pastFrames.length]);

  const handleTimelineChange = useCallback((nextIndex: number) => {
    setIsPlaying(false);
    setFrameIndex(nextIndex);
  }, []);

  const handleOpacityPercentChange = useCallback((percent: number) => {
    const clamped = Math.min(
      MAX_OPACITY_PERCENT,
      Math.max(MIN_OPACITY_PERCENT, percent)
    );
    setOpacity(clamped / 100);
  }, []);

  const opacityPercent = Math.round(opacity * 100);
  const timelineProgressPercent =
    pastFrames.length > 1
      ? (safeFrameIndex / (pastFrames.length - 1)) * 100
      : 100;
  const opacityProgressPercent =
    ((opacityPercent - MIN_OPACITY_PERCENT) /
      (MAX_OPACITY_PERCENT - MIN_OPACITY_PERCENT)) *
    100;

  const attributionLabel =
    radarManifest?.attribution &&
    radarManifest.attribution.includes("Weather Radar by RainViewer")
      ? radarManifest.attribution
      : "Weather Radar by RainViewer";

  const generatedTimeText = useMemo(() => {
    if (!radarManifest) return null;
    if (radarManifest.generatedAt > 0) {
      return formatRadarFrameTime(
        radarManifest.generatedAt,
        activeCity?.timezone
      );
    }
    if (radarManifest.fetchedAt) {
      return formatUpdatedTime(radarManifest.fetchedAt, activeCity?.timezone);
    }
    return null;
  }, [radarManifest, activeCity?.timezone]);

  const updatedTimeText = useMemo(() => {
    if (!radarManifest?.fetchedAt) return null;
    return formatUpdatedTime(radarManifest.fetchedAt, activeCity?.timezone);
  }, [radarManifest?.fetchedAt, activeCity?.timezone]);

  const hasUnavailableRadar =
    Boolean(radarError) ||
    (!radarLoading && (!radarManifest || pastFrames.length === 0));

  const unavailableMessage = useMemo(() => {
    if (radarError) {
      return `RainViewer 天气雷达数据当前不可用：${radarError}。为确保气象信息真实可靠，本应用不会渲染模拟雷达图层或使用预报降水替代实况雷达。`;
    }
    if (!isTauri && !radarManifest) {
      return "当前处于纯浏览器预览环境，未能从桌面后端获取 RainViewer 历史雷达帧清单。请在 Weather 桌面客户端中查看实时雷达，或点击重试。";
    }
    return "RainViewer 当前未返回可用的历史雷达帧。请稍后点击重新加载，本应用不会生成伪造雷达画面或使用其他预报数据替代。";
  }, [radarError, isTauri, radarManifest]);

  if (!activeCity) {
    return (
      <div className="flex min-h-[420px] flex-col justify-center">
        <EmptyState
          title="尚未选择关注城市"
          description="请先在城市管理中添加或选择一个城市，随后即可在该城市坐标上叠加 RainViewer 真实历史雷达图层。"
          action={
            <GlassButton
              variant="primary"
              size="sm"
              onClick={() => setActiveTab("cities")}
            >
              <MapPin className="h-3.5 w-3.5" />
              前往添加城市
            </GlassButton>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Top Compliance, Attribution & Refresh Header */}
      <GlassCard className="p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border border-sky-300/30 bg-sky-400/20 text-sky-200">
                <Radar className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-sm font-semibold tracking-tight text-white/95">
                  交互式天气雷达 · {activeCity.localName || activeCity.name}
                </h2>
              </div>
            </div>

            <GlassBadge tone="info">{attributionLabel}</GlassBadge>

            <GlassBadge tone="default">
              历史雷达帧（过去约 2 小时）· 免费版最高缩放级别 Z{effectiveMaxZoom}
            </GlassBadge>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {generatedTimeText && (
              <div className="inline-flex items-center gap-1.5 rounded-full border border-white/14 bg-white/[0.08] px-2.5 py-1 text-[11px] text-white/75 tabular-nums">
                <Clock className="h-3 w-3 text-sky-300" />
                <span>雷达生成 {generatedTimeText}</span>
                {updatedTimeText && (
                  <>
                    <span className="text-white/35">·</span>
                    <span className="text-white/60">
                      同步于 {updatedTimeText}
                    </span>
                  </>
                )}
                {radarManifest?.fromCache && (
                  <span className="ml-0.5 rounded-full bg-white/12 px-1.5 py-0.2 text-[10px] text-white/70">
                    缓存
                  </span>
                )}
              </div>
            )}

            <GlassButton
              size="sm"
              variant="default"
              loading={radarLoading}
              onClick={handleRefreshRadar}
              title="手动从 RainViewer 刷新最新雷达帧清单"
            >
              {!radarLoading && <RefreshCw className="h-3.5 w-3.5" />}
              <span>刷新雷达</span>
            </GlassButton>
          </div>
        </div>
      </GlassCard>

      {/* Main Radar Map Area / Strict Loading & Error States */}
      {radarLoading && !radarManifest ? (
        <LoadingState message="正在从 RainViewer 获取过去 2 小时历史雷达帧..." />
      ) : hasUnavailableRadar ? (
        <ErrorState
          title="RainViewer 天气雷达暂不可用"
          message={unavailableMessage}
          onRetry={handleRefreshRadar}
        />
      ) : (
        <>
          {/* Interactive MapLibre GL JS + RainViewer Radar Viewport */}
          <div className="relative h-[calc(100vh-278px)] min-h-[360px] max-h-[660px] w-full overflow-hidden rounded-[20px] border border-white/18 shadow-glass">
            <WeatherRadarMap
              latitude={activeCity.latitude}
              longitude={activeCity.longitude}
              cityName={activeCity.localName || activeCity.name}
              timezone={activeCity.timezone}
              activeFrame={activeFrame}
              opacity={opacity}
              maxZoom={effectiveMaxZoom}
              lowPowerMode={settings.lowPowerMode || settings.reduceMotion}
            />

            {/* Floating Active Frame Timestamp Pill (Top-Center) */}
            {activeFrame && latestFrame && (
              <div className="pointer-events-none absolute left-1/2 top-3 z-10 hidden -translate-x-1/2 items-center gap-2 rounded-full border border-white/18 bg-slate-950/72 px-3.5 py-1.5 text-xs text-white/95 shadow-elevated backdrop-blur-xl md:inline-flex">
                <span
                  className={`h-2 w-2 rounded-full ${
                    isPlaying
                      ? "bg-emerald-400 shadow-[0_0_8px_#34d399]"
                      : "bg-sky-400 shadow-[0_0_8px_#38bdf8]"
                  }`}
                />
                <span className="font-semibold tabular-nums">
                  {formatRadarFrameTime(activeFrame.time, activeCity.timezone)}
                </span>
                <span className="text-white/40">·</span>
                <span className="text-[11px] text-sky-200/90">
                  {formatRelativeFrameOffset(activeFrame.time, latestFrame.time)}
                </span>
              </div>
            )}
          </div>

          {/* Apple Weather Glass Controls Dock */}
          <GlassCard elevated className="p-3.5">
            <div className="flex flex-col gap-3">
              {/* Row 1: Playback Transport + Interactive Timeline Scrubber */}
              <div className="flex flex-wrap items-center gap-3">
                {/* Transport Buttons */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <GlassButton
                    size="sm"
                    variant="ghost"
                    disabled={pastFrames.length <= 1}
                    onClick={handlePrevFrame}
                    title="上一帧"
                    className="!px-2.5"
                  >
                    <SkipBack className="h-4 w-4" />
                  </GlassButton>

                  <GlassButton
                    size="sm"
                    variant="primary"
                    disabled={pastFrames.length <= 1}
                    onClick={handleTogglePlay}
                    title={isPlaying ? "暂停雷达回放" : "播放过去 2 小时历史雷达动画"}
                    className="min-w-[82px]"
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="h-3.5 w-3.5" />
                        <span>暂停</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5" />
                        <span>播放</span>
                      </>
                    )}
                  </GlassButton>

                  <GlassButton
                    size="sm"
                    variant="ghost"
                    disabled={pastFrames.length <= 1}
                    onClick={handleNextFrame}
                    title="下一帧"
                    className="!px-2.5"
                  >
                    <SkipForward className="h-4 w-4" />
                  </GlassButton>
                </div>

                {/* Timeline Scrubber */}
                <div className="min-w-[220px] flex-1">
                  <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-semibold text-white/95 tabular-nums">
                        {activeFrame
                          ? formatRadarFrameTime(
                              activeFrame.time,
                              activeCity.timezone
                            )
                          : "--"}
                      </span>
                      {activeFrame && latestFrame && (
                        <span className="truncate text-sky-200/85">
                          {formatRelativeFrameOffset(
                            activeFrame.time,
                            latestFrame.time
                          )}
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 font-medium text-white/70 tabular-nums">
                      第 {safeFrameIndex + 1} / {pastFrames.length} 帧
                    </span>
                  </div>

                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, pastFrames.length - 1)}
                    step={1}
                    value={safeFrameIndex}
                    disabled={pastFrames.length <= 1}
                    aria-label="历史雷达时间轴"
                    onChange={(e) =>
                      handleTimelineChange(Number(e.target.value))
                    }
                    className="weather-range w-full cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                    style={{
                      background: `linear-gradient(to right, rgba(56, 189, 248, 0.9) 0%, rgba(56, 189, 248, 0.9) ${timelineProgressPercent}%, rgba(255, 255, 255, 0.2) ${timelineProgressPercent}%, rgba(255, 255, 255, 0.2) 100%)`,
                    }}
                  />

                  {firstFrame && latestFrame && (
                    <div className="mt-1 flex items-center justify-between text-[10px] text-white/50 tabular-nums">
                      <span>
                        {formatRadarFrameTime(
                          firstFrame.time,
                          activeCity.timezone
                        )}
                      </span>
                      <span>历史实况回放（每 650ms 步进）</span>
                      <span>
                        {formatRadarFrameTime(
                          latestFrame.time,
                          activeCity.timezone
                        )}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Divider */}
              <div className="h-px bg-white/12" />

              {/* Row 2: Radar Layer Opacity Slider + Mandatory Honesty / Free-Tier Notice */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex items-center gap-1.5 text-xs text-white/80">
                    <Layers className="h-3.5 w-3.5 text-sky-300" />
                    <span>雷达透明度</span>
                  </div>
                  <input
                    type="range"
                    min={MIN_OPACITY_PERCENT}
                    max={MAX_OPACITY_PERCENT}
                    step={1}
                    value={opacityPercent}
                    aria-label="雷达图层透明度"
                    onChange={(e) =>
                      handleOpacityPercentChange(Number(e.target.value))
                    }
                    className="weather-range w-32 cursor-pointer"
                    style={{
                      background: `linear-gradient(to right, rgba(56, 189, 248, 0.85) 0%, rgba(56, 189, 248, 0.85) ${opacityProgressPercent}%, rgba(255, 255, 255, 0.2) ${opacityProgressPercent}%, rgba(255, 255, 255, 0.2) 100%)`,
                    }}
                  />
                  <span className="w-9 text-right text-xs font-medium text-white/85 tabular-nums">
                    {opacityPercent}%
                  </span>
                </div>

                {/* Transparent Free-Tier Notice (never claims future forecast radar if hasNowcast === false) */}
                <div className="flex items-center gap-1.5 text-[11px] text-white/65">
                  <Info className="h-3.5 w-3.5 shrink-0 text-sky-300/80" />
                  <span>
                    {radarManifest?.hasNowcast
                      ? radarManifest.freeTierNotice ||
                        `数据来源：${attributionLabel} · 最高缩放级别 Z${effectiveMaxZoom}`
                      : radarManifest?.freeTierNotice ||
                        `仅提供过去约 2 小时历史雷达帧，不含未来预测雷达 · 免费版最高缩放级别 Z${effectiveMaxZoom}`}
                  </span>
                </div>
              </div>
            </div>
          </GlassCard>
        </>
      )}
    </div>
  );
}

export default RadarPage;
