import React, { useCallback, useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  Check,
  CheckCircle2,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Copy,
  Cpu,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  Monitor,
  Moon,
  Palette,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Sun,
  Sunrise,
  Sunset,
  Trash2,
  Wand2,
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
  DesktopTheme,
  NewWallpaperProfileInput,
  WallpaperConfigPatch,
  WallpaperProfile,
} from "@/types/v2";

type ThemeCategoryFilter = "all" | "weather" | "sunrise" | "sunset" | "night" | "custom";
type WallpaperFitMode = "fill" | "fit" | "center";

interface SceneOption {
  value: string;
  label: string;
  gradient: string;
}

const WALLPAPER_SCENE_OPTIONS: SceneOption[] = [
  {
    value: "any",
    label: "全部场景 (通用兜底)",
    gradient: "linear-gradient(135deg, #1d4ed8 0%, #0284c7 50%, #38bdf8 100%)",
  },
  {
    value: "clear",
    label: "晴朗",
    gradient: "linear-gradient(135deg, #114e9e 0%, #2b7de2 52%, #7bbdf8 100%)",
  },
  {
    value: "rain",
    label: "降雨",
    gradient: "linear-gradient(135deg, #1a2b42 0%, #2c435f 52%, #0f766e 100%)",
  },
  {
    value: "snow",
    label: "降雪",
    gradient: "linear-gradient(135deg, #334155 0%, #64748b 52%, #cbd5e1 100%)",
  },
  {
    value: "thunderstorm",
    label: "雷暴",
    gradient: "linear-gradient(135deg, #0f172a 0%, #312e81 52%, #4c1d95 100%)",
  },
  {
    value: "sunrise",
    label: "日出",
    gradient: "linear-gradient(135deg, #1c2b57 0%, #ae566d 50%, #f6ae6b 100%)",
  },
  {
    value: "sunset",
    label: "日落",
    gradient: "linear-gradient(135deg, #1a2249 0%, #8e3b61 50%, #f28949 100%)",
  },
  {
    value: "night",
    label: "夜间",
    gradient: "linear-gradient(135deg, #060d21 0%, #0f2046 52%, #312e81 100%)",
  },
  {
    value: "fog",
    label: "有雾",
    gradient: "linear-gradient(135deg, #475569 0%, #64748b 52%, #94a3b8 100%)",
  },
  {
    value: "cloudy",
    label: "多云 / 阴天",
    gradient: "linear-gradient(135deg, #354860 0%, #526780 52%, #8699ae 100%)",
  },
];

const FIT_MODE_OPTIONS: Array<{ value: WallpaperFitMode; label: string }> = [
  { value: "fill", label: "填充" },
  { value: "fit", label: "适应" },
  { value: "center", label: "居中" },
];

const CATEGORY_FILTER_OPTIONS: Array<{ value: ThemeCategoryFilter; label: string }> = [
  { value: "all", label: "全部主题" },
  { value: "weather", label: "天气" },
  { value: "sunrise", label: "日出" },
  { value: "sunset", label: "日落" },
  { value: "night", label: "夜间" },
];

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

function formatSolarClock(raw?: string | null): string {
  if (!raw) return "--:--";
  const trimmed = raw.trim();
  if (!trimmed) return "--:--";

  let timePart = trimmed;
  const tIndex = trimmed.search(/[Tt]/);
  if (tIndex !== -1) {
    timePart = trimmed.slice(tIndex + 1);
  } else if (trimmed.includes(" ")) {
    const pieces = trimmed.split(" ");
    timePart = pieces[pieces.length - 1] ?? trimmed;
  }

  const clockOnly = timePart.split(/[Zz+-]/)[0]?.trim() ?? timePart;
  const [hourStr, minStr] = clockOnly.split(":");
  const hour = Number(hourStr);
  const minute = Number(minStr);
  if (
    Number.isInteger(hour) &&
    Number.isInteger(minute) &&
    hour >= 0 &&
    hour <= 23 &&
    minute >= 0 &&
    minute <= 59
  ) {
    return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  }
  return trimmed;
}

function getSolarPhaseMeta(phase: string): {
  label: string;
  tone: "default" | "info" | "success" | "warning" | "danger";
  Icon: React.ComponentType<{ className?: string }>;
} {
  switch (phase.toLowerCase()) {
    case "sunrise":
      return { label: "日出", tone: "warning", Icon: Sunrise };
    case "day":
      return { label: "白天", tone: "info", Icon: Sun };
    case "sunset":
      return { label: "日落", tone: "danger", Icon: Sunset };
    case "night":
      return { label: "夜间", tone: "default", Icon: Moon };
    default:
      return { label: "白天", tone: "info", Icon: Sun };
  }
}

function getSceneLabel(scene: string): string {
  switch (scene.toLowerCase()) {
    case "any":
      return "全部场景";
    case "clear":
      return "晴朗";
    case "partly-cloudy":
    case "partly_cloudy":
      return "局部多云";
    case "cloudy":
    case "overcast":
      return "阴天 / 多云";
    case "fog":
    case "mist":
      return "有雾";
    case "rain":
    case "drizzle":
    case "showers":
      return "降雨";
    case "snow":
    case "sleet":
      return "降雪";
    case "thunderstorm":
    case "storm":
      return "雷暴";
    case "sunrise":
      return "日出";
    case "sunset":
      return "日落";
    case "night":
      return "夜间";
    default:
      return scene || "默认";
  }
}

function getSceneIcon(scene: string): React.ComponentType<{ className?: string }> {
  switch (scene.toLowerCase()) {
    case "clear":
      return Sun;
    case "partly-cloudy":
    case "partly_cloudy":
      return CloudSun;
    case "cloudy":
    case "overcast":
      return Cloud;
    case "fog":
    case "mist":
      return CloudFog;
    case "rain":
    case "drizzle":
    case "showers":
      return CloudRain;
    case "snow":
    case "sleet":
      return CloudSnow;
    case "thunderstorm":
    case "storm":
      return CloudLightning;
    case "sunrise":
      return Sunrise;
    case "sunset":
      return Sunset;
    case "night":
      return Moon;
    default:
      return Sparkles;
  }
}

function getSceneGradient(scene: string): string {
  const normalized = scene.toLowerCase();
  if (normalized === "partly-cloudy" || normalized === "partly_cloudy") {
    return "linear-gradient(135deg, #1d4f8e 0%, #3b77b8 52%, #8ebbe2 100%)";
  }
  const found = WALLPAPER_SCENE_OPTIONS.find((item) => item.value === normalized);
  return found?.gradient ?? WALLPAPER_SCENE_OPTIONS[0].gradient;
}

