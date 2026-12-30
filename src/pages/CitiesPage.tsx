import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudDownload,
  Globe,
  Loader2,
  LocateFixed,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { WeatherIcon } from "@/animations/WeatherIcon";
import {
  EmptyState,
  ErrorState,
  GlassBadge,
  GlassButton,
  GlassCard,
  LoadingState,
} from "@/components/GlassPrimitives";
import { weatherIpc } from "@/services/ipc";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type { City, CitySearchResult } from "@/types/weather";
import { formatTemperature, formatUpdatedTime } from "@/utils/units";
import { getWmoInfo } from "@/utils/wmo";

interface LocationFeedback {
  type: "success" | "denied" | "error";
  title: string;
  detail: string;
}

function getCityDisplayName(city: { name: string; localName?: string | null }): string {
  return city.localName?.trim() || city.name;
}

function formatRegionLine(
  displayName: string,
  admin1: string,
  country: string
): string {
  const parts: string[] = [];
  const trimmedAdmin = admin1.trim();
  const trimmedCountry = country.trim();
  if (
    trimmedAdmin &&
    trimmedAdmin.toLowerCase() !== displayName.trim().toLowerCase()
  ) {
    parts.push(trimmedAdmin);
  }
  if (trimmedCountry) {
    parts.push(trimmedCountry);
  }
  return parts.join(" · ") || "未知地区";
}

function formatCoordinates(lat: number, lon: number): string {
  const latDir = lat >= 0 ? "N" : "S";
  const lonDir = lon >= 0 ? "E" : "W";
  return `${Math.abs(lat).toFixed(2)}°${latDir}, ${Math.abs(lon).toFixed(2)}°${lonDir}`;
}

function formatPopulation(population?: number | null): string | null {
  if (!population || !Number.isFinite(population) || population <= 0) return null;
  if (population >= 10000) {
    return `约 ${(population / 10000).toFixed(population >= 100000 ? 0 : 1)} 万人`;
  }
  return `${population.toLocaleString("zh-CN")} 人`;
}

function getSearchResultKey(result: CitySearchResult): string {
  return `${result.name}|${result.countryCode}|${result.latitude.toFixed(3)}|${result.longitude.toFixed(3)}`;
}

function isCityAlreadyAdded(result: CitySearchResult, cities: City[]): boolean {
  return cities.some((city) => {
    const closeCoords =
      Math.abs(city.latitude - result.latitude) < 0.05 &&
      Math.abs(city.longitude - result.longitude) < 0.05;
    if (closeCoords) return true;

    return (
      city.name.trim().toLowerCase() === result.name.trim().toLowerCase() &&
      city.countryCode.trim().toLowerCase() ===
        result.countryCode.trim().toLowerCase() &&
      city.admin1.trim().toLowerCase() === result.admin1.trim().toLowerCase()
    );
  });
}

function extractErrorText(err: unknown): string {
  if (typeof err === "string") return err;
  if (
    err &&
    typeof err === "object" &&
    "message" in err &&
    typeof (err as { message: unknown }).message === "string"
  ) {
    return (err as { message: string }).message;
  }
  return "搜索请求失败，请检查网络连接后重试";
}

export function CitiesPage() {
  const isTauri = useWeatherStore((s) => s.isTauri);
  const cities = useWeatherStore((s) => s.cities);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const weatherByCity = useWeatherStore((s) => s.weatherByCity);
  const weatherLoading = useWeatherStore((s) => s.weatherLoading);
  const weatherError = useWeatherStore((s) => s.weatherError);
  const settings = useWeatherStore((s) => s.settings);

  const selectCity = useWeatherStore((s) => s.selectCity);
  const addCity = useWeatherStore((s) => s.addCity);
  const deleteCity = useWeatherStore((s) => s.deleteCity);
  const setDefaultCity = useWeatherStore((s) => s.setDefaultCity);
  const reorderCities = useWeatherStore((s) => s.reorderCities);
  const detectAndAddLocation = useWeatherStore((s) => s.detectAndAddLocation);
  const fetchWeather = useWeatherStore((s) => s.fetchWeather);
  const setActiveTab = useWeatherStore((s) => s.setActiveTab);

  // Live city search state (debounced 320ms)
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<CitySearchResult[]>([]);
  const [searchAttemptedQuery, setSearchAttemptedQuery] = useState("");
  const [addingResultKey, setAddingResultKey] = useState<string | null>(null);

  // Auto-location state
  const [locating, setLocating] = useState(false);
  const [locationFeedback, setLocationFeedback] =
    useState<LocationFeedback | null>(null);

  // Card action states
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [busyCityId, setBusyCityId] = useState<number | null>(null);
  const [confirmDeleteCityId, setConfirmDeleteCityId] = useState<number | null>(
    null
  );

  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchSeqRef = useRef(0);
  const hydratedCityIdsRef = useRef<Set<number>>(new Set());

  const animationsActive =
    settings.animationsEnabled &&
    !settings.reduceMotion &&
    !settings.lowPowerMode;

  // Gently hydrate cached weather for saved cities missing from memory
  useEffect(() => {
    if (!isTauri) return;
    for (const city of cities) {
      if (
        !weatherByCity[city.id] &&
        !weatherLoading[city.id] &&
        !hydratedCityIdsRef.current.has(city.id)
      ) {
        hydratedCityIdsRef.current.add(city.id);
        void fetchWeather(city.id, false);
      }
    }
  }, [isTauri, cities, weatherByCity, weatherLoading, fetchWeather]);

  // Close search dropdown on outside click or Escape
  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(event.target as Node)
      ) {
        setSearchOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSearchOpen(false);
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const executeCitySearch = useCallback(
    async (trimmedQuery: string) => {
      const seq = ++searchSeqRef.current;

      if (!trimmedQuery) {
        setSearchResults([]);
        setSearchError(null);
        setSearching(false);
        setSearchAttemptedQuery("");
        return;
      }

      if (!isTauri) {
        setSearchResults([]);
        setSearching(false);
        setSearchAttemptedQuery(trimmedQuery);
        setSearchError("城市在线搜索需要在 Windows 桌面客户端环境中运行。");
        return;
      }

      setSearching(true);
      setSearchError(null);

      try {
        const results = await weatherIpc.searchCities(trimmedQuery);
        if (seq !== searchSeqRef.current) return;
        setSearchResults(results);
        setSearchAttemptedQuery(trimmedQuery);
        setSearchError(null);
      } catch (err) {
        if (seq !== searchSeqRef.current) return;
        setSearchResults([]);
        setSearchAttemptedQuery(trimmedQuery);
        setSearchError(extractErrorText(err));
      } finally {
        if (seq === searchSeqRef.current) {
          setSearching(false);
        }
      }
    },
    [isTauri]
  );

  // Debounced 320ms live city search
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      searchSeqRef.current += 1;
      setSearchResults([]);
      setSearchError(null);
      setSearching(false);
      setSearchAttemptedQuery("");
      return;
    }

    setSearchOpen(true);
    setSearching(true);
    setSearchError(null);

    const timer = window.setTimeout(() => {
      void executeCitySearch(trimmed);
    }, 320);

    return () => {
      window.clearTimeout(timer);
    };
  }, [searchQuery, executeCitySearch]);

  const handleAddSearchResult = useCallback(
    async (result: CitySearchResult) => {
      const key = getSearchResultKey(result);
      if (addingResultKey !== null) return;
      setAddingResultKey(key);
      try {
        await addCity({
          name: result.name,
          localName: result.localName ?? null,
          country: result.country,
          countryCode: result.countryCode,
          admin1: result.admin1,
          latitude: result.latitude,
          longitude: result.longitude,
          timezone: result.timezone || "auto",
          isDefault: cities.length === 0,
          isAutoLocated: false,
        });
      } finally {
        setAddingResultKey(null);
      }
    },
    [addingResultKey, addCity, cities.length]
  );

  const handleAutoLocate = useCallback(async () => {
    if (locating) return;
    setLocating(true);
    setLocationFeedback(null);

    try {
      const added = await detectAndAddLocation();
      if (added) {
        const displayName = getCityDisplayName(added);
        const region = formatRegionLine(
          displayName,
          added.admin1,
          added.country
        );
        setLocationFeedback({
          type: "success",
          title: `自动定位成功：${displayName}`,
          detail: `已添加 ${displayName}（${region} · ${formatCoordinates(
            added.latitude,
            added.longitude
          )}），并开始加载实时天气。`,
        });
      } else {
        const storeToast = useWeatherStore.getState().toastMessage?.text ?? "";
        const isPermissionDenied =
          /权限|denied|permission|access|disabled|拒绝|未开启|关闭/i.test(
            storeToast
          );

        if (isPermissionDenied) {
          setLocationFeedback({
            type: "denied",
            title: "未获得 Windows 定位权限",
            detail: `${
              storeToast ? `${storeToast}。` : ""
            }请前往 Windows「设置 → 隐私和安全性 → 位置」开启定位服务并允许桌面应用访问，或直接在上方搜索框手动添加城市。`,
          });
        } else {
          setLocationFeedback({
            type: "error",
            title: "自动定位未能完成",
            detail:
              storeToast ||
              "无法获取当前位置，请检查系统定位服务与网络状态，或使用上方搜索框手动添加城市。",
          });
        }
      }
    } finally {
      setLocating(false);
    }
  }, [locating, detectAndAddLocation]);

  const handleOpenCityOverview = useCallback(
    async (cityId: number) => {
      setConfirmDeleteCityId(null);
      await selectCity(cityId);
      setActiveTab("overview");
    },
    [selectCity, setActiveTab]
  );

  const handleMoveCity = useCallback(
    async (index: number, direction: -1 | 1) => {
      const targetIndex = index + direction;
      if (
        reordering ||
        targetIndex < 0 ||
        targetIndex >= cities.length
      ) {
        return;
      }

      const nextIds = cities.map((c) => c.id);
      const temp = nextIds[index];
      nextIds[index] = nextIds[targetIndex];
      nextIds[targetIndex] = temp;

      setReordering(true);
      try {
        await reorderCities(nextIds);
      } finally {
        setReordering(false);
      }
    },
    [reordering, cities, reorderCities]
  );

  const handleSetDefault = useCallback(
    async (cityId: number) => {
      if (busyCityId !== null) return;
      setBusyCityId(cityId);
      try {
        await setDefaultCity(cityId);
      } finally {
        setBusyCityId(null);
      }
    },
    [busyCityId, setDefaultCity]
  );

  const handleDeleteCity = useCallback(
    async (cityId: number) => {
      if (busyCityId !== null) return;
      if (cities.length === 1 && confirmDeleteCityId !== cityId) {
        setConfirmDeleteCityId(cityId);
        return;
      }

      setBusyCityId(cityId);
      try {
        await deleteCity(cityId);
        setConfirmDeleteCityId(null);
      } finally {
        setBusyCityId(null);
      }
    },
    [busyCityId, cities.length, confirmDeleteCityId, deleteCity]
  );

  const handleRefreshAllCities = useCallback(async () => {
    if (refreshingAll || cities.length === 0) return;
    setRefreshingAll(true);
    try {
      await Promise.allSettled(
        cities.map((city) => fetchWeather(city.id, true))
      );
    } finally {
      setRefreshingAll(false);
    }
  }, [refreshingAll, cities, fetchWeather]);

  const showDropdown = searchOpen && searchQuery.trim().length > 0;

  const feedbackStyle = useMemo(() => {
    if (!locationFeedback) return "";
    if (locationFeedback.type === "success") {
      return "border-emerald-300/35 bg-emerald-950/55 text-emerald-50";
    }
    if (locationFeedback.type === "denied") {
      return "border-amber-300/40 bg-amber-950/55 text-amber-50";
    }
    return "border-rose-300/40 bg-rose-950/55 text-rose-50";
  }, [locationFeedback]);

  return (
    <div
      className="flex w-full flex-col gap-4 pb-2"
      data-no-drag
    >
      {/* Top Action Bar: Live Bilingual City Search + Auto-Location */}
      <GlassCard className="relative z-30 !overflow-visible p-3.5">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          {/* Live Search Input + Dropdown */}
          <div ref={searchContainerRef} className="relative flex-1 min-w-0">
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-white/50" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onFocus={() => {
                  if (searchQuery.trim().length > 0) {
                    setSearchOpen(true);
                  }
                }}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索全球城市（支持中文或英文模糊匹配，如 上海、Beijing、Tokyo）..."
                aria-label="搜索全球城市"
                className="glass-input w-full py-2.5 pl-10 pr-16 text-[13px] text-white"
              />

              <div className="absolute right-2.5 flex items-center gap-1">
                {searching && (
                  <Loader2 className="h-4 w-4 animate-spin text-sky-300" />
                )}
                {searchQuery.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setSearchOpen(false);
                      searchInputRef.current?.focus();
                    }}
                    aria-label="清空搜索"
                    className="rounded-lg p-1 text-white/50 transition-colors hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Search Result Dropdown Panel */}
            {showDropdown && (
              <div className="glass-card-elevated absolute left-0 right-0 top-[calc(100%+8px)] z-40 overflow-hidden bg-slate-950/92 shadow-2xl">
                <div className="flex items-center justify-between border-b border-white/10 px-3.5 py-2 text-[11px] text-white/55">
                  <span className="inline-flex items-center gap-1.5">
                    <Globe className="h-3.5 w-3.5 text-sky-300" />
                    全球地理编码实时搜索结果
                  </span>
                  <button
                    type="button"
                    onClick={() => setSearchOpen(false)}
                    className="text-white/50 hover:text-white"
                  >
                    关闭
                  </button>
                </div>

                <div className="max-h-80 overflow-y-auto weather-scroll p-2">
                  {searching ? (
                    <LoadingState
                      compact
                      message={`正在搜索「${searchQuery.trim()}」...`}
                    />
                  ) : searchError ? (
                    <div className="p-1">
                      <ErrorState
                        compact
                        title="城市搜索失败"
                        message={searchError}
                        onRetry={() =>
                          void executeCitySearch(searchQuery.trim())
                        }
                      />
                    </div>
                  ) : searchResults.length === 0 &&
                    searchAttemptedQuery === searchQuery.trim() ? (
                    <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-7 text-center">
                      <Search className="h-5 w-5 text-white/35" />
                      <p className="text-xs font-medium text-white/80">
                        未找到与「{searchQuery.trim()}」匹配的城市
                      </p>
                      <p className="text-[11px] text-white/50">
                        请尝试输入更常见的中文城市名或英文拼写（如 深圳、Hangzhou、London）
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {searchResults.map((result) => {
                        const key = getSearchResultKey(result);
                        const added = isCityAlreadyAdded(result, cities);
                        const isAdding = addingResultKey === key;
                        const displayName = getCityDisplayName(result);
                        const region = formatRegionLine(
                          displayName,
                          result.admin1,
                          result.country
                        );
                        const popText = formatPopulation(result.population);

                        return (
                          <div
                            key={key}
                            className="flex items-center justify-between gap-3 rounded-xl border border-transparent bg-white/[0.04] px-3 py-2.5 transition-colors hover:border-white/15 hover:bg-white/10"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-baseline gap-2">
                                <span className="text-sm font-semibold text-white">
                                  {displayName}
                                </span>
                                {result.localName &&
                                  result.localName.trim() !==
                                    result.name.trim() && (
                                    <span className="text-xs text-white/55">
                                      {result.name}
                                    </span>
                                  )}
                                <span className="text-xs text-sky-200/80">
                                  {region}
                                </span>
                              </div>

                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-white/55 tabular-nums">
                                <span className="inline-flex items-center gap-1">
                                  <MapPin className="h-3 w-3 text-white/40" />
                                  {formatCoordinates(
                                    result.latitude,
                                    result.longitude
                                  )}
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="h-3 w-3 text-white/40" />
                                  {result.timezone || "auto"}
                                </span>
                                {popText && <span>人口 {popText}</span>}
                              </div>
                            </div>

                            <div className="shrink-0">
                              {added ? (
                                <GlassBadge
                                  tone="success"
                                  className="px-2.5 py-1 text-xs"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  <span>已添加</span>
                                </GlassBadge>
                              ) : (
                                <GlassButton
                                  type="button"
                                  variant="primary"
                                  size="sm"
                                  disabled={addingResultKey !== null}
                                  loading={isAdding}
                                  onClick={() =>
                                    void handleAddSearchResult(result)
                                  }
                                >
                                  {!isAdding && <Plus className="h-3.5 w-3.5" />}
                                  <span>{isAdding ? "添加中" : "添加"}</span>
                                </GlassButton>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Auto-Location Button with Clear Privacy Disclosure Tooltip */}
          <div className="group relative shrink-0">
            <GlassButton
              type="button"
              variant="primary"
              loading={locating}
              onClick={() => void handleAutoLocate()}
              title="需经您同意并申请 Windows 定位权限，绝不静默上传位置"
              className="h-10 w-full px-4 text-[13px] sm:w-auto"
            >
              {!locating && <LocateFixed className="h-4 w-4 text-sky-100" />}
              <span>{locating ? "正在请求定位..." : "自动定位当前城市"}</span>
            </GlassButton>

            {/* Custom Glass Privacy Disclosure Tooltip */}
            <div
              role="tooltip"
              className="pointer-events-none absolute right-0 top-[calc(100%+8px)] z-50 w-72 rounded-xl border border-sky-300/30 bg-slate-950/92 px-3 py-2 text-[11.5px] leading-relaxed text-sky-50 opacity-0 shadow-2xl backdrop-blur-xl transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100"
            >
              <div className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" />
                <span>需经您同意并申请 Windows 定位权限，绝不静默上传位置</span>
              </div>
            </div>
          </div>
        </div>

        {/* Subtle Always-Visible Privacy Disclosure Line */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-0.5 text-[11px] text-white/55">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-300/80" />
            <span>
              定位隐私说明：需经您同意并申请 Windows 定位权限，绝不静默上传位置
            </span>
          </span>
          <span className="tabular-nums">已收藏 {cities.length} 个城市</span>
        </div>
      </GlassCard>

      {/* Auto-Location Result Feedback Banner */}
      {locationFeedback && (
        <div
          role="status"
          className={`shrink-0 flex items-start justify-between gap-3 rounded-2xl border px-3.5 py-2.5 backdrop-blur-xl ${feedbackStyle}`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {locationFeedback.type === "success" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
            ) : locationFeedback.type === "denied" ? (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
            )}
            <div className="min-w-0">
              <div className="text-xs font-semibold">
                {locationFeedback.title}
              </div>
              <p className="mt-0.5 text-[11.5px] leading-relaxed opacity-85">
                {locationFeedback.detail}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setLocationFeedback(null)}
            aria-label="关闭定位提示"
            className="shrink-0 rounded-lg p-1 text-white/60 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Saved / Favorite Cities Header & Grid */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold tracking-tight text-white">
              我的收藏城市
            </h2>
            <GlassBadge className="tabular-nums">
              {cities.length}
            </GlassBadge>
            <span className="hidden text-[11.5px] text-white/50 sm:inline">
              点击任意卡片即可切换并查看天气总览
            </span>
          </div>

          {cities.length > 0 && (
            <GlassButton
              type="button"
              size="sm"
              disabled={refreshingAll}
              onClick={() => void handleRefreshAllCities()}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshingAll ? "animate-spin" : ""}`}
              />
              <span>{refreshingAll ? "刷新中..." : "全部刷新"}</span>
            </GlassButton>
          )}
        </div>

        <div>
          {cities.length === 0 ? (
            <EmptyState
              title="尚未添加任何收藏城市"
              description="输入中英文城市名称搜索并添加全球任意地点，或点击自动定位授权 Windows 位置服务快速获取当前所在城市天气。"
              action={
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <GlassButton
                    type="button"
                    size="sm"
                    onClick={() => searchInputRef.current?.focus()}
                  >
                    <Search className="h-3.5 w-3.5" />
                    <span>搜索城市</span>
                  </GlassButton>
                  <GlassButton
                    type="button"
                    variant="primary"
                    size="sm"
                    loading={locating}
                    onClick={() => void handleAutoLocate()}
                  >
                    {!locating && <LocateFixed className="h-3.5 w-3.5" />}
                    <span>自动定位当前城市</span>
                  </GlassButton>
                </div>
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
              {cities.map((city, index) => {
                const bundle = weatherByCity[city.id];
                const isLoadingWeather = Boolean(weatherLoading[city.id]);
                const errorWeather = weatherError[city.id];
                const isActive = city.id === activeCityId;
                const isBusy = busyCityId === city.id;
                const isConfirmingLastDelete =
                  cities.length === 1 && confirmDeleteCityId === city.id;

                const displayName = getCityDisplayName(city);
                const region = formatRegionLine(
                  displayName,
                  city.admin1,
                  city.country
                );
                const wmo = bundle
                  ? getWmoInfo(
                      bundle.current.weatherCode,
                      bundle.current.isDay
                    )
                  : null;
                const todayDaily = bundle?.daily[0];

                return (
                  <GlassCard
                    key={city.id}
                    className={`group relative flex flex-col justify-between p-4 transition-all duration-200 ${
                      isActive
                        ? "border-sky-300/50 bg-sky-500/[0.14] shadow-[0_12px_32px_rgba(14,165,233,0.18)]"
                        : "hover:border-white/25 hover:bg-white/[0.14]"
                    }`}
                  >
                    {/* Clickable Main Card Body -> Select City & Jump to Overview */}
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => void handleOpenCityOverview(city.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          void handleOpenCityOverview(city.id);
                        }
                      }}
                      className="cursor-pointer outline-none"
                    >
                      {/* Badges Row */}
                      <div className="mb-2.5 flex min-h-[22px] flex-wrap items-center gap-1.5">
                        {city.isDefault && (
                          <GlassBadge tone="warning" className="px-2 text-[10.5px]">
                            <Star className="h-3 w-3 fill-amber-300 text-amber-300" />
                            <span>默认城市</span>
                          </GlassBadge>
                        )}
                        {city.isAutoLocated && (
                          <GlassBadge tone="info" className="px-2 text-[10.5px]">
                            <MapPin className="h-3 w-3 text-sky-300" />
                            <span>自动定位</span>
                          </GlassBadge>
                        )}
                        {isActive && (
                          <GlassBadge tone="success" className="px-2 text-[10.5px]">
                            <CheckCircle2 className="h-3 w-3 text-emerald-300" />
                            <span>当前查看</span>
                          </GlassBadge>
                        )}
                        {!city.isDefault &&
                          !city.isAutoLocated &&
                          !isActive && (
                            <span className="text-[10.5px] text-white/40">
                              收藏城市 #{index + 1}
                            </span>
                          )}
                      </div>

                      {/* Identity + Live Weather Split */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline gap-1.5">
                            <h3
                              className="truncate text-lg font-semibold tracking-tight text-white"
                              title={displayName}
                            >
                              {displayName}
                            </h3>
                            {city.localName &&
                              city.localName.trim() !== city.name.trim() && (
                                <span className="truncate text-xs text-white/45">
                                  {city.name}
                                </span>
                              )}
                          </div>
                          <p
                            className="mt-0.5 truncate text-xs text-white/70"
                            title={region}
                          >
                            {region}
                          </p>

                          <div className="mt-2 space-y-0.5 text-[11px] text-white/50 tabular-nums">
                            <div className="flex items-center gap-1 truncate">
                              <MapPin className="h-3 w-3 shrink-0 text-white/40" />
                              <span className="truncate">
                                {formatCoordinates(
                                  city.latitude,
                                  city.longitude
                                )}
                              </span>
                            </div>
                            <div className="flex items-center gap-1 truncate">
                              <Clock className="h-3 w-3 shrink-0 text-white/40" />
                              <span className="truncate">
                                {city.timezone || "auto"}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Live Cached Weather Display */}
                        <div className="flex shrink-0 flex-col items-end text-right">
                          {bundle && wmo ? (
                            <>
                              <div className="flex items-center gap-1.5">
                                <WeatherIcon
                                  weatherCode={bundle.current.weatherCode}
                                  isDay={bundle.current.isDay}
                                  size={42}
                                  animated={animationsActive}
                                  className="shrink-0"
                                />
                                <span className="text-3xl font-light tracking-tight text-white tabular-nums">
                                  {formatTemperature(
                                    bundle.current.temperature2m,
                                    settings.temperatureUnit,
                                    false
                                  )}
                                </span>
                              </div>
                              <span className="mt-0.5 text-xs font-medium text-white/85">
                                {wmo.labelZh}
                              </span>
                              {todayDaily && (
                                <span className="mt-0.5 text-[11px] text-white/60 tabular-nums">
                                  最高{" "}
                                  {formatTemperature(
                                    todayDaily.temperature2mMax,
                                    settings.temperatureUnit,
                                    false
                                  )}{" "}
                                  · 最低{" "}
                                  {formatTemperature(
                                    todayDaily.temperature2mMin,
                                    settings.temperatureUnit,
                                    false
                                  )}
                                </span>
                              )}
                              <span className="mt-0.5 text-[10px] text-white/40 tabular-nums">
                                {bundle.isStale ? "离线缓存 · " : ""}
                                更新于{" "}
                                {formatUpdatedTime(
                                  bundle.fetchedAt,
                                  bundle.timezone
                                )}
                              </span>
                            </>
                          ) : isLoadingWeather ? (
                            <div className="flex flex-col items-end justify-center py-2 text-white/65">
                              <Loader2 className="h-5 w-5 animate-spin text-sky-300" />
                              <span className="mt-1.5 text-[11px]">
                                获取天气中...
                              </span>
                            </div>
                          ) : (
                            <div
                              className="flex flex-col items-end justify-center py-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <span className="text-2xl font-light text-white/40 tabular-nums">
                                --°
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  void fetchWeather(city.id, false)
                                }
                                className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-sky-300/35 bg-sky-500/20 px-2 py-1 text-[11px] font-medium text-sky-100 transition-colors hover:bg-sky-500/35"
                              >
                                <CloudDownload className="h-3 w-3" />
                                <span>获取天气</span>
                              </button>
                              {errorWeather && (
                                <span
                                  className="mt-1 max-w-[130px] truncate text-[10px] text-rose-200/80"
                                  title={errorWeather}
                                >
                                  加载失败，可重试
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Last-City Delete Safeguard Confirmation */}
                    {isConfirmingLastDelete && (
                      <div
                        className="mt-3 rounded-xl border border-rose-300/40 bg-rose-950/65 p-2.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-start gap-2 text-[11.5px] text-rose-100">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" />
                          <span>
                            这是最后一个收藏城市，删除后将清空当前天气视图，确认删除吗？
                          </span>
                        </div>
                        <div className="mt-2 flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCityId(null)}
                            className="rounded-lg border border-white/15 bg-white/10 px-2.5 py-1 text-[11px] text-white/85 hover:bg-white/15"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDeleteCity(city.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-300/45 bg-rose-500/40 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-500/55 disabled:opacity-50"
                          >
                            {isBusy && (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            )}
                            <span>确认删除</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Action Controls Footer */}
                    <div
                      className="mt-3.5 flex items-center justify-between gap-2 border-t border-white/12 pt-2.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={city.isDefault || isBusy}
                          onClick={() => void handleSetDefault(city.id)}
                          title={
                            city.isDefault ? "当前已是默认城市" : "设为默认城市"
                          }
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                            city.isDefault
                              ? "cursor-default border-amber-300/25 bg-amber-400/15 text-amber-200/80"
                              : "border-white/15 bg-white/[0.07] text-white/80 hover:border-amber-300/40 hover:bg-amber-400/20 hover:text-amber-100"
                          }`}
                        >
                          <Star
                            className={`h-3 w-3 ${
                              city.isDefault ? "fill-amber-300 text-amber-300" : ""
                            }`}
                          />
                          <span>{city.isDefault ? "已默认" : "设为默认"}</span>
                        </button>

                        <button
                          type="button"
                          disabled={isLoadingWeather}
                          onClick={() => void fetchWeather(city.id, true)}
                          title="刷新该城市天气"
                          aria-label={`刷新${displayName}天气`}
                          className="inline-flex items-center justify-center rounded-lg border border-white/15 bg-white/[0.07] p-1.5 text-white/75 transition-colors hover:bg-white/15 hover:text-white disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${
                              isLoadingWeather ? "animate-spin" : ""
                            }`}
                          />
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={index === 0 || reordering}
                          onClick={() => void handleMoveCity(index, -1)}
                          title="上移排序"
                          aria-label={`上移${displayName}`}
                          className="inline-flex items-center justify-center rounded-lg border border-white/12 bg-white/[0.06] p-1.5 text-white/75 transition-colors hover:bg-white/15 hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
                        >
                          <ChevronUp className="h-3.5 w-3.5" />
                        </button>

                        <button
                          type="button"
                          disabled={index === cities.length - 1 || reordering}
                          onClick={() => void handleMoveCity(index, 1)}
                          title="下移排序"
                          aria-label={`下移${displayName}`}
                          className="inline-flex items-center justify-center rounded-lg border border-white/12 bg-white/[0.06] p-1.5 text-white/75 transition-colors hover:bg-white/15 hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
                        >
                          <ChevronDown className="h-3.5 w-3.5" />
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDeleteCity(city.id)}
                          title={
                            cities.length === 1
                              ? "删除最后一个城市（需确认）"
                              : "删除城市"
                          }
                          aria-label={`删除${displayName}`}
                          className="inline-flex items-center justify-center rounded-lg border border-white/12 bg-white/[0.06] p-1.5 text-white/65 transition-colors hover:border-rose-300/40 hover:bg-rose-500/25 hover:text-rose-100 disabled:opacity-40"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  </GlassCard>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default CitiesPage;