function getCategoryLabel(category: string): string {
  switch (category.toLowerCase()) {
    case "weather":
      return "天气";
    case "sunrise":
      return "日出";
    case "sunset":
      return "日落";
    case "night":
      return "夜间";
    case "custom":
      return "自定义";
    default:
      return category || "氛围";
  }
}

function getAnimationIntensityLabel(intensity: string): string {
  switch (intensity.toLowerCase()) {
    case "off":
      return "静态";
    case "low":
      return "轻柔动效";
    case "normal":
      return "标准动效";
    default:
      return intensity;
  }
}

function getFitModeLabel(fitMode: string): string {
  switch (fitMode.toLowerCase()) {
    case "fill":
      return "填充";
    case "fit":
      return "适应";
    case "center":
      return "居中";
    case "stretch":
      return "拉伸";
    default:
      return fitMode || "填充";
  }
}

function formatLastSceneKey(key?: string | null): string {
  if (!key) return "尚未应用";
  const [scene, phase] = key.split("_");
  if (!phase) return getSceneLabel(scene ?? key);
  return `${getSceneLabel(scene ?? "")} · ${getSolarPhaseMeta(phase).label}`;
}

export function AmbientPage() {
  const isTauri = useWeatherStore((s) => s.isTauri);
  const settings = useWeatherStore((s) => s.settings);
  const cities = useWeatherStore((s) => s.cities);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const updateSettings = useWeatherStore((s) => s.updateSettings);
  const showToast = useWeatherStore((s) => s.showToast);

  const ambientState = useV2Store((s) => s.ambientState);
  const ambientLoading = useV2Store((s) => s.ambientLoading);
  const wallpaperStatus = useV2Store((s) => s.wallpaperStatus);
  const wallpaperLoading = useV2Store((s) => s.wallpaperLoading);

  const loadAmbientState = useV2Store((s) => s.loadAmbientState);
  const selectTheme = useV2Store((s) => s.selectTheme);
  const toggleAutoTheme = useV2Store((s) => s.toggleAutoTheme);
  const loadWallpaperStatus = useV2Store((s) => s.loadWallpaperStatus);
  const applyDynamicWallpaper = useV2Store((s) => s.applyDynamicWallpaper);
  const pauseDynamicWallpaper = useV2Store((s) => s.pauseDynamicWallpaper);
  const restoreOriginalWallpaper = useV2Store((s) => s.restoreOriginalWallpaper);
  const updateWallpaperConfig = useV2Store((s) => s.updateWallpaperConfig);
  const addWallpaperProfile = useV2Store((s) => s.addWallpaperProfile);
  const deleteWallpaperProfile = useV2Store((s) => s.deleteWallpaperProfile);

  // Ambient section UI states
  const [ambientError, setAmbientError] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<ThemeCategoryFilter>("all");
  const [themeBusySlug, setThemeBusySlug] = useState<string | null>(null);
  const [autoThemeBusy, setAutoThemeBusy] = useState(false);
  const [lowPowerBusy, setLowPowerBusy] = useState(false);
  const [animBusy, setAnimBusy] = useState(false);

  // Wallpaper section UI states
  const [wallpaperError, setWallpaperError] = useState<string | null>(null);
  const [applyingWallpaper, setApplyingWallpaper] = useState(false);
  const [pausingWallpaper, setPausingWallpaper] = useState(false);
  const [restoringWallpaper, setRestoringWallpaper] = useState(false);
  const [configBusyKey, setConfigBusyKey] = useState<keyof WallpaperConfigPatch | null>(null);
  const [profileApplyBusyId, setProfileApplyBusyId] = useState<number | null>(null);
  const [profileDeleteBusyId, setProfileDeleteBusyId] = useState<number | null>(null);
  const [copiedOriginalPath, setCopiedOriginalPath] = useState(false);

  // Add Custom Wallpaper Profile form state
  const [profileName, setProfileName] = useState("");
  const [profileScene, setProfileScene] = useState("clear");
  const [profileMode, setProfileMode] = useState<"procedural_weather" | "custom_image">(
    "procedural_weather"
  );
  const [profileImagePath, setProfileImagePath] = useState("");
  const [profileFitMode, setProfileFitMode] = useState<WallpaperFitMode>("fill");
  const [submittingProfile, setSubmittingProfile] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const activeCity = useMemo(
    () => cities.find((c) => c.id === activeCityId) ?? null,
    [cities, activeCityId]
  );

  useEffect(() => {
    void loadAmbientState(activeCityId);
  }, [activeCityId, loadAmbientState]);

  useEffect(() => {
    void loadWallpaperStatus();
  }, [loadWallpaperStatus]);

  const handleRefreshAll = useCallback(async () => {
    setAmbientError(null);
    setWallpaperError(null);
    await Promise.all([loadAmbientState(activeCityId), loadWallpaperStatus()]);
  }, [activeCityId, loadAmbientState, loadWallpaperStatus]);

  const handleToggleAutoTheme = async (next: boolean) => {
    setAutoThemeBusy(true);
    setAmbientError(null);
    try {
      await toggleAutoTheme(next, activeCityId);
      showToast(
        next ? "已开启天气与日出日落自动氛围主题" : "已关闭自动氛围切换，保持当前主题",
        "success"
      );
    } catch (err) {
      const msg = extractError(err);
      setAmbientError(msg);
      showToast(`切换自动主题失败：${msg}`, "error");
    } finally {
      setAutoThemeBusy(false);
    }
  };

  const handleToggleLowPower = async (next: boolean) => {
    setLowPowerBusy(true);
    setAmbientError(null);
    try {
      await updateSettings({ lowPowerMode: next });
      await loadAmbientState(activeCityId);
      showToast(
        next ? "已开启低功耗模式，氛围动效强度已自动降低" : "已关闭低功耗模式，恢复完整氛围动效",
        "success"
      );
    } catch (err) {
      const msg = extractError(err);
      setAmbientError(msg);
      showToast(`切换低功耗模式失败：${msg}`, "error");
    } finally {
      setLowPowerBusy(false);
    }
  };

  const handleToggleAnimations = async (next: boolean) => {
    setAnimBusy(true);
    try {
      await updateSettings({ animationsEnabled: next });
      showToast(
        next ? "已开启实时动态天气动画" : "已关闭动态天气动画，使用静谧渐变背景",
        "info"
      );
    } catch (err) {
      showToast(`切换动态天气动画失败：${extractError(err)}`, "error");
    } finally {
      setAnimBusy(false);
    }
  };

  const handleSelectTheme = async (theme: DesktopTheme) => {
    setThemeBusySlug(theme.slug);
    setAmbientError(null);
    try {
      await selectTheme(theme.slug, false);
      showToast(`已应用氛围主题「${theme.name}」`, "success");
    } catch (err) {
      const msg = extractError(err);
      setAmbientError(msg);
      showToast(`应用主题失败：${msg}`, "error");
    } finally {
      setThemeBusySlug(null);
    }
  };

  const handleApplyWallpaper = async (profile?: WallpaperProfile) => {
    setWallpaperError(null);
    if (profile) {
      setProfileApplyBusyId(profile.id);
    } else {
      setApplyingWallpaper(true);
    }

    try {
      const result = profile
        ? await applyDynamicWallpaper(activeCityId, profile.id)
        : await applyDynamicWallpaper(activeCityId);
      if (result) {
        showToast(
          profile
            ? `已应用壁纸方案「${profile.name}」`
            : "已根据当前实况天气应用桌面动态壁纸",
          "success"
        );
      } else if (!isTauri) {
        showToast("动态壁纸引擎仅在 Windows 桌面客户端生效", "warning");
      } else {
        const msg = profile
          ? `应用壁纸方案「${profile.name}」失败，请检查自定义图片路径是否存在`
          : "应用动态壁纸失败，请稍后重试";
        setWallpaperError(msg);
        showToast(msg, "error");
      }
    } catch (err) {
      const msg = extractError(err);
      setWallpaperError(msg);
      showToast(`应用动态壁纸失败：${msg}`, "error");
    } finally {
      setApplyingWallpaper(false);
      setProfileApplyBusyId(null);
    }
  };

  const handleTogglePauseWallpaper = async () => {
    if (!wallpaperStatus) return;
    const nextPaused = !wallpaperStatus.paused;
    setPausingWallpaper(true);
    setWallpaperError(null);
    try {
      await pauseDynamicWallpaper(nextPaused);
      showToast(
        nextPaused ? "已暂停自动壁纸切换" : "已恢复动态壁纸切换",
        "info"
      );
    } catch (err) {
      const msg = extractError(err);
      setWallpaperError(msg);
      showToast(`更新壁纸暂停状态失败：${msg}`, "error");
    } finally {
      setPausingWallpaper(false);
    }
  };

  const handleRestoreOriginalWallpaper = async () => {
    setRestoringWallpaper(true);
    setWallpaperError(null);
    try {
      await restoreOriginalWallpaper();
      showToast("已恢复您启用前的原始桌面壁纸", "success");
    } catch (err) {
      const msg = extractError(err);
      setWallpaperError(msg);
      showToast(`恢复原始壁纸失败：${msg}`, "error");
    } finally {
      setRestoringWallpaper(false);
    }
  };

  const handleUpdateWallpaperConfig = async (
    key: keyof WallpaperConfigPatch,
    value: boolean
  ) => {
    setConfigBusyKey(key);
    setWallpaperError(null);
    try {
      await updateWallpaperConfig({ [key]: value });
    } catch (err) {
      const msg = extractError(err);
      setWallpaperError(msg);
      showToast(`保存壁纸配置失败：${msg}`, "error");
    } finally {
      setConfigBusyKey(null);
    }
  };

  const handleCopyOriginalPath = async (path: string) => {
    try {
      await navigator.clipboard.writeText(path);
      setCopiedOriginalPath(true);
      window.setTimeout(() => setCopiedOriginalPath(false), 2000);
    } catch {
      showToast("复制路径失败，请手动选择复制", "warning");
    }
  };

  const handleDeleteProfile = async (profile: WallpaperProfile) => {
    if (profile.isBuiltin) return;
    setProfileDeleteBusyId(profile.id);
    setWallpaperError(null);
    try {
      await deleteWallpaperProfile(profile.id);
      showToast(`已删除自定义壁纸方案「${profile.name}」`, "info");
    } catch (err) {
      const msg = extractError(err);
      setWallpaperError(msg);
      showToast(`删除壁纸方案失败：${msg}`, "error");
    } finally {
      setProfileDeleteBusyId(null);
    }
  };

  const handleAddProfile = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);
    setWallpaperError(null);

    const trimmedName = profileName.trim();
    if (!trimmedName) {
      setFormError("请输入壁纸方案名称");
      return;
    }

    const trimmedImagePath = profileImagePath.trim();
    if (profileMode === "custom_image" && !trimmedImagePath) {
      setFormError("自定义图片模式请填写本地图片文件完整路径");
      return;
    }

    const payload: NewWallpaperProfileInput = {
      name: trimmedName,
      mode: profileMode,
      weatherScene: profileScene,
      imagePath: profileMode === "custom_image" ? trimmedImagePath : null,
      fitMode: profileFitMode,
    };

    setSubmittingProfile(true);
    try {
      await addWallpaperProfile(payload);
      setProfileName("");
      setProfileImagePath("");
      setProfileScene("clear");
      setProfileMode("procedural_weather");
      setProfileFitMode("fill");
      showToast(`已添加壁纸方案「${trimmedName}」`, "success");
    } catch (err) {
      const msg = extractError(err);
      setFormError(msg);
      showToast(`添加壁纸方案失败：${msg}`, "error");
    } finally {
      setSubmittingProfile(false);
    }
  };

  const filteredThemes = useMemo(() => {
    if (!ambientState) return [];
    if (categoryFilter === "all") return ambientState.themes;
    return ambientState.themes.filter(
      (t) => t.category.toLowerCase() === categoryFilter
    );
  }, [ambientState, categoryFilter]);

  const hasCustomThemes = useMemo(
    () => Boolean(ambientState?.themes.some((t) => t.category.toLowerCase() === "custom")),
    [ambientState]
  );

  const profileCounts = useMemo(() => {
    const list = wallpaperStatus?.profiles ?? [];
    const builtin = list.filter((p) => p.isBuiltin).length;
    return {
      total: list.length,
      builtin,
      custom: list.length - builtin,
    };
  }, [wallpaperStatus]);

  const solarPhaseMeta = ambientState
    ? getSolarPhaseMeta(ambientState.currentTimePhase)
    : null;
  const DetectedSceneIcon = ambientState
    ? getSceneIcon(ambientState.currentScene)
    : Sparkles;

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-10">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-white/96">
              天气氛围与动态壁纸
            </h1>
            {activeCity && (
              <GlassBadge tone="info">
                {activeCity.localName || activeCity.name}
              </GlassBadge>
            )}
          </div>
          <p className="text-xs text-white/62 leading-relaxed">
            实时感知当前城市天气与日出日落光影，自动切换界面氛围主题，并通过 Windows 原生接口安全驱动桌面动态壁纸
          </p>
        </div>

        <GlassButton
          size="sm"
          variant="default"
          loading={ambientLoading || wallpaperLoading}
          onClick={() => void handleRefreshAll()}
        >
          {!(ambientLoading || wallpaperLoading) && (
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>刷新状态</span>
        </GlassButton>
      </div>

      {/* ===================================================================== */}
      {/* Section 1: Weather Ambient 天气感知主题                                */}
      {/* ===================================================================== */}
      <section aria-labelledby="ambient-theme-heading" className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-sky-400/18 border border-sky-300/30 flex items-center justify-center shrink-0">
              <Palette className="w-4 h-4 text-sky-200" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="ambient-theme-heading"
                className="text-base font-semibold tracking-tight text-white/96"
              >
                Weather Ambient · 天气感知主题
              </h2>
              <p className="text-xs text-white/58">
                依据天气现象与太阳高度自动演化界面渐变、磨砂质感与粒子动效强度
              </p>
            </div>
          </div>

          {ambientState && (
            <GlassBadge tone={ambientState.autoThemeEnabled ? "success" : "default"}>
              {ambientState.autoThemeEnabled ? "自动感知中" : "手动锁定主题"}
            </GlassBadge>
          )}
        </div>

        {ambientError && (
          <ErrorState
            compact
            title="天气氛围主题操作异常"
            message={ambientError}
            onRetry={() => {
              setAmbientError(null);
              void loadAmbientState(activeCityId);
            }}
          />
        )}

        {ambientLoading && !ambientState ? (
          <LoadingState message="正在读取实时天气氛围与日出日落相位..." />
        ) : !ambientState ? (
          <EmptyState
            title={isTauri ? "暂未获取到天气氛围状态" : "天气氛围引擎需要桌面客户端环境"}
            description={
              isTauri
                ? "请检查当前城市天气数据是否已加载，或点击下方按钮重新获取。"
                : "请在 Windows 桌面端打开 Weather 以启用实况天气感知主题与日出日落相位同步。"
            }
            action={
              <GlassButton
                size="sm"
                variant="primary"
                onClick={() => void loadAmbientState(activeCityId)}
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>重新加载氛围状态</span>
              </GlassButton>
            }
          />
        ) : (
          <div className="space-y-4">
            {/* Live Status Header Card */}
            <div className="glass-card-elevated relative overflow-hidden p-5">
              {/* Active theme atmospheric gradient glow backdrop */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 opacity-45"
                style={{ background: ambientState.activeTheme.gradientCss }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-br from-slate-950/65 via-slate-950/50 to-slate-950/75"
              />

              <div className="relative z-10 space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="space-y-2 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {solarPhaseMeta && (
                        <GlassBadge tone={solarPhaseMeta.tone}>
                          <solarPhaseMeta.Icon className="w-3 h-3" aria-hidden="true" />
                          <span>当前太阳相位：{solarPhaseMeta.label}</span>
                        </GlassBadge>
                      )}
                      <GlassBadge tone="info">
                        <DetectedSceneIcon className="w-3 h-3" aria-hidden="true" />
                        <span>实况场景：{getSceneLabel(ambientState.currentScene)}</span>
                      </GlassBadge>
                      <GlassBadge tone="default">
                        <Wand2 className="w-3 h-3" aria-hidden="true" />
                        <span>
                          动效强度：{getAnimationIntensityLabel(ambientState.activeTheme.animationIntensity)}
                        </span>
                      </GlassBadge>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <span
                        className="w-4 h-4 rounded-full border border-white/50 shadow-sm shrink-0"
                        style={{ background: ambientState.activeTheme.gradientCss }}
                        aria-hidden="true"
                      />
                      <div className="text-lg font-semibold tracking-tight text-white">
                        {ambientState.activeTheme.name}
                      </div>
                      <span className="text-[11px] text-white/60">
                        ({getCategoryLabel(ambientState.activeTheme.category)})
                      </span>
                    </div>
                  </div>

                  {/* Sunrise / Sunset Telemetry Chips */}
                  <div className="flex items-center gap-2.5 shrink-0">
                    <div className="rounded-2xl border border-white/16 bg-black/25 px-3.5 py-2 backdrop-blur-md">
                      <div className="flex items-center gap-1.5 text-[11px] text-amber-200/90">
                        <Sunrise className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>今日日出</span>
                      </div>
                      <div className="mt-0.5 text-sm font-semibold text-white tabular-nums">
                        {formatSolarClock(ambientState.sunriseAt)}
                      </div>
                    </div>

                    <div className="rounded-2xl border border-white/16 bg-black/25 px-3.5 py-2 backdrop-blur-md">
                      <div className="flex items-center gap-1.5 text-[11px] text-rose-200/90">
                        <Sunset className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>今日日落</span>
                      </div>
                      <div className="mt-0.5 text-sm font-semibold text-white tabular-nums">
                        {formatSolarClock(ambientState.sunsetAt)}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Resolved Reason Strip */}
                <div className="flex items-start gap-2 rounded-xl border border-white/14 bg-white/[0.08] px-3.5 py-2.5 text-xs text-white/88 leading-relaxed">
                  <Sparkles className="w-3.5 h-3.5 text-sky-300 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{ambientState.resolvedReason}</span>
                </div>
              </div>
            </div>

            {/* Ambient Controls Card */}
            <GlassCard
              title="氛围与性能控制"
              subtitle="自动切换、省电降帧与动态天气粒子总开关"
              icon={<Cpu className="w-3.5 h-3.5 text-sky-300" aria-hidden="true" />}
              className="p-5"
            >
              <div className="divide-y divide-white/10">
                <div className="py-3 first:pt-0.5 last:pb-0.5">
                  <GlassToggle
                    checked={ambientState.autoThemeEnabled}
                    disabled={autoThemeBusy}
                    onChange={(next) => void handleToggleAutoTheme(next)}
                    label="自动根据天气与日出日落切换主题"
                    description="检测到降雨、降雪、雷暴或进入日出/日落前后 45 分钟与夜间时段时，自动切换最契合的视觉氛围"
                  />
                </div>

                <div className="py-3 first:pt-0.5 last:pb-0.5">
                  <GlassToggle
                    checked={settings.lowPowerMode}
                    disabled={lowPowerBusy}
                    onChange={(next) => void handleToggleLowPower(next)}
                    label="低功耗模式"
                    description="全局同步降低天气氛围动效与粒子渲染频率，显著节省笔记本电量与 GPU 占用"
                  />
                </div>

                <div className="py-3 first:pt-0.5 last:pb-0.5">
                  <GlassToggle
                    checked={settings.animationsEnabled}
                    disabled={animBusy}
                    onChange={(next) => void handleToggleAnimations(next)}
                    label="动态天气动画"
                    description={
                      settings.reduceMotion
                        ? "在界面背景中渲染晴光、云雾、雨雪等动态天气效果（当前已开启「减少动态效果」，动效将保持精简）"
                        : "在界面背景中渲染晴光、云雾、雨雪与夜空星光等实时天气动画效果"
                    }
                  />
                </div>
              </div>
            </GlassCard>

            {/* Visual Theme Gallery */}
            <GlassCard
              title="视觉主题画廊"
              subtitle={`共 ${ambientState.themes.length} 套天气与光影氛围主题 · 点击即可一键应用`}
              icon={<Layers className="w-3.5 h-3.5 text-sky-300" aria-hidden="true" />}
              action={
                <div className="flex flex-wrap items-center gap-1">
                  {CATEGORY_FILTER_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setCategoryFilter(opt.value)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors ${
                        categoryFilter === opt.value
                          ? "bg-white/22 text-white border border-white/25"
                          : "bg-white/[0.06] text-white/65 hover:text-white hover:bg-white/12 border border-transparent"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                  {hasCustomThemes && (
                    <button
                      type="button"
                      onClick={() => setCategoryFilter("custom")}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors ${
                        categoryFilter === "custom"
                          ? "bg-white/22 text-white border border-white/25"
                          : "bg-white/[0.06] text-white/65 hover:text-white hover:bg-white/12 border border-transparent"
                      }`}
                    >
                      自定义
                    </button>
                  )}
                </div>
              }
              className="p-5"
            >
              {filteredThemes.length === 0 ? (
                <EmptyState
                  title="当前分类下暂无主题"
                  description="切换为「全部主题」即可浏览所有内置天气、日出、日落与夜间主题。"
                  action={
                    categoryFilter !== "all" ? (
                      <GlassButton
                        size="sm"
                        variant="default"
                        onClick={() => setCategoryFilter("all")}
                      >
                        查看全部主题
                      </GlassButton>
                    ) : undefined
                  }
                />
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {filteredThemes.map((theme) => {
                    const isActive =
                      theme.isActive || theme.slug === ambientState.activeTheme.slug;
                    const isManuallyLocked = isActive && !ambientState.autoThemeEnabled;
                    const isBusy = themeBusySlug === theme.slug;
                    const ThemeSceneIcon = getSceneIcon(theme.triggerScene);

                    return (
                      <motion.div
                        key={theme.slug}
                        layout={!settings.reduceMotion}
                        transition={{ duration: settings.reduceMotion ? 0.01 : 0.18 }}
                        className={[
                          "group relative flex flex-col overflow-hidden rounded-2xl border bg-slate-950/35 backdrop-blur-md transition-all duration-200",
                          isActive
                            ? "border-sky-300/75 ring-2 ring-sky-300/80 shadow-[0_10px_28px_rgba(56,189,248,0.24)]"
                            : "border-white/14 hover:border-white/30 hover:bg-slate-950/45",
                        ].join(" ")}
                      >
                        {/* Rich Gradient Preview Canvas */}
                        <div
                          className="relative h-28 w-full overflow-hidden p-3 flex flex-col justify-between"
                          style={{ background: theme.gradientCss }}
                        >
                          {/* Subtle luminous accent orb */}
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute -right-5 -top-5 h-20 w-20 rounded-full opacity-55 blur-xl"
                            style={{ backgroundColor: theme.accentColor }}
                          />
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/45 to-transparent"
                          />

                          {/* Top row: Category badge & Active Checkmark Ring */}
                          <div className="relative z-10 flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1 rounded-full border border-white/25 bg-black/28 px-2 py-0.5 text-[10px] font-medium text-white/95 backdrop-blur-md">
                              {getCategoryLabel(theme.category)}
                            </span>

                            {isActive ? (
                              <span
                                title="当前生效主题"
                                className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-400 text-slate-950 ring-2 ring-white/90 shadow-md"
                              >
                                <Check className="w-3.5 h-3.5 stroke-[2.75]" aria-hidden="true" />
                              </span>
                            ) : (
                              <span
                                aria-hidden="true"
                                className="h-3.5 w-3.5 rounded-full border border-white/60 shadow-sm"
                                style={{ backgroundColor: theme.accentColor }}
                              />
                            )}
                          </div>

                          {/* Bottom row inside gradient: Scene & Phase mini-pill */}
                          <div className="relative z-10 flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-black/32 px-2 py-0.5 text-[10px] text-white/90 backdrop-blur-md">
                              <ThemeSceneIcon className="w-3 h-3" aria-hidden="true" />
                              <span>{getSceneLabel(theme.triggerScene)}</span>
                              <span className="text-white/45">·</span>
                              <span>
                                {theme.timePhase === "any"
                                  ? "全时段"
                                  : getSolarPhaseMeta(theme.timePhase).label}
                              </span>
                            </span>

                            {isActive && ambientState.autoThemeEnabled && (
                              <span className="rounded-full bg-sky-400/30 border border-sky-200/45 px-2 py-0.5 text-[10px] font-medium text-sky-50 backdrop-blur-md">
                                自动匹配
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Card Details & One-Click Apply Action */}
                        <div className="flex flex-1 flex-col justify-between gap-3 p-3.5">
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <h3 className="truncate text-sm font-semibold text-white/95">
                                {theme.name}
                              </h3>
                              <span className="shrink-0 text-[10px] text-white/55">
                                {theme.isBuiltin ? "内置" : "自定义"}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 text-[11px] text-white/58">
                              <span>
                                透明度 {Math.round(theme.surfaceOpacity * 100)}%
                              </span>
                              <span className="text-white/30">•</span>
                              <span>
                                {getAnimationIntensityLabel(theme.animationIntensity)}
                              </span>
                            </div>
                          </div>

                          <GlassButton
                            size="sm"
                            variant={isManuallyLocked ? "default" : isActive ? "default" : "primary"}
                            loading={isBusy}
                            disabled={isManuallyLocked}
                            onClick={() => void handleSelectTheme(theme)}
                            className="w-full"
                          >
                            {isManuallyLocked ? (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" aria-hidden="true" />
                                <span>已应用主题</span>
                              </>
                            ) : (
                              <span>应用主题</span>
                            )}
                          </GlassButton>
                        </div>
                      </motion.div>
                    );
                  })}
                </div>
              )}
            </GlassCard>
          </div>
        )}
      </section>

      {/* ===================================================================== */}
      {/* Section 2: Dynamic Wallpaper Windows 动态壁纸引擎                       */}
      {/* ===================================================================== */}
      <section aria-labelledby="dynamic-wallpaper-heading" className="space-y-4 pt-1">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-400/18 border border-emerald-300/30 flex items-center justify-center shrink-0">
              <Monitor className="w-4 h-4 text-emerald-200" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="dynamic-wallpaper-heading"
                className="text-base font-semibold tracking-tight text-white/96"
              >
                Dynamic Wallpaper · Windows 动态壁纸引擎
              </h2>
              <p className="text-xs text-white/58">
                使用 Windows 原生壁纸 API 驱动实时气象桌面壁纸，安全隔离且支持一键与退出恢复
              </p>
            </div>
          </div>

          {wallpaperStatus && (
            <GlassBadge
              tone={
                !wallpaperStatus.active
                  ? "default"
                  : wallpaperStatus.paused
                    ? "warning"
                    : "success"
              }
            >
              {!wallpaperStatus.active
                ? "未启用"
                : wallpaperStatus.paused
                  ? "已暂停切换"
                  : "动态壁纸运行中"}
            </GlassBadge>
          )}
        </div>

        {wallpaperError && (
          <ErrorState
            compact
            title="动态壁纸引擎操作失败"
            message={wallpaperError}
            onRetry={() => {
              setWallpaperError(null);
              void loadWallpaperStatus();
            }}
          />
        )}

        {wallpaperLoading && !wallpaperStatus ? (
          <LoadingState message="正在读取 Windows 动态壁纸引擎状态与方案列表..." />
        ) : !wallpaperStatus ? (
          <EmptyState
            title={isTauri ? "暂未获取到动态壁纸引擎状态" : "Windows 动态壁纸引擎仅在桌面客户端可用"}
            description={
              isTauri
                ? "请点击重新加载以同步当前显示器与壁纸方案信息。"
                : "在 Windows 桌面客户端运行 Weather 后，可安全调用 SystemParametersInfoW 切换实时气象壁纸并在退出时自动还原。"
            }
            action={
              <GlassButton
                size="sm"
                variant="primary"
                onClick={() => void loadWallpaperStatus()}
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>重新加载壁纸状态</span>
              </GlassButton>
            }
          />
        ) : (
          <div className="space-y-4">
            {/* Safety & Architecture Banner */}
            <GlassCard elevated className="p-5 space-y-4 border-emerald-300/22">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                <div className="space-y-2.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <GlassBadge tone="success">
                      <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>已记录原始壁纸，绝不覆盖原文件，退出自动恢复</span>
                    </GlassBadge>
                    <GlassBadge tone="info">
                      <Monitor className="w-3 h-3" aria-hidden="true" />
                      <span>已连接 {wallpaperStatus.monitorCount} 台显示器</span>
                    </GlassBadge>
                    {wallpaperStatus.lastSceneKey && (
                      <GlassBadge tone="default">
                        <Sparkles className="w-3 h-3" aria-hidden="true" />
                        <span>当前壁纸场景：{formatLastSceneKey(wallpaperStatus.lastSceneKey)}</span>
                      </GlassBadge>
                    )}
                  </div>

                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-white/60">
                      <span className="uppercase tracking-wider">渲染架构与安全策略</span>
                      <span className="rounded-md border border-white/14 bg-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] text-sky-200/90">
                        SystemParametersInfoW · 独立运行引擎
                      </span>
                    </div>
                    <p className="text-xs text-white/88 leading-relaxed">
                      {wallpaperStatus.renderStrategy ||
                        "Windows 原生 SystemParametersInfoW + 独立运行引擎"}
                    </p>
                  </div>
                </div>
              </div>

              {/* Captured Original Wallpaper Path & Current Applied Path */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-emerald-300/20 bg-emerald-500/[0.08] px-3.5 py-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-emerald-200/95">
                      原始壁纸备份记录
                    </span>
                    {wallpaperStatus.originalWallpaperPath && (
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyOriginalPath(
                            wallpaperStatus.originalWallpaperPath ?? ""
                          )
                        }
                        className="inline-flex items-center gap-1 text-[11px] text-emerald-200/80 hover:text-emerald-100 transition-colors"
                      >
                        {copiedOriginalPath ? (
                          <>
                            <Check className="w-3 h-3" aria-hidden="true" />
                            <span>已复制</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" aria-hidden="true" />
                            <span>复制路径</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                  <div
                    className="truncate font-mono text-[11px] text-white/82"
                    title={
                      wallpaperStatus.originalWallpaperPath ??
                      "首次启用动态壁纸时自动捕获当前 Windows 原始壁纸路径"
                    }
                  >
                    {wallpaperStatus.originalWallpaperPath
                      ? wallpaperStatus.originalWallpaperPath
                      : "待首次启用时自动捕获（绝不覆盖或修改原始文件）"}
                  </div>
                </div>

                <div className="rounded-xl border border-white/12 bg-black/22 px-3.5 py-2.5 space-y-1">
                  <div className="text-[11px] font-medium text-white/65">
                    当前应用壁纸输出
                  </div>
                  <div
                    className="truncate font-mono text-[11px] text-white/78"
                    title={wallpaperStatus.currentAppliedPath ?? "当前未应用动态壁纸"}
                  >
                    {wallpaperStatus.currentAppliedPath
                      ? wallpaperStatus.currentAppliedPath
                      : "尚未应用动态壁纸"}
                  </div>
                </div>
              </div>

              {/* Action Controls Bar */}
              <div className="flex flex-wrap items-center gap-2.5 pt-1 border-t border-white/12">
                <GlassButton
                  variant="primary"
                  size="md"
                  loading={applyingWallpaper}
                  disabled={restoringWallpaper}
                  onClick={() => void handleApplyWallpaper()}
                >
                  {!applyingWallpaper && (
                    <Sparkles className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>启用 / 立即应用天气壁纸</span>
                </GlassButton>

                <GlassButton
                  variant="default"
                  size="md"
                  loading={pausingWallpaper}
                  disabled={!wallpaperStatus.active && !wallpaperStatus.paused}
                  title={
                    !wallpaperStatus.active && !wallpaperStatus.paused
                      ? "请先启用动态壁纸后再暂停或恢复"
                      : undefined
                  }
                  onClick={() => void handleTogglePauseWallpaper()}
                >
                  {!pausingWallpaper &&
                    (wallpaperStatus.paused ? (
                      <Play className="w-3.5 h-3.5 text-emerald-300" aria-hidden="true" />
                    ) : (
                      <Pause className="w-3.5 h-3.5 text-amber-200" aria-hidden="true" />
                    ))}
                  <span>
                    {wallpaperStatus.paused ? "恢复壁纸切换" : "暂停壁纸切换"}
                  </span>
                </GlassButton>

                <GlassButton
                  variant="danger"
                  size="md"
                  loading={restoringWallpaper}
                  disabled={
                    !wallpaperStatus.active &&
                    !wallpaperStatus.currentAppliedPath &&
                    !wallpaperStatus.originalWallpaperPath
                  }
                  title={
                    !wallpaperStatus.active &&
                    !wallpaperStatus.currentAppliedPath &&
                    !wallpaperStatus.originalWallpaperPath
                      ? "当前尚未替换原始桌面壁纸"
                      : undefined
                  }
                  onClick={() => void handleRestoreOriginalWallpaper()}
                >
                  {!restoringWallpaper && (
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>立即恢复原始壁纸</span>
                </GlassButton>
              </div>
            </GlassCard>

            {/* Wallpaper Configuration Toggles */}
            <GlassCard
              title="壁纸运行偏好设置"
              subtitle="控制自动切换触发时机、渲染分辨率与退出还原行为"
              icon={<Wand2 className="w-3.5 h-3.5 text-emerald-300" aria-hidden="true" />}
              className="p-5"
            >
              <div className="divide-y divide-white/10">
                <div className="py-3 first:pt-0.5 last:pb-0.5">
                  <GlassToggle
                    checked={wallpaperStatus.autoSwitch}
                    disabled={configBusyKey === "autoSwitch"}
                    onChange={(next) =>
                      void handleUpdateWallpaperConfig("autoSwitch", next)
                    }
                    label="天气变化时自动切换壁纸"
                    description="后台刷新天气且实况场景或昼夜相位变化时，自动渲染并同步更新 Windows 桌面壁纸"
                  />
                </div>

                <div className="py-3 first:pt-0.5 last:pb-0.5">
                  <GlassToggle
                    checked={wallpaperStatus.lowPower}
                    disabled={configBusyKey === "lowPower"}
                    onChange={(next) =>
                      void handleUpdateWallpaperConfig("lowPower", next)
                    }
                    label="低功耗壁纸渲染 (720p)"
                    description="使用 1280×720 轻量化渲染通道生成天气大气壁纸，缩短单次渲染耗时并降低内存与 CPU 占用"
                  />
                </div>

                <div className="py-3 first:pt-0.5 last:pb-0.5">
                  <GlassToggle
                    checked={wallpaperStatus.restoreOnExit}
                    disabled={configBusyKey === "restoreOnExit"}
                    onChange={(next) =>
                      void handleUpdateWallpaperConfig("restoreOnExit", next)
                    }
                    label="退出软件时恢复原始壁纸"
                    description="完全退出 Weather 客户端时自动还原您启用前的系统原始壁纸，无任何残留修改"
                  />
                </div>
              </div>
            </GlassCard>

            {/* Wallpaper Profiles Manager */}
            <GlassCard
              title="壁纸方案管理"
              subtitle={`共 ${profileCounts.total} 个方案（内置 ${profileCounts.builtin} 个 · 自定义 ${profileCounts.custom} 个）`}
              icon={<ImageIcon className="w-3.5 h-3.5 text-sky-300" aria-hidden="true" />}
              className="p-5 space-y-5"
            >
              {/* Profiles List */}
              {wallpaperStatus.profiles.length === 0 ? (
                <EmptyState
                  title="暂无可用壁纸方案"
                  description="你可以在下方表单创建一个新的程序化天气壁纸或本地自定义图片方案。"
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {wallpaperStatus.profiles.map((profile) => {
                    const isAppliedProfile =
                      wallpaperStatus.active &&
                      wallpaperStatus.activeProfileId === profile.id;
                    const isCustomImage = profile.mode === "custom_image";
                    const ProfileSceneIcon = getSceneIcon(profile.weatherScene);
                    const isApplyingThis = profileApplyBusyId === profile.id;
                    const isDeletingThis = profileDeleteBusyId === profile.id;

                    return (
                      <div
                        key={profile.id}
                        className={[
                          "flex flex-col justify-between gap-3 rounded-2xl border p-3.5 transition-all",
                          isAppliedProfile
                            ? "border-emerald-300/60 bg-emerald-500/[0.1] ring-1 ring-emerald-300/45"
                            : "border-white/14 bg-white/[0.06] hover:border-white/25 hover:bg-white/[0.09]",
                        ].join(" ")}
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          {/* Miniature Atmospheric Swatch */}
                          <div
                            className="relative h-14 w-20 shrink-0 overflow-hidden rounded-xl border border-white/20 flex items-center justify-center shadow-inner"
                            style={{ background: getSceneGradient(profile.weatherScene) }}
                          >
                            {isCustomImage ? (
                              <ImageIcon className="w-5 h-5 text-white/90 drop-shadow" aria-hidden="true" />
                            ) : (
                              <ProfileSceneIcon className="w-5 h-5 text-white/95 drop-shadow" aria-hidden="true" />
                            )}
                            {isAppliedProfile && (
                              <span className="absolute top-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-400 text-slate-950 shadow">
                                <Check className="w-2.5 h-2.5 stroke-[3]" aria-hidden="true" />
                              </span>
                            )}
                          </div>

                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <h3 className="truncate text-[13px] font-semibold text-white/95">
                                {profile.name}
                              </h3>
                              {isAppliedProfile && (
                                <GlassBadge tone="success" className="shrink-0 px-2 py-0">
                                  使用中
                                </GlassBadge>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <GlassBadge tone={profile.isBuiltin ? "default" : "info"}>
                                {profile.isBuiltin ? "内置" : "自定义"}
                              </GlassBadge>
                              <GlassBadge tone="default">
                                {getSceneLabel(profile.weatherScene)}
                              </GlassBadge>
                              <GlassBadge tone={isCustomImage ? "warning" : "success"}>
                                {isCustomImage ? "本地图片" : "实时天气渲染"}
                              </GlassBadge>
                              <span className="text-[10px] text-white/55">
                                适配：{getFitModeLabel(profile.fitMode)}
                              </span>
                            </div>

                            {profile.imagePath && (
                              <p
                                className="truncate font-mono text-[10px] text-white/58"
                                title={profile.imagePath}
                              >
                                {profile.imagePath}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-1 border-t border-white/10">
                          <GlassButton
                            size="sm"
                            variant={isAppliedProfile ? "default" : "primary"}
                            loading={isApplyingThis}
                            disabled={isDeletingThis}
                            onClick={() => void handleApplyWallpaper(profile)}
                          >
                            <span>{isAppliedProfile ? "重新应用" : "应用方案"}</span>
                          </GlassButton>

                          {!profile.isBuiltin && (
                            <GlassButton
                              size="sm"
                              variant="danger"
                              loading={isDeletingThis}
                              disabled={isApplyingThis}
                              title={`删除自定义方案「${profile.name}」`}
                              onClick={() => void handleDeleteProfile(profile)}
                            >
                              {!isDeletingThis && (
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              <span>删除</span>
                            </GlassButton>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Add Custom Wallpaper Profile Form */}
              <form
                onSubmit={(e) => void handleAddProfile(e)}
                className="rounded-2xl border border-white/16 bg-black/22 p-4 space-y-4"
              >
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
                  <div className="flex items-center gap-2">
                    <Plus className="w-4 h-4 text-sky-300" aria-hidden="true" />
                    <h3 className="text-sm font-semibold text-white/95">
                      添加自定义壁纸方案
                    </h3>
                  </div>
                  <span className="text-[11px] text-white/55">
                    自定义方案优先匹配同场景内置方案
                  </span>
                </div>

                {formError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-300/35 bg-rose-500/18 px-3 py-2 text-xs text-rose-100"
                  >
                    {formError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {/* Profile Name */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="wallpaper-profile-name"
                      className="block text-xs font-medium text-white/80"
                    >
                      方案名称
                    </label>
                    <input
                      id="wallpaper-profile-name"
                      type="text"
                      value={profileName}
                      onChange={(e) => {
                        setProfileName(e.target.value);
                        if (formError) setFormError(null);
                      }}
                      placeholder="例如：雨天深蓝桌面、落日摄影壁纸"
                      maxLength={60}
                      className="glass-input h-9 w-full px-3 text-xs"
                    />
                  </div>

                  {/* Weather Scene Selector */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="wallpaper-profile-scene"
                      className="block text-xs font-medium text-white/80"
                    >
                      对应天气 / 时段场景
                    </label>
                    <select
                      id="wallpaper-profile-scene"
                      value={profileScene}
                      onChange={(e) => setProfileScene(e.target.value)}
                      className="glass-input h-9 w-full px-3 text-xs cursor-pointer"
                    >
                      {WALLPAPER_SCENE_OPTIONS.map((opt) => (
                        <option
                          key={opt.value}
                          value={opt.value}
                          className="bg-slate-900 text-white"
                        >
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Mode Selector */}
                  <div className="space-y-1.5">
                    <span className="block text-xs font-medium text-white/80">
                      壁纸来源模式
                    </span>
                    <div className="inline-flex w-full p-0.5 rounded-xl bg-black/30 border border-white/14">
                      <button
                        type="button"
                        onClick={() => {
                          setProfileMode("procedural_weather");
                          if (formError) setFormError(null);
                        }}
                        className={`flex-1 py-1.5 px-2.5 rounded-[10px] text-xs font-medium transition-all ${
                          profileMode === "procedural_weather"
                            ? "bg-white/22 text-white shadow-sm"
                            : "text-white/62 hover:text-white"
                        }`}
                      >
                        实时气象渲染
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setProfileMode("custom_image");
                          if (formError) setFormError(null);
                        }}
                        className={`flex-1 py-1.5 px-2.5 rounded-[10px] text-xs font-medium transition-all ${
                          profileMode === "custom_image"
                            ? "bg-white/22 text-white shadow-sm"
                            : "text-white/62 hover:text-white"
                        }`}
                      >
                        自定义本地图片
                      </button>
                    </div>
                  </div>

                  {/* Fit Mode Selector */}
                  <div className="space-y-1.5">
                    <span className="block text-xs font-medium text-white/80">
                      桌面适配方式
                    </span>
                    <div className="inline-flex w-full p-0.5 rounded-xl bg-black/30 border border-white/14">
                      {FIT_MODE_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setProfileFitMode(opt.value)}
                          className={`flex-1 py-1.5 px-2 rounded-[10px] text-xs font-medium transition-all ${
                            profileFitMode === opt.value
                              ? "bg-white/22 text-white shadow-sm"
                              : "text-white/62 hover:text-white"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Local Image Path Input (only when custom_image mode selected) */}
                {profileMode === "custom_image" && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="wallpaper-profile-image-path"
                      className="flex items-center gap-1.5 text-xs font-medium text-white/80"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-amber-200" aria-hidden="true" />
                      <span>本地图片文件路径</span>
                    </label>
                    <input
                      id="wallpaper-profile-image-path"
                      type="text"
                      value={profileImagePath}
                      onChange={(e) => {
                        setProfileImagePath(e.target.value);
                        if (formError) setFormError(null);
                      }}
                      placeholder="例如：C:\Users\Pictures\weather_rain.png"
                      className="glass-input h-9 w-full px-3 font-mono text-xs"
                    />
                    <p className="text-[11px] text-white/55">
                      直接引用您指定的本地图片文件（支持 PNG / JPG / BMP），绝不修改或覆写原图。
                    </p>
                  </div>
                )}

                <div className="flex items-center justify-end pt-1">
                  <GlassButton
                    type="submit"
                    variant="primary"
                    size="sm"
                    loading={submittingProfile}
                  >
                    {!submittingProfile && (
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>添加壁纸方案</span>
                  </GlassButton>
                </div>
              </form>
            </GlassCard>
          </div>
        )}
      </section>
    </div>
  );
}

export default AmbientPage;
