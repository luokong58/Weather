import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Award,
  Briefcase,
  Calendar,
  CalendarDays,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronUp,
  Clock,
  CloudRain,
  Compass,
  FileText,
  Globe,
  Info,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Star,
  Thermometer,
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
  LoadingState,
} from "@/components/GlassPrimitives";
import { TravelRouteMap } from "@/maps/TravelRouteMap";
import { weatherIpc } from "@/services/ipc";
import { useV2Store } from "@/stores/useV2Store";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type { TravelDestination, TravelPlan } from "@/types/v2";
import type { City, CitySearchResult } from "@/types/weather";
import { formatTemperature, formatWindSpeed } from "@/utils/units";
import { getWmoInfo } from "@/utils/wmo";

const DEFAULT_CLIMATE_DISCLAIMER =
  "行程日期超出 16 天可靠数值预报期限，当前展示基于近 3 年同期 Open-Meteo 历史气象再分析统计均值，仅供参考，临近出发前请刷新实时预报。";

const PACKING_STORAGE_PREFIX = "weather_v2_travel_packing_checked_";

interface SelectedCityDraft {
  cityName: string;
  country: string;
  admin1: string;
  latitude: number;
  longitude: number;
  timezone: string;
}

interface AggregatedPackingItem {
  key: string;
  text: string;
  cities: string[];
  destinationIds: number[];
}

function formatIsoDateLocal(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getTodayIsoLocal(): string {
  return formatIsoDateLocal(new Date());
}

function addDaysToIso(isoDate: string, deltaDays: number): string {
  const parts = isoDate.split("-").map(Number);
  if (parts.length !== 3 || !parts.every(Number.isFinite)) {
    const dt = new Date();
    dt.setDate(dt.getDate() + deltaDays);
    return formatIsoDateLocal(dt);
  }
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  dt.setDate(dt.getDate() + deltaDays);
  return formatIsoDateLocal(dt);
}

function parseIsoUtcMs(isoDate: string): number | null {
  const parts = isoDate.trim().split("-").map(Number);
  if (parts.length !== 3 || !parts.every(Number.isFinite)) return null;
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
}

function countInclusiveDays(startDate: string, endDate: string): number {
  const s = parseIsoUtcMs(startDate);
  const e = parseIsoUtcMs(endDate);
  if (s === null || e === null || e < s) return 1;
  return Math.round((e - s) / 86_400_000) + 1;
}

function isWindowWithin16DayForecast(
  arrivalDate: string,
  departureDate: string
): boolean {
  const todayIso = getTodayIsoLocal();
  const todayMs = parseIsoUtcMs(todayIso);
  const arrivalMs = parseIsoUtcMs(arrivalDate);
  const departureMs = parseIsoUtcMs(departureDate);
  if (todayMs === null || arrivalMs === null || departureMs === null) {
    return false;
  }
  const horizonEndMs = todayMs + 15 * 86_400_000;
  return arrivalMs >= todayMs && departureMs <= horizonEndMs;
}

function formatShortDateWithWeekday(isoDate: string): {
  md: string;
  weekday: string;
} {
  const parts = isoDate.trim().split("-").map(Number);
  if (parts.length === 3 && parts.every(Number.isFinite)) {
    const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    const m = String(parts[1]).padStart(2, "0");
    const d = String(parts[2]).padStart(2, "0");
    return { md: `${m}/${d}`, weekday: weekdays[dt.getUTCDay()] };
  }
  return { md: isoDate, weekday: "" };
}

function formatRegionLine(
  cityName: string,
  admin1: string,
  country: string
): string {
  const parts: string[] = [];
  const trimmedAdmin = admin1.trim();
  const trimmedCountry = country.trim();
  if (
    trimmedAdmin &&
    trimmedAdmin.toLowerCase() !== cityName.trim().toLowerCase()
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

function getScoreMeta(score: number): {
  label: string;
  badgeClass: string;
  barClass: string;
  textClass: string;
} {
  if (score >= 85) {
    return {
      label: "极佳",
      badgeClass:
        "border-emerald-300/45 bg-emerald-500/22 text-emerald-100 shadow-[0_0_16px_rgba(16,185,129,0.22)]",
      barClass: "from-emerald-400 to-teal-300",
      textClass: "text-emerald-200",
    };
  }
  if (score >= 70) {
    return {
      label: "适宜",
      badgeClass:
        "border-sky-300/45 bg-sky-500/22 text-sky-100 shadow-[0_0_16px_rgba(56,189,248,0.2)]",
      barClass: "from-sky-400 to-cyan-300",
      textClass: "text-sky-200",
    };
  }
  if (score >= 50) {
    return {
      label: "一般",
      badgeClass: "border-amber-300/45 bg-amber-500/22 text-amber-100",
      barClass: "from-amber-400 to-yellow-300",
      textClass: "text-amber-200",
    };
  }
  return {
    label: "较差",
    badgeClass: "border-rose-400/45 bg-rose-500/24 text-rose-100",
    barClass: "from-rose-400 to-orange-400",
    textClass: "text-rose-200",
  };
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
  return "操作失败，请稍后重试";
}

function loadCheckedPackingKeys(planId: number): Set<string> {
  try {
    const raw = window.localStorage.getItem(
      `${PACKING_STORAGE_PREFIX}${planId}`
    );
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((v): v is string => typeof v === "string"));
    }
  } catch {
    // Ignore storage quota or serialization errors
  }
  return new Set();
}

function saveCheckedPackingKeys(planId: number, keys: Set<string>): void {
  try {
    window.localStorage.setItem(
      `${PACKING_STORAGE_PREFIX}${planId}`,
      JSON.stringify(Array.from(keys))
    );
  } catch {
    // Non-fatal persistence error
  }
}

function getPlanAverageScore(plan: TravelPlan): number | null {
  const scores = plan.destinations
    .map((d) => d.weather?.weatherScore)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (scores.length === 0) return null;
  return Math.round(scores.reduce((acc, s) => acc + s, 0) / scores.length);
}

export function TravelPlannerPage() {
  const isTauri = useWeatherStore((s) => s.isTauri);
  const favoriteCities = useWeatherStore((s) => s.cities);
  const settings = useWeatherStore((s) => s.settings);
  const showToast = useWeatherStore((s) => s.showToast);

  const travelPlans = useV2Store((s) => s.travelPlans);
  const activeTravelPlanId = useV2Store((s) => s.activeTravelPlanId);
  const travelLoading = useV2Store((s) => s.travelLoading);
  const travelError = useV2Store((s) => s.travelError);

  const loadTravelPlans = useV2Store((s) => s.loadTravelPlans);
  const setActiveTravelPlanId = useV2Store((s) => s.setActiveTravelPlanId);
  const createTravelPlan = useV2Store((s) => s.createTravelPlan);
  const deleteTravelPlan = useV2Store((s) => s.deleteTravelPlan);
  const addTravelDestination = useV2Store((s) => s.addTravelDestination);
  const deleteTravelDestination = useV2Store((s) => s.deleteTravelDestination);
  const refreshTravelPlanWeather = useV2Store(
    (s) => s.refreshTravelPlanWeather
  );

  // Load travel plans on mount
  useEffect(() => {
    void loadTravelPlans();
  }, [loadTravelPlans]);

  const activePlan = useMemo<TravelPlan | null>(
    () =>
      travelPlans.find((p) => p.id === activeTravelPlanId) ??
      travelPlans[0] ??
      null,
    [travelPlans, activeTravelPlanId]
  );

  const orderedDestinations = useMemo<TravelDestination[]>(() => {
    if (!activePlan) return [];
    return [...activePlan.destinations].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.id - b.id
    );
  }, [activePlan]);

  // Selection & UI panels state
  const [selectedDestinationId, setSelectedDestinationId] = useState<
    number | null
  >(null);
  const [showNewPlanForm, setShowNewPlanForm] = useState(false);
  const [showAddDestPanel, setShowAddDestPanel] = useState(false);
  const [confirmDeletePlanId, setConfirmDeletePlanId] = useState<number | null>(
    null
  );
  const [deletingPlan, setDeletingPlan] = useState(false);
  const [deletingDestId, setDeletingDestId] = useState<number | null>(null);
  const [refreshingWeather, setRefreshingWeather] = useState(false);

  // New Travel Plan inline form state
  const [newPlanTitle, setNewPlanTitle] = useState("");
  const [newPlanStart, setNewPlanStart] = useState(() =>
    addDaysToIso(getTodayIsoLocal(), 3)
  );
  const [newPlanEnd, setNewPlanEnd] = useState(() =>
    addDaysToIso(getTodayIsoLocal(), 8)
  );
  const [newPlanNotes, setNewPlanNotes] = useState("");
  const [newPlanError, setNewPlanError] = useState<string | null>(null);
  const [creatingPlan, setCreatingPlan] = useState(false);

  // Add Destination panel state
  const [citySearchQuery, setCitySearchQuery] = useState("");
  const [citySearchOpen, setCitySearchOpen] = useState(false);
  const [citySearching, setCitySearching] = useState(false);
  const [citySearchError, setCitySearchError] = useState<string | null>(null);
  const [citySearchResults, setCitySearchResults] = useState<
    CitySearchResult[]
  >([]);
  const [citySearchAttempted, setCitySearchAttempted] = useState("");
  const [selectedCityDraft, setSelectedCityDraft] =
    useState<SelectedCityDraft | null>(null);
  const [destArrivalDate, setDestArrivalDate] = useState("");
  const [destDepartureDate, setDestDepartureDate] = useState("");
  const [destNotes, setDestNotes] = useState("");
  const [addDestError, setAddDestError] = useState<string | null>(null);
  const [submittingDest, setSubmittingDest] = useState(false);

  // Interactive packing checklist state
  const [checkedPackingKeys, setCheckedPackingKeys] = useState<Set<string>>(
    () => new Set()
  );
  const [packingFilterSelectedOnly, setPackingFilterSelectedOnly] =
    useState(false);

  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const searchSeqRef = useRef(0);
  const lowPowerMode = settings.lowPowerMode || settings.reduceMotion;

  // Reset per-plan transient state only when switching to a different plan
  useEffect(() => {
    setSelectedDestinationId(null);
    setConfirmDeletePlanId(null);
    setPackingFilterSelectedOnly(false);

    if (!activePlan) {
      setCheckedPackingKeys(new Set());
      return;
    }

    setCheckedPackingKeys(loadCheckedPackingKeys(activePlan.id));
  }, [activePlan?.id]);

  // Keep Add Destination date defaults & auto-open state in sync with current plan stops
  useEffect(() => {
    if (!activePlan) return;

    if (activePlan.destinations.length === 0) {
      setShowAddDestPanel(true);
    }

    const sorted = [...activePlan.destinations].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.id - b.id
    );
    const lastStop = sorted[sorted.length - 1];
    if (lastStop && lastStop.departureDate < activePlan.endDate) {
      setDestArrivalDate(lastStop.departureDate);
      setDestDepartureDate(activePlan.endDate);
    } else {
      setDestArrivalDate(activePlan.startDate);
      setDestDepartureDate(activePlan.endDate);
    }
  }, [
    activePlan?.id,
    activePlan?.destinations.length,
    activePlan?.startDate,
    activePlan?.endDate,
  ]);

  // Clear invalid selectedDestinationId if that destination was deleted
  useEffect(() => {
    if (
      selectedDestinationId !== null &&
      !orderedDestinations.some((d) => d.id === selectedDestinationId)
    ) {
      setSelectedDestinationId(null);
    }
  }, [orderedDestinations, selectedDestinationId]);

  // Close search dropdown on outside click or Escape
  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(event.target as Node)
      ) {
        setCitySearchOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setCitySearchOpen(false);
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
        setCitySearchResults([]);
        setCitySearchError(null);
        setCitySearching(false);
        setCitySearchAttempted("");
        return;
      }

      if (!isTauri) {
        setCitySearchResults([]);
        setCitySearching(false);
        setCitySearchAttempted(trimmedQuery);
        setCitySearchError(
          "在线城市搜索需在 Windows 桌面客户端运行，您可直接从下方收藏城市快速选取。"
        );
        return;
      }

      setCitySearching(true);
      setCitySearchError(null);

      try {
        const results = await weatherIpc.searchCities(trimmedQuery);
        if (seq !== searchSeqRef.current) return;
        setCitySearchResults(results);
        setCitySearchAttempted(trimmedQuery);
        setCitySearchError(null);
      } catch (err) {
        if (seq !== searchSeqRef.current) return;
        setCitySearchResults([]);
        setCitySearchAttempted(trimmedQuery);
        setCitySearchError(extractErrorText(err));
      } finally {
        if (seq === searchSeqRef.current) {
          setCitySearching(false);
        }
      }
    },
    [isTauri]
  );

  // Debounced 300ms live search
  useEffect(() => {
    const trimmed = citySearchQuery.trim();
    if (!trimmed) {
      searchSeqRef.current += 1;
      setCitySearchResults([]);
      setCitySearchError(null);
      setCitySearching(false);
      setCitySearchAttempted("");
      return;
    }

    setCitySearchOpen(true);
    setCitySearching(true);
    setCitySearchError(null);

    const timer = window.setTimeout(() => {
      void executeCitySearch(trimmed);
    }, 300);

    return () => window.clearTimeout(timer);
  }, [citySearchQuery, executeCitySearch]);

  // Handlers: Plan CRUD
  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newPlanTitle.trim();
    if (!title) {
      setNewPlanError("请输入旅行计划名称，例如「关西赏枫 6 日游」。");
      return;
    }
    if (!newPlanStart || !newPlanEnd) {
      setNewPlanError("请选择出发与返程日期。");
      return;
    }
    if (newPlanStart > newPlanEnd) {
      setNewPlanError("出发日期不能晚于返程日期。");
      return;
    }

    setNewPlanError(null);
    setCreatingPlan(true);
    try {
      const created = await createTravelPlan({
        title,
        startDate: newPlanStart,
        endDate: newPlanEnd,
        notes: newPlanNotes.trim() || null,
      });
      if (created) {
        setNewPlanTitle("");
        setNewPlanNotes("");
        setShowNewPlanForm(false);
        setShowAddDestPanel(true);
        showToast(`已创建旅行计划：${created.title}`, "success");
      } else if (!isTauri) {
        setNewPlanError("创建旅行计划需要在 Windows 桌面客户端运行。");
      }
    } finally {
      setCreatingPlan(false);
    }
  };

  const handleDeleteActivePlan = async () => {
    if (!activePlan || deletingPlan) return;
    if (confirmDeletePlanId !== activePlan.id) {
      setConfirmDeletePlanId(activePlan.id);
      return;
    }
    setDeletingPlan(true);
    try {
      const deletedTitle = activePlan.title;
      await deleteTravelPlan(activePlan.id);
      setConfirmDeletePlanId(null);
      showToast(`已删除旅行计划：${deletedTitle}`, "info");
    } finally {
      setDeletingPlan(false);
    }
  };

  const handleRefreshPlanWeather = async () => {
    if (!activePlan || refreshingWeather) return;
    setRefreshingWeather(true);
    try {
      const updated = await refreshTravelPlanWeather(activePlan.id);
      if (updated) {
        showToast(`已刷新「${updated.title}」全行程天气评估`, "success");
      }
    } finally {
      setRefreshingWeather(false);
    }
  };

  // Handlers: Add & Delete Destination
  const handlePickSearchResult = (result: CitySearchResult) => {
    setSelectedCityDraft({
      cityName: result.localName?.trim() || result.name,
      country: result.country,
      admin1: result.admin1,
      latitude: result.latitude,
      longitude: result.longitude,
      timezone: result.timezone || "auto",
    });
    setCitySearchQuery("");
    setCitySearchOpen(false);
    setAddDestError(null);
  };

  const handlePickFavoriteCity = (city: City) => {
    setSelectedCityDraft({
      cityName: city.localName?.trim() || city.name,
      country: city.country,
      admin1: city.admin1,
      latitude: city.latitude,
      longitude: city.longitude,
      timezone: city.timezone || "auto",
    });
    setCitySearchOpen(false);
    setAddDestError(null);
  };

  const handleSubmitDestination = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePlan) return;

    if (!selectedCityDraft) {
      setAddDestError("请先搜索并选择目的地城市，或点击下方收藏城市快速选取。");
      return;
    }
    if (!destArrivalDate || !destDepartureDate) {
      setAddDestError("请选择抵达日期与离开日期。");
      return;
    }
    if (destArrivalDate > destDepartureDate) {
      setAddDestError("抵达日期不能晚于离开日期。");
      return;
    }

    setAddDestError(null);
    setSubmittingDest(true);
    try {
      const updatedPlan = await addTravelDestination({
        planId: activePlan.id,
        cityName: selectedCityDraft.cityName,
        country: selectedCityDraft.country,
        admin1: selectedCityDraft.admin1,
        latitude: selectedCityDraft.latitude,
        longitude: selectedCityDraft.longitude,
        timezone: selectedCityDraft.timezone,
        arrivalDate: destArrivalDate,
        departureDate: destDepartureDate,
        notes: destNotes.trim() || null,
      });

      if (updatedPlan) {
        const newestStop =
          updatedPlan.destinations[updatedPlan.destinations.length - 1];
        if (newestStop) {
          setSelectedDestinationId(newestStop.id);
        }
        showToast(
          `已添加站点「${selectedCityDraft.cityName}」并完成天气评估`,
          "success"
        );
        setSelectedCityDraft(null);
        setDestNotes("");
        setCitySearchQuery("");
      } else if (!isTauri) {
        setAddDestError("添加目的地并获取天气评估需在 Windows 桌面客户端运行。");
      }
    } finally {
      setSubmittingDest(false);
    }
  };

  const handleDeleteDestination = async (
    event: React.MouseEvent,
    dest: TravelDestination
  ) => {
    event.stopPropagation();
    if (deletingDestId !== null) return;
    setDeletingDestId(dest.id);
    try {
      await deleteTravelDestination(dest.id);
      if (selectedDestinationId === dest.id) {
        setSelectedDestinationId(null);
      }
      showToast(`已移除站点：${dest.cityName}`, "info");
    } finally {
      setDeletingDestId(null);
    }
  };

  // Packing checklist toggle & reset
  const handleTogglePackingItem = useCallback(
    (itemKey: string) => {
      if (!activePlan) return;
      setCheckedPackingKeys((prev) => {
        const next = new Set(prev);
        if (next.has(itemKey)) {
          next.delete(itemKey);
        } else {
          next.add(itemKey);
        }
        saveCheckedPackingKeys(activePlan.id, next);
        return next;
      });
    },
    [activePlan]
  );

  const handleResetPackingChecklist = useCallback(() => {
    if (!activePlan) return;
    const empty = new Set<string>();
    setCheckedPackingKeys(empty);
    saveCheckedPackingKeys(activePlan.id, empty);
  }, [activePlan]);

  // Derived analytics across stops
  const evaluatedStops = useMemo(
    () => orderedDestinations.filter((d) => d.weather != null),
    [orderedDestinations]
  );

  const forecastStopCount = useMemo(
    () => evaluatedStops.filter((d) => !d.weather?.isClimateEstimate).length,
    [evaluatedStops]
  );

  const climateEstimateStopCount = useMemo(
    () => evaluatedStops.filter((d) => Boolean(d.weather?.isClimateEstimate)).length,
    [evaluatedStops]
  );

  const avgTripScore = useMemo(() => {
    if (evaluatedStops.length === 0) return null;
    const total = evaluatedStops.reduce(
      (sum, d) => sum + (d.weather?.weatherScore ?? 0),
      0
    );
    return Math.round(total / evaluatedStops.length);
  }, [evaluatedStops]);

  const bestWeatherStop = useMemo<TravelDestination | null>(() => {
    if (evaluatedStops.length === 0) return null;
    return [...evaluatedStops].sort((a, b) => {
      const scoreDiff =
        (b.weather?.weatherScore ?? -1) - (a.weather?.weatherScore ?? -1);
      if (scoreDiff !== 0) return scoreDiff;
      const rainDiff =
        (a.weather?.rainyDays ?? 999) - (b.weather?.rainyDays ?? 999);
      if (rainDiff !== 0) return rainDiff;
      return (
        (a.weather?.totalPrecipMm ?? 9999) - (b.weather?.totalPrecipMm ?? 9999)
      );
    })[0];
  }, [evaluatedStops]);

  const comparisonExtremes = useMemo(() => {
    const tempsMax = evaluatedStops
      .map((d) => d.weather?.avgTempMax)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    const tempsMin = evaluatedStops
      .map((d) => d.weather?.avgTempMin)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));

    const globalMin = tempsMin.length > 0 ? Math.min(...tempsMin) : 0;
    const globalMax = tempsMax.length > 0 ? Math.max(...tempsMax) : 30;
    const span = Math.max(globalMax - globalMin, 1);

    const warmest =
      evaluatedStops.length > 0
        ? [...evaluatedStops].sort(
            (a, b) =>
              (b.weather?.avgTempMax ?? -999) - (a.weather?.avgTempMax ?? -999)
          )[0]
        : null;

    const driest =
      evaluatedStops.length > 0
        ? [...evaluatedStops].sort(
            (a, b) =>
              (a.weather?.totalPrecipMm ?? 9999) -
              (b.weather?.totalPrecipMm ?? 9999)
          )[0]
        : null;

    return { globalMin, globalMax, span, warmest, driest };
  }, [evaluatedStops]);

  const aggregatedPacking = useMemo<AggregatedPackingItem[]>(() => {
    const map = new Map<string, AggregatedPackingItem>();

    for (const dest of orderedDestinations) {
      const items = dest.weather?.packing ?? [];
      for (const rawItem of items) {
        const text = rawItem.trim();
        if (!text) continue;
        const key = text.toLowerCase();
        const existing = map.get(key);
        if (existing) {
          if (!existing.cities.includes(dest.cityName)) {
            existing.cities.push(dest.cityName);
          }
          if (!existing.destinationIds.includes(dest.id)) {
            existing.destinationIds.push(dest.id);
          }
        } else {
          map.set(key, {
            key,
            text,
            cities: [dest.cityName],
            destinationIds: [dest.id],
          });
        }
      }
    }

    return Array.from(map.values());
  }, [orderedDestinations]);

  const visiblePackingItems = useMemo(() => {
    if (!packingFilterSelectedOnly || selectedDestinationId === null) {
      return aggregatedPacking;
    }
    return aggregatedPacking.filter((item) =>
      item.destinationIds.includes(selectedDestinationId)
    );
  }, [aggregatedPacking, packingFilterSelectedOnly, selectedDestinationId]);

  const checkedVisibleCount = useMemo(
    () =>
      visiblePackingItems.filter((item) => checkedPackingKeys.has(item.key))
        .length,
    [visiblePackingItems, checkedPackingKeys]
  );

  const selectedDestination = useMemo(
    () =>
      orderedDestinations.find((d) => d.id === selectedDestinationId) ?? null,
    [orderedDestinations, selectedDestinationId]
  );

  const dateDraftIsForecast = useMemo(() => {
    if (!destArrivalDate || !destDepartureDate || destArrivalDate > destDepartureDate) {
      return null;
    }
    return isWindowWithin16DayForecast(destArrivalDate, destDepartureDate);
  }, [destArrivalDate, destDepartureDate]);

  const showCityDropdown =
    citySearchOpen && citySearchQuery.trim().length > 0;

  // Initial loading state
  if (travelLoading && travelPlans.length === 0) {
    return (
      <div className="flex w-full flex-col gap-4 pb-4" data-no-drag>
        <LoadingState message="正在加载您的旅行计划与行程天气评估..." />
      </div>
    );
  }

  return (
    <div className="flex w-full flex-col gap-4 pb-6" data-no-drag>
      {/* Top Header, Plan Selector Strip & Inline Create Form */}
      <GlassCard className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-sky-300/35 bg-gradient-to-br from-sky-400/30 to-indigo-500/30 text-sky-200 shadow-lg">
              <Compass className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base font-semibold tracking-tight text-white">
                  天气旅行规划
                </h1>
                <GlassBadge tone="info" className="tabular-nums">
                  {travelPlans.length} 个计划
                </GlassBadge>
              </div>
              <p className="mt-0.5 text-xs text-white/62">
                多站点路线地图、16 天实时数值预报与近 3 年历史气候统计自动判别、跨城市对比及智能行李清单
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <GlassButton
              type="button"
              variant="primary"
              size="sm"
              onClick={() => {
                setShowNewPlanForm((prev) => !prev);
                setNewPlanError(null);
              }}
            >
              <span>+ 新建旅行计划</span>
            </GlassButton>

            {activePlan && (
              <>
                <GlassButton
                  type="button"
                  size="sm"
                  disabled={
                    refreshingWeather ||
                    travelLoading ||
                    orderedDestinations.length === 0
                  }
                  onClick={() => void handleRefreshPlanWeather()}
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${
                      refreshingWeather ? "animate-spin text-sky-300" : ""
                    }`}
                  />
                  <span>
                    {refreshingWeather ? "正在刷新..." : "刷新全行程天气"}
                  </span>
                </GlassButton>

                {confirmDeletePlanId === activePlan.id ? (
                  <div className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/40 bg-rose-500/20 px-2 py-1">
                    <span className="text-[11px] font-medium text-rose-100">
                      确认删除？
                    </span>
                    <GlassButton
                      type="button"
                      variant="danger"
                      size="sm"
                      loading={deletingPlan}
                      onClick={() => void handleDeleteActivePlan()}
                      className="h-6 px-2 text-[11px]"
                    >
                      删除
                    </GlassButton>
                    <GlassButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={deletingPlan}
                      onClick={() => setConfirmDeletePlanId(null)}
                      className="h-6 px-2 text-[11px]"
                    >
                      取消
                    </GlassButton>
                  </div>
                ) : (
                  <GlassButton
                    type="button"
                    variant="danger"
                    size="sm"
                    disabled={deletingPlan}
                    onClick={() => void handleDeleteActivePlan()}
                    title="删除当前旅行计划"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>删除计划</span>
                  </GlassButton>
                )}
              </>
            )}
          </div>
        </div>

        {/* Inline New Travel Plan Creation Form */}
        {showNewPlanForm && (
          <form
            onSubmit={(e) => void handleCreatePlan(e)}
            className="mt-4 rounded-2xl border border-sky-300/28 bg-slate-950/45 p-4"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-sky-100">
                <Sparkles className="h-3.5 w-3.5 text-sky-300" />
                <span>新建旅行计划</span>
              </div>
              <button
                type="button"
                onClick={() => setShowNewPlanForm(false)}
                aria-label="关闭新建表单"
                className="rounded-lg p-1 text-white/55 transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="md:col-span-4">
                <label className="mb-1 block text-[11px] font-medium text-white/70">
                  计划名称 *
                </label>
                <input
                  type="text"
                  value={newPlanTitle}
                  onChange={(e) => setNewPlanTitle(e.target.value)}
                  placeholder="例如：京都·大阪·奈良赏枫之旅"
                  className="glass-input w-full px-3 py-2 text-xs text-white"
                  required
                />
              </div>

              <div className="md:col-span-3">
                <label className="mb-1 block text-[11px] font-medium text-white/70">
                  出发日期 *
                </label>
                <input
                  type="date"
                  value={newPlanStart}
                  onChange={(e) => {
                    const nextStart = e.target.value;
                    setNewPlanStart(nextStart);
                    if (newPlanEnd && nextStart > newPlanEnd) {
                      setNewPlanEnd(nextStart);
                    }
                  }}
                  className="glass-input w-full px-3 py-2 text-xs text-white tabular-nums [color-scheme:dark]"
                  required
                />
              </div>

              <div className="md:col-span-3">
                <label className="mb-1 block text-[11px] font-medium text-white/70">
                  返程日期 *
                </label>
                <input
                  type="date"
                  value={newPlanEnd}
                  min={newPlanStart}
                  onChange={(e) => setNewPlanEnd(e.target.value)}
                  className="glass-input w-full px-3 py-2 text-xs text-white tabular-nums [color-scheme:dark]"
                  required
                />
              </div>

              <div className="md:col-span-2 flex items-end">
                <GlassButton
                  type="submit"
                  variant="primary"
                  size="md"
                  loading={creatingPlan}
                  className="w-full"
                >
                  创建计划
                </GlassButton>
              </div>

              <div className="md:col-span-12">
                <label className="mb-1 block text-[11px] font-medium text-white/70">
                  行程备注（可选）
                </label>
                <input
                  type="text"
                  value={newPlanNotes}
                  onChange={(e) => setNewPlanNotes(e.target.value)}
                  placeholder="可记录航班信息、同行偏好或核心打卡目标..."
                  className="glass-input w-full px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            {newPlanError && (
              <p className="mt-2.5 flex items-center gap-1.5 text-xs text-rose-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{newPlanError}</span>
              </p>
            )}
          </form>
        )}

        {/* Horizontal Plan Selector Pills */}
        {travelPlans.length > 0 && (
          <div className="mt-3.5 flex items-center gap-2 overflow-x-auto pb-1 weather-scroll">
            {travelPlans.map((plan) => {
              const isActive = activePlan?.id === plan.id;
              const planAvg = getPlanAverageScore(plan);
              return (
                <button
                  key={plan.id}
                  type="button"
                  onClick={() => setActiveTravelPlanId(plan.id)}
                  className={`group flex shrink-0 items-center gap-2.5 rounded-2xl border px-3.5 py-2 text-left transition-all ${
                    isActive
                      ? "border-sky-300/55 bg-sky-500/20 shadow-[0_8px_22px_rgba(14,165,233,0.18)]"
                      : "border-white/12 bg-white/[0.05] hover:border-white/25 hover:bg-white/[0.11]"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`max-w-[180px] truncate text-xs font-semibold ${
                          isActive ? "text-white" : "text-white/85"
                        }`}
                      >
                        {plan.title}
                      </span>
                      <span className="rounded-full bg-white/12 px-1.5 py-0.5 text-[10px] font-medium text-white/75 tabular-nums">
                        {plan.destinations.length} 站
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-white/58 tabular-nums">
                      <Calendar className="h-3 w-3 text-white/45" />
                      <span>
                        {plan.startDate} ~ {plan.endDate}
                      </span>
                    </div>
                  </div>
                  {planAvg !== null && (
                    <span
                      className={`rounded-lg border px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                        getScoreMeta(planAvg).badgeClass
                      }`}
                    >
                      {planAvg}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </GlassCard>

      {/* Error State Banner */}
      {travelError && (
        <ErrorState
          compact
          title="旅行天气服务提示"
          message={travelError}
          onRetry={() => void loadTravelPlans()}
        />
      )}

      {/* Empty State: No Travel Plans Created Yet */}
      {!activePlan ? (
        <EmptyState
          title="尚未创建旅行计划"
          description="创建您的第一个多城市旅行计划，系统将自动区分 16 天实时数值预报与近 3 年历史气候统计，生成出行评分、跨城对比与智能行李清单。"
          action={
            <GlassButton
              type="button"
              variant="primary"
              size="md"
              onClick={() => setShowNewPlanForm(true)}
            >
              <Plus className="h-4 w-4" />
              <span>新建旅行计划</span>
            </GlassButton>
          }
        />
      ) : (
        <>
          {/* Active Plan Meta Strip & Add Destination Toggle */}
          <GlassCard className="relative z-20 !overflow-visible p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate text-sm font-semibold text-white">
                    {activePlan.title}
                  </h2>
                  <GlassBadge tone="default" className="tabular-nums">
                    <CalendarDays className="h-3 w-3" />
                    <span>
                      {activePlan.startDate} 至 {activePlan.endDate}（共{" "}
                      {countInclusiveDays(
                        activePlan.startDate,
                        activePlan.endDate
                      )}{" "}
                      天）
                    </span>
                  </GlassBadge>
                  {avgTripScore !== null && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                        getScoreMeta(avgTripScore).badgeClass
                      }`}
                    >
                      <span>行程均分 {avgTripScore}/100</span>
                    </span>
                  )}
                </div>
                {activePlan.notes && (
                  <p className="mt-1 text-xs text-white/62">
                    {activePlan.notes}
                  </p>
                )}
              </div>

              <GlassButton
                type="button"
                variant={showAddDestPanel ? "default" : "primary"}
                size="sm"
                onClick={() => setShowAddDestPanel((prev) => !prev)}
              >
                {showAddDestPanel ? (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" />
                    <span>收起添加面板</span>
                  </>
                ) : (
                  <>
                    <Plus className="h-3.5 w-3.5" />
                    <span>添加目的地站点</span>
                  </>
                )}
              </GlassButton>
            </div>

            {/* Add Destination Panel */}
            {showAddDestPanel && (
              <form
                onSubmit={(e) => void handleSubmitDestination(e)}
                className="mt-3.5 rounded-2xl border border-white/14 bg-slate-950/45 p-4"
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white/92">
                    <MapPin className="h-3.5 w-3.5 text-sky-300" />
                    <span>添加行程目的地（自动评估实时预报或历史气候）</span>
                  </div>

                  {dateDraftIsForecast !== null && (
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                        dateDraftIsForecast
                          ? "border-emerald-300/45 bg-emerald-500/20 text-emerald-100"
                          : "border-amber-300/45 bg-amber-500/20 text-amber-100"
                      }`}
                    >
                      {dateDraftIsForecast ? (
                        <>
                          <CheckCircle2 className="h-3 w-3 text-emerald-300" />
                          <span>命中 16 天实时数值预报窗口</span>
                        </>
                      ) : (
                        <>
                          <Info className="h-3 w-3 text-amber-300" />
                          <span>超出 16 天，将采用近 3 年历史气候统计参考</span>
                        </>
                      )}
                    </span>
                  )}
                </div>

                {/* Live City Search + Dates */}
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
                  <div
                    ref={searchContainerRef}
                    className="relative lg:col-span-6"
                  >
                    <label className="mb-1 block text-[11px] font-medium text-white/70">
                      搜索全球城市 *
                    </label>
                    <div className="relative flex items-center">
                      <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-white/48" />
                      <input
                        type="text"
                        value={citySearchQuery}
                        onFocus={() => {
                          if (citySearchQuery.trim().length > 0) {
                            setCitySearchOpen(true);
                          }
                        }}
                        onChange={(e) => setCitySearchQuery(e.target.value)}
                        placeholder="输入中英文城市名（如 京都、Tokyo、Paris）..."
                        aria-label="搜索旅行目的地城市"
                        className="glass-input w-full py-2 pl-9 pr-12 text-xs text-white"
                      />
                      <div className="absolute right-2 flex items-center gap-1">
                        {citySearching && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-300" />
                        )}
                        {citySearchQuery && (
                          <button
                            type="button"
                            onClick={() => {
                              setCitySearchQuery("");
                              setCitySearchOpen(false);
                            }}
                            aria-label="清空城市搜索"
                            className="rounded p-0.5 text-white/50 hover:bg-white/10 hover:text-white"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Search Dropdown */}
                    {showCityDropdown && (
                      <div className="glass-card-elevated absolute left-0 right-0 top-[calc(100%+6px)] z-50 overflow-hidden bg-slate-950/95 shadow-2xl">
                        <div className="flex items-center justify-between border-b border-white/10 px-3 py-1.5 text-[11px] text-white/55">
                          <span className="inline-flex items-center gap-1.5">
                            <Globe className="h-3 w-3 text-sky-300" />
                            <span>地理编码搜索结果</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setCitySearchOpen(false)}
                            className="text-white/50 hover:text-white"
                          >
                            关闭
                          </button>
                        </div>

                        <div className="max-h-60 overflow-y-auto weather-scroll p-1.5">
                          {citySearching ? (
                            <LoadingState
                              compact
                              message={`正在搜索「${citySearchQuery.trim()}」...`}
                            />
                          ) : citySearchError ? (
                            <div className="p-2 text-xs text-amber-200/90">
                              {citySearchError}
                            </div>
                          ) : citySearchResults.length === 0 &&
                            citySearchAttempted === citySearchQuery.trim() ? (
                            <div className="px-3 py-5 text-center text-xs text-white/60">
                              未找到与「{citySearchQuery.trim()}」匹配的城市
                            </div>
                          ) : (
                            <div className="space-y-1">
                              {citySearchResults.map((item) => {
                                const displayName =
                                  item.localName?.trim() || item.name;
                                const region = formatRegionLine(
                                  displayName,
                                  item.admin1,
                                  item.country
                                );
                                const key = `${item.name}|${item.countryCode}|${item.latitude.toFixed(3)}|${item.longitude.toFixed(3)}`;
                                return (
                                  <button
                                    key={key}
                                    type="button"
                                    onClick={() => handlePickSearchResult(item)}
                                    className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-white/12"
                                  >
                                    <div className="min-w-0">
                                      <div className="flex flex-wrap items-baseline gap-1.5">
                                        <span className="text-xs font-semibold text-white">
                                          {displayName}
                                        </span>
                                        <span className="text-[11px] text-sky-200/80">
                                          {region}
                                        </span>
                                      </div>
                                      <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-white/50 tabular-nums">
                                        <span>
                                          {formatCoordinates(
                                            item.latitude,
                                            item.longitude
                                          )}
                                        </span>
                                        <span>·</span>
                                        <span>{item.timezone || "auto"}</span>
                                      </div>
                                    </div>
                                    <span className="shrink-0 rounded-lg border border-sky-300/35 bg-sky-400/18 px-2 py-0.5 text-[11px] font-medium text-sky-100">
                                      选择
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Arrival Date */}
                  <div className="lg:col-span-3">
                    <label className="mb-1 block text-[11px] font-medium text-white/70">
                      抵达日期 *
                    </label>
                    <input
                      type="date"
                      value={destArrivalDate}
                      onChange={(e) => {
                        const nextArrival = e.target.value;
                        setDestArrivalDate(nextArrival);
                        if (destDepartureDate && nextArrival > destDepartureDate) {
                          setDestDepartureDate(nextArrival);
                        }
                      }}
                      className="glass-input w-full px-3 py-2 text-xs text-white tabular-nums [color-scheme:dark]"
                      required
                    />
                  </div>

                  {/* Departure Date */}
                  <div className="lg:col-span-3">
                    <label className="mb-1 block text-[11px] font-medium text-white/70">
                      离开日期 *
                    </label>
                    <input
                      type="date"
                      value={destDepartureDate}
                      min={destArrivalDate}
                      onChange={(e) => setDestDepartureDate(e.target.value)}
                      className="glass-input w-full px-3 py-2 text-xs text-white tabular-nums [color-scheme:dark]"
                      required
                    />
                  </div>
                </div>

                {/* Selected City Preview + Optional Notes + Submit Action */}
                <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-12">
                  <div className="lg:col-span-5">
                    {selectedCityDraft ? (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-sky-300/40 bg-sky-500/15 px-3 py-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                            <Check className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                            <span className="truncate">
                              已选：{selectedCityDraft.cityName}
                            </span>
                            <span className="truncate text-[11px] font-normal text-sky-200/80">
                              {formatRegionLine(
                                selectedCityDraft.cityName,
                                selectedCityDraft.admin1,
                                selectedCityDraft.country
                              )}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[10.5px] text-white/55 tabular-nums">
                            {formatCoordinates(
                              selectedCityDraft.latitude,
                              selectedCityDraft.longitude
                            )}{" "}
                            · {selectedCityDraft.timezone}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedCityDraft(null)}
                          aria-label="重新选择城市"
                          className="rounded-lg p-1 text-white/60 hover:bg-white/10 hover:text-white"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex h-full items-center rounded-xl border border-dashed border-white/18 bg-white/[0.03] px-3 py-2 text-[11.5px] text-white/52">
                        请通过上方搜索框或下方收藏城市选择目的地
                      </div>
                    )}
                  </div>

                  <div className="lg:col-span-4">
                    <input
                      type="text"
                      value={destNotes}
                      onChange={(e) => setDestNotes(e.target.value)}
                      placeholder="站点备注（可选，如：清水寺、岚山）..."
                      className="glass-input h-full w-full px-3 py-2 text-xs text-white"
                    />
                  </div>

                  <div className="lg:col-span-3 flex items-stretch">
                    <GlassButton
                      type="submit"
                      variant="primary"
                      size="md"
                      loading={submittingDest}
                      disabled={!selectedCityDraft || submittingDest}
                      className="h-full min-h-[38px] w-full"
                    >
                      {!submittingDest && <Plus className="h-3.5 w-3.5" />}
                      <span>
                        {submittingDest ? "正在评估天气..." : "添加站点并评估天气"}
                      </span>
                    </GlassButton>
                  </div>
                </div>

                {/* Quick-Pick from Favorite Cities */}
                {favoriteCities.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-2.5">
                    <span className="inline-flex items-center gap-1 text-[11px] text-white/55 mr-1">
                      <Star className="h-3 w-3 text-amber-300" />
                      <span>收藏城市快选：</span>
                    </span>
                    {favoriteCities.map((city) => {
                      const label = city.localName?.trim() || city.name;
                      const isPicked =
                        selectedCityDraft?.cityName === label &&
                        Math.abs(selectedCityDraft.latitude - city.latitude) <
                          0.01;
                      return (
                        <button
                          key={city.id}
                          type="button"
                          onClick={() => handlePickFavoriteCity(city)}
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            isPicked
                              ? "border-sky-300/60 bg-sky-400/25 text-white"
                              : "border-white/15 bg-white/[0.06] text-white/80 hover:border-white/30 hover:bg-white/14 hover:text-white"
                          }`}
                        >
                          <MapPin className="h-3 w-3 text-sky-300" />
                          <span>{label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {addDestError && (
                  <p className="mt-2.5 flex items-center gap-1.5 text-xs text-rose-300">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>{addDestError}</span>
                  </p>
                )}
              </form>
            )}
          </GlassCard>

          {/* Route Map + Destination Cards Workspace */}
          <div className="flex flex-col gap-4">
            {/* MapLibre Multi-Stop Route Map */}
            <div className="glass-card relative h-[340px] w-full overflow-hidden p-0 lg:h-[380px]">
              <TravelRouteMap
                destinations={orderedDestinations}
                selectedDestinationId={selectedDestinationId}
                onSelectDestination={(id) =>
                  setSelectedDestinationId((prev) => (prev === id ? null : id))
                }
                lowPowerMode={lowPowerMode}
              />
            </div>

            {/* Destination Cards Grid or Empty Stops Guidance */}
            {orderedDestinations.length === 0 ? (
              <EmptyState
                title="此计划还没有添加目的地"
                description="在上方搜索全球任意城市或点击收藏城市快选，添加第一站后即可在路线图上直观查看天气评分、逐日预报与行李建议。"
                action={
                  !showAddDestPanel ? (
                    <GlassButton
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => setShowAddDestPanel(true)}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>立即添加第一站</span>
                    </GlassButton>
                  ) : undefined
                }
              />
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-white">
                      行程站点天气卡片
                    </h3>
                    <GlassBadge className="tabular-nums">
                      共 {orderedDestinations.length} 站
                    </GlassBadge>
                    {selectedDestination && (
                      <button
                        type="button"
                        onClick={() => setSelectedDestinationId(null)}
                        className="inline-flex items-center gap-1 rounded-full border border-amber-300/40 bg-amber-500/18 px-2.5 py-0.5 text-[11px] text-amber-100 hover:bg-amber-500/28"
                      >
                        <span>已聚焦：{selectedDestination.cityName}</span>
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                  <span className="text-[11px] text-white/52">
                    点击卡片可在上方路线图中高亮聚焦对应站点
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2 2xl:grid-cols-3">
                  {orderedDestinations.map((dest, index) => {
                    const isSelected = dest.id === selectedDestinationId;
                    const weather = dest.weather;
                    const scoreMeta = weather
                      ? getScoreMeta(weather.weatherScore)
                      : null;
                    const daysCount = countInclusiveDays(
                      dest.arrivalDate,
                      dest.departureDate
                    );
                    const region = formatRegionLine(
                      dest.cityName,
                      dest.admin1,
                      dest.country
                    );
                    const isBest =
                      orderedDestinations.length >= 2 &&
                      bestWeatherStop?.id === dest.id;

                    return (
                      <GlassCard
                        key={dest.id}
                        onClick={() =>
                          setSelectedDestinationId((prev) =>
                            prev === dest.id ? null : dest.id
                          )
                        }
                        className={`flex flex-col justify-between gap-3 p-4 ${
                          isSelected
                            ? "border-amber-300/60 bg-amber-500/[0.11] shadow-[0_12px_32px_rgba(251,191,36,0.16)]"
                            : "hover:border-white/28"
                        }`}
                      >
                        {/* Card Top Header: Order Badge + City + Score Badge + Delete */}
                        <div className="space-y-2.5">
                          <div className="flex items-start justify-between gap-2.5">
                            <div className="flex min-w-0 items-start gap-2.5">
                              <span
                                className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-bold tabular-nums ${
                                  isSelected
                                    ? "border-white bg-gradient-to-br from-amber-400 to-amber-500 text-slate-950 shadow-[0_0_14px_rgba(251,191,36,0.75)]"
                                    : "border-sky-200/60 bg-gradient-to-br from-sky-400 to-blue-600 text-white shadow-[0_0_12px_rgba(56,189,248,0.5)]"
                                }`}
                              >
                                {index + 1}
                              </span>

                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <h4 className="truncate text-[15px] font-semibold text-white">
                                    {dest.cityName}
                                  </h4>
                                  {isBest && (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/50 bg-amber-400/20 px-2 py-0.5 text-[10px] font-semibold text-amber-100">
                                      <Award className="h-3 w-3 text-amber-300" />
                                      <span>最佳天气</span>
                                    </span>
                                  )}
                                </div>
                                <div className="truncate text-[11px] text-white/60">
                                  {region}
                                </div>
                                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-sky-200/85 tabular-nums">
                                  <Calendar className="h-3 w-3 text-sky-300/80" />
                                  <span>
                                    {dest.arrivalDate} ~ {dest.departureDate}
                                  </span>
                                  <span className="text-white/45">·</span>
                                  <span className="text-white/70">
                                    {daysCount} 天
                                  </span>
                                </div>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-start gap-1.5">
                              {weather && scoreMeta && (
                                <div
                                  className={`flex flex-col items-center rounded-2xl border px-2.5 py-1.5 text-center tabular-nums ${scoreMeta.badgeClass}`}
                                  title={`天气出行评分：${weather.weatherScore} / 100（${scoreMeta.label}）`}
                                >
                                  <div className="flex items-baseline gap-0.5 leading-none">
                                    <span className="text-lg font-bold">
                                      {weather.weatherScore}
                                    </span>
                                    <span className="text-[10px] opacity-75">
                                      /100
                                    </span>
                                  </div>
                                  <span className="mt-0.5 text-[10px] font-medium opacity-90">
                                    {scoreMeta.label}
                                  </span>
                                </div>
                              )}

                              <button
                                type="button"
                                disabled={deletingDestId === dest.id}
                                onClick={(e) =>
                                  void handleDeleteDestination(e, dest)
                                }
                                title={`移除站点 ${dest.cityName}`}
                                aria-label={`移除站点 ${dest.cityName}`}
                                className="rounded-xl p-1.5 text-white/45 transition-colors hover:bg-rose-500/25 hover:text-rose-200 disabled:opacity-40"
                              >
                                {deletingDestId === dest.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Trash2 className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </div>

                          {/* Unmistakable Data Provenance Badge (16-day Live Forecast vs Historical Climate) */}
                          {weather ? (
                            <div className="space-y-2">
                              <div className="flex flex-wrap items-center gap-2">
                                {!weather.isClimateEstimate ? (
                                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/50 bg-emerald-500/22 px-2.5 py-1 text-[11px] font-semibold text-emerald-100 shadow-[0_0_12px_rgba(16,185,129,0.2)]">
                                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" />
                                    <span>16 天实时数值预报</span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/55 bg-amber-500/24 px-2.5 py-1 text-[11px] font-semibold text-amber-100 shadow-[0_0_12px_rgba(245,158,11,0.22)]">
                                    <AlertTriangle className="h-3.5 w-3.5 text-amber-300" />
                                    <span>历史气候统计参考（非实时预报）</span>
                                  </span>
                                )}
                              </div>

                              {/* Mandatory Amber Disclaimer Banner for Historical Climate Estimates */}
                              {weather.isClimateEstimate && (
                                <div className="flex items-start gap-2 rounded-xl border border-amber-400/38 bg-amber-950/50 px-3 py-2 text-[11px] leading-relaxed text-amber-100/95">
                                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
                                  <span>
                                    {weather.disclaimer?.trim() ||
                                      DEFAULT_CLIMATE_DISCLAIMER}
                                  </span>
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-2 rounded-xl border border-white/12 bg-white/[0.05] px-3 py-2 text-xs text-white/65">
                              <span>暂无该站点天气评估数据</span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleRefreshPlanWeather();
                                }}
                                className="text-sky-300 hover:text-sky-200 font-medium"
                              >
                                刷新获取
                              </button>
                            </div>
                          )}

                          {/* Key Weather Metrics Grid */}
                          {weather && (
                            <div className="grid grid-cols-3 gap-2">
                              <div className="rounded-xl border border-white/10 bg-white/[0.06] px-2.5 py-2">
                                <div className="flex items-center gap-1 text-[10.5px] text-white/55">
                                  <Thermometer className="h-3 w-3 text-amber-300" />
                                  <span>日均高 / 低</span>
                                </div>
                                <div className="mt-1 text-xs font-semibold text-white tabular-nums">
                                  {formatTemperature(
                                    weather.avgTempMax,
                                    settings.temperatureUnit,
                                    true
                                  )}{" "}
                                  /{" "}
                                  <span className="text-sky-200">
                                    {formatTemperature(
                                      weather.avgTempMin,
                                      settings.temperatureUnit,
                                      true
                                    )}
                                  </span>
                                </div>
                              </div>

                              <div className="rounded-xl border border-white/10 bg-white/[0.06] px-2.5 py-2">
                                <div className="flex items-center gap-1 text-[10.5px] text-white/55">
                                  <CloudRain className="h-3 w-3 text-sky-300" />
                                  <span>降水日 / 总量</span>
                                </div>
                                <div className="mt-1 text-xs font-semibold text-white tabular-nums">
                                  {weather.rainyDays} 天 ·{" "}
                                  <span className="text-sky-200">
                                    {weather.totalPrecipMm !== null &&
                                    weather.totalPrecipMm !== undefined
                                      ? `${weather.totalPrecipMm.toFixed(1)}mm`
                                      : "--"}
                                  </span>
                                </div>
                              </div>

                              <div className="rounded-xl border border-white/10 bg-white/[0.06] px-2.5 py-2">
                                <div className="flex items-center gap-1 text-[10.5px] text-white/55">
                                  <Wind className="h-3 w-3 text-cyan-300" />
                                  <span>最大风速</span>
                                </div>
                                <div className="mt-1 text-xs font-semibold text-white tabular-nums">
                                  {formatWindSpeed(
                                    weather.maxWindKmh,
                                    settings.windSpeedUnit
                                  )}
                                </div>
                              </div>
                            </div>
                          )}

                          {/* Daily Weather Preview Pills */}
                          {weather && weather.daily.length > 0 && (
                            <div>
                              <div className="mb-1.5 flex items-center justify-between text-[10.5px] text-white/55">
                                <span>逐日天气预览</span>
                                <span className="tabular-nums">
                                  {weather.daily.length} 天
                                </span>
                              </div>
                              <div className="flex items-stretch gap-1.5 overflow-x-auto pb-1 weather-scroll">
                                {weather.daily.map((day) => {
                                  const { md, weekday } =
                                    formatShortDateWithWeekday(day.date);
                                  const wmo = getWmoInfo(day.weatherCode ?? 0, true);
                                  const hasRain =
                                    typeof day.precipMm === "number" &&
                                    day.precipMm >= 0.5;
                                  return (
                                    <div
                                      key={day.date}
                                      title={`${day.date} ${wmo.labelZh}`}
                                      className="flex min-w-[68px] shrink-0 flex-col items-center justify-between rounded-xl border border-white/10 bg-white/[0.06] px-2 py-1.5 text-center"
                                    >
                                      <span className="text-[10px] font-medium text-white/80 tabular-nums">
                                        {md}
                                      </span>
                                      <span className="text-[9.5px] text-white/48">
                                        {weekday}
                                      </span>
                                      <div className="my-1">
                                        <WeatherIcon
                                          weatherCode={day.weatherCode ?? 0}
                                          isDay
                                          size={22}
                                          animated={false}
                                        />
                                      </div>
                                      <div className="text-[10.5px] font-semibold text-white tabular-nums">
                                        {formatTemperature(
                                          day.tempMax,
                                          settings.temperatureUnit
                                        )}
                                        <span className="mx-0.5 text-white/35">
                                          /
                                        </span>
                                        <span className="text-sky-200/85">
                                          {formatTemperature(
                                            day.tempMin,
                                            settings.temperatureUnit
                                          )}
                                        </span>
                                      </div>
                                      {hasRain ? (
                                        <span className="mt-0.5 text-[9.5px] font-medium text-sky-300 tabular-nums">
                                          {day.precipMm?.toFixed(1)}mm
                                        </span>
                                      ) : (
                                        <span className="mt-0.5 truncate max-w-[60px] text-[9.5px] text-white/50">
                                          {wmo.labelZh}
                                        </span>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Summary & User Notes Footer */}
                        {(weather?.summary || dest.notes) && (
                          <div className="space-y-1.5 border-t border-white/10 pt-2.5 text-[11.5px] leading-relaxed">
                            {weather?.summary && (
                              <p className="text-white/75">{weather.summary}</p>
                            )}
                            {dest.notes && (
                              <p className="flex items-start gap-1.5 text-sky-200/80">
                                <FileText className="mt-0.5 h-3 w-3 shrink-0" />
                                <span>备注：{dest.notes}</span>
                              </p>
                            )}
                          </div>
                        )}
                      </GlassCard>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Side-by-Side Destination Comparison Panel (when >= 2 stops) */}
          {orderedDestinations.length >= 2 && (
            <GlassCard
              title="多站点天气横向对比"
              subtitle="并排对比各站出行评分、温差区间、降水及风力，自动高亮最佳天气目的地"
              icon={<Award className="h-3.5 w-3.5 text-amber-300" />}
              action={
                bestWeatherStop && bestWeatherStop.weather ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300/45 bg-emerald-500/20 px-3 py-1 text-[11px] font-semibold text-emerald-100">
                    <Award className="h-3.5 w-3.5 text-amber-300" />
                    <span>
                      最佳天气站点：{bestWeatherStop.cityName}（
                      {bestWeatherStop.weather.weatherScore} 分）
                    </span>
                  </span>
                ) : undefined
              }
            >
              {/* Quick Highlights Row */}
              {evaluatedStops.length >= 2 && (
                <div className="mb-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {bestWeatherStop && bestWeatherStop.weather && (
                    <div className="rounded-xl border border-emerald-300/35 bg-emerald-500/12 px-3 py-2.5">
                      <div className="text-[10.5px] font-medium text-emerald-200/80">
                        综合天气最优
                      </div>
                      <div className="mt-0.5 flex items-baseline justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-white">
                          {bestWeatherStop.cityName}
                        </span>
                        <span className="text-xs font-bold text-emerald-200 tabular-nums">
                          {bestWeatherStop.weather.weatherScore}/100
                        </span>
                      </div>
                    </div>
                  )}

                  {comparisonExtremes.warmest?.weather && (
                    <div className="rounded-xl border border-amber-300/25 bg-amber-500/10 px-3 py-2.5">
                      <div className="text-[10.5px] font-medium text-amber-200/80">
                        白天最温暖站点
                      </div>
                      <div className="mt-0.5 flex items-baseline justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-white">
                          {comparisonExtremes.warmest.cityName}
                        </span>
                        <span className="text-xs font-semibold text-amber-200 tabular-nums">
                          均高{" "}
                          {formatTemperature(
                            comparisonExtremes.warmest.weather.avgTempMax,
                            settings.temperatureUnit,
                            true
                          )}
                        </span>
                      </div>
                    </div>
                  )}

                  {comparisonExtremes.driest?.weather && (
                    <div className="rounded-xl border border-sky-300/25 bg-sky-500/10 px-3 py-2.5">
                      <div className="text-[10.5px] font-medium text-sky-200/80">
                        降水最少站点
                      </div>
                      <div className="mt-0.5 flex items-baseline justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-white">
                          {comparisonExtremes.driest.cityName}
                        </span>
                        <span className="text-xs font-semibold text-sky-200 tabular-nums">
                          {comparisonExtremes.driest.weather.rainyDays} 天 ·{" "}
                          {comparisonExtremes.driest.weather.totalPrecipMm?.toFixed(
                            1
                          ) ?? "0.0"}
                          mm
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Comparison Table / Side-by-Side Matrix */}
              <div className="overflow-x-auto weather-scroll">
                <div className="min-w-[620px] space-y-2">
                  <div className="grid grid-cols-12 gap-3 px-3 text-[11px] font-medium text-white/50">
                    <div className="col-span-3">站点 / 数据来源</div>
                    <div className="col-span-3">天气评分 (0–100)</div>
                    <div className="col-span-3">温差区间（日均低~高）</div>
                    <div className="col-span-2">降水日 / 总量</div>
                    <div className="col-span-1 text-right">最大风</div>
                  </div>

                  {orderedDestinations.map((dest, idx) => {
                    const w = dest.weather;
                    const isBest = bestWeatherStop?.id === dest.id;
                    const isSelected = selectedDestinationId === dest.id;
                    const scoreMeta = w ? getScoreMeta(w.weatherScore) : null;

                    const barLeftPct =
                      w?.avgTempMin != null
                        ? Math.max(
                            0,
                            Math.min(
                              100,
                              ((w.avgTempMin - comparisonExtremes.globalMin) /
                                comparisonExtremes.span) *
                                100
                            )
                          )
                        : 0;
                    const barRightPct =
                      w?.avgTempMax != null
                        ? Math.max(
                            barLeftPct + 6,
                            Math.min(
                              100,
                              ((w.avgTempMax - comparisonExtremes.globalMin) /
                                comparisonExtremes.span) *
                                100
                            )
                          )
                        : 100;

                    return (
                      <button
                        key={dest.id}
                        type="button"
                        onClick={() => setSelectedDestinationId(dest.id)}
                        className={`grid w-full grid-cols-12 items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-all ${
                          isBest
                            ? "border-emerald-300/45 bg-emerald-500/[0.12] hover:bg-emerald-500/[0.18]"
                            : isSelected
                              ? "border-amber-300/50 bg-amber-500/[0.12]"
                              : "border-white/10 bg-white/[0.04] hover:border-white/22 hover:bg-white/[0.09]"
                        }`}
                      >
                        <div className="col-span-3 min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-500/30 text-[10px] font-bold text-sky-100 tabular-nums">
                              {idx + 1}
                            </span>
                            <span className="truncate text-xs font-semibold text-white">
                              {dest.cityName}
                            </span>
                            {isBest && (
                              <Award className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                            )}
                          </div>
                          <div className="mt-1 flex items-center gap-1.5">
                            {w ? (
                              <span
                                className={`inline-block rounded-full px-1.5 py-0.5 text-[9.5px] font-medium ${
                                  w.isClimateEstimate
                                    ? "bg-amber-500/22 text-amber-200"
                                    : "bg-emerald-500/22 text-emerald-200"
                                }`}
                              >
                                {w.isClimateEstimate ? "历史气候参考" : "16天实时预报"}
                              </span>
                            ) : (
                              <span className="text-[10px] text-white/45">
                                未评估
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="col-span-3">
                          {w && scoreMeta ? (
                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-xs tabular-nums">
                                <span
                                  className={`font-bold ${scoreMeta.textClass}`}
                                >
                                  {w.weatherScore} 分
                                </span>
                                <span className="text-[10.5px] text-white/55">
                                  {scoreMeta.label}
                                </span>
                              </div>
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/12">
                                <div
                                  className={`h-full rounded-full bg-gradient-to-r ${scoreMeta.barClass}`}
                                  style={{
                                    width: `${Math.max(4, Math.min(100, w.weatherScore))}%`,
                                  }}
                                />
                              </div>
                            </div>
                          ) : (
                            <span className="text-xs text-white/45">--</span>
                          )}
                        </div>

                        <div className="col-span-3">
                          {w ? (
                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[11px] font-medium tabular-nums">
                                <span className="text-sky-200">
                                  {formatTemperature(
                                    w.avgTempMin,
                                    settings.temperatureUnit,
                                    true
                                  )}
                                </span>
                                <span className="text-amber-200">
                                  {formatTemperature(
                                    w.avgTempMax,
                                    settings.temperatureUnit,
                                    true
                                  )}
                                </span>
                              </div>
                              <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/12">
                                <div
                                  className="absolute top-0 bottom-0 rounded-full bg-gradient-to-r from-sky-400 via-emerald-300 to-amber-400"
                                  style={{
                                    left: `${barLeftPct}%`,
                                    width: `${Math.max(8, barRightPct - barLeftPct)}%`,
                                  }}
                                />
                              </div>
                            </div>
                          ) : (
                            <span className="text-xs text-white/45">--</span>
                          )}
                        </div>

                        <div className="col-span-2 text-xs text-white/85 tabular-nums">
                          {w ? (
                            <>
                              <span>{w.rainyDays} 天</span>
                              <span className="mx-1 text-white/35">·</span>
                              <span className="text-sky-200">
                                {w.totalPrecipMm?.toFixed(1) ?? "0.0"}mm
                              </span>
                            </>
                          ) : (
                            "--"
                          )}
                        </div>

                        <div className="col-span-1 text-right text-xs text-white/80 tabular-nums">
                          {w
                            ? formatWindSpeed(
                                w.maxWindKmh,
                                settings.windSpeedUnit
                              )
                            : "--"}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </GlassCard>
          )}

          {/* Travel Weather Report, Smart Packing Checklist & Activity Recommendations */}
          {orderedDestinations.length > 0 && (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
              {/* Left Column: Aggregated Interactive Smart Packing Checklist */}
              <GlassCard
                className="xl:col-span-5"
                title="智能行李准备清单"
                subtitle="自动汇总全行程各站点气象特征，支持逐项勾选核对"
                icon={<Briefcase className="h-3.5 w-3.5 text-sky-300" />}
                action={
                  aggregatedPacking.length > 0 ? (
                    <button
                      type="button"
                      onClick={handleResetPackingChecklist}
                      title="重置所有已勾选项"
                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.08] px-2 py-1 text-[11px] text-white/75 transition-colors hover:bg-white/15 hover:text-white"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>重置</span>
                    </button>
                  ) : undefined
                }
              >
                {/* Scope Filter & Progress Bar */}
                <div className="mb-3 space-y-2.5">
                  {selectedDestination && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPackingFilterSelectedOnly(false)}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          !packingFilterSelectedOnly
                            ? "bg-sky-400/25 text-white border border-sky-300/45"
                            : "bg-white/[0.06] text-white/65 border border-transparent hover:text-white"
                        }`}
                      >
                        全部站点 ({aggregatedPacking.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setPackingFilterSelectedOnly(true)}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          packingFilterSelectedOnly
                            ? "bg-amber-400/25 text-amber-100 border border-amber-300/45"
                            : "bg-white/[0.06] text-white/65 border border-transparent hover:text-white"
                        }`}
                      >
                        仅看 {selectedDestination.cityName}
                      </button>
                    </div>
                  )}

                  {visiblePackingItems.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-white/65 tabular-nums">
                        <span>打包完成进度</span>
                        <span className="font-semibold text-sky-200">
                          已准备 {checkedVisibleCount} /{" "}
                          {visiblePackingItems.length} 项
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/12">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-sky-400 to-emerald-400 transition-all duration-200"
                          style={{
                            width: `${
                              visiblePackingItems.length > 0
                                ? Math.round(
                                    (checkedVisibleCount /
                                      visiblePackingItems.length) *
                                      100
                                  )
                                : 0
                            }%`,
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Interactive Checklist Items */}
                {visiblePackingItems.length === 0 ? (
                  <div className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-6 text-center text-xs text-white/55">
                    暂无行李建议，请点击上方「刷新全行程天气」生成。
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1 weather-scroll">
                    {visiblePackingItems.map((item) => {
                      const isChecked = checkedPackingKeys.has(item.key);
                      return (
                        <button
                          key={item.key}
                          type="button"
                          role="checkbox"
                          aria-checked={isChecked}
                          onClick={() => handleTogglePackingItem(item.key)}
                          className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-all ${
                            isChecked
                              ? "border-emerald-300/30 bg-emerald-500/12 opacity-75"
                              : "border-white/12 bg-white/[0.05] hover:border-white/25 hover:bg-white/[0.1]"
                          }`}
                        >
                          <span className="mt-0.5 shrink-0">
                            {isChecked ? (
                              <CheckSquare className="h-4 w-4 text-emerald-300" />
                            ) : (
                              <Square className="h-4 w-4 text-white/45" />
                            )}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p
                              className={`text-xs leading-relaxed ${
                                isChecked
                                  ? "line-through text-white/55"
                                  : "text-white/92"
                              }`}
                            >
                              {item.text}
                            </p>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1">
                              {item.cities.map((city) => (
                                <span
                                  key={city}
                                  className="rounded-md border border-white/12 bg-white/[0.08] px-1.5 py-0.5 text-[10px] text-sky-200/90"
                                >
                                  {city}
                                </span>
                              ))}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </GlassCard>

              {/* Right Column: Travel Weather Report & Per-Stop Activity Recommendations */}
              <GlassCard
                className="xl:col-span-7"
                title="行程气象简报与逐站活动建议"
                subtitle="结合各站晴雨节奏、风力与温差定制户外与室内行程安排"
                icon={<Sparkles className="h-3.5 w-3.5 text-amber-300" />}
              >
                {/* Report Overview Summary Strip */}
                <div className="mb-3.5 rounded-2xl border border-white/12 bg-white/[0.05] p-3">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <GlassBadge tone="info" className="tabular-nums">
                      <Clock className="h-3 w-3" />
                      <span>
                        行程跨度{" "}
                        {countInclusiveDays(
                          activePlan.startDate,
                          activePlan.endDate
                        )}{" "}
                        天
                      </span>
                    </GlassBadge>

                    {forecastStopCount > 0 && (
                      <GlassBadge tone="success" className="tabular-nums">
                        <CheckCircle2 className="h-3 w-3" />
                        <span>{forecastStopCount} 站实时数值预报</span>
                      </GlassBadge>
                    )}

                    {climateEstimateStopCount > 0 && (
                      <GlassBadge tone="warning" className="tabular-nums">
                        <AlertTriangle className="h-3 w-3" />
                        <span>{climateEstimateStopCount} 站历史气候统计参考</span>
                      </GlassBadge>
                    )}
                  </div>

                  {climateEstimateStopCount > 0 && (
                    <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-amber-200/90">
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
                      <span>
                        当前行程中包含超出 16 天预报期限的站点，已自动切换至近 3 年同期历史气候统计均值（非实时预报），建议临近出发前 2 周内点击「刷新全行程天气」更新为实时数值预报。
                      </span>
                    </p>
                  )}
                </div>

                {/* Per-Stop Activity Advice List */}
                <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1 weather-scroll">
                  {orderedDestinations.map((dest, idx) => {
                    const weather = dest.weather;
                    const isSelected = dest.id === selectedDestinationId;
                    const scoreMeta = weather
                      ? getScoreMeta(weather.weatherScore)
                      : null;

                    return (
                      <div
                        key={dest.id}
                        className={`rounded-2xl border p-3.5 transition-all ${
                          isSelected
                            ? "border-amber-300/50 bg-amber-500/[0.1]"
                            : "border-white/12 bg-white/[0.04]"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-500/35 text-[11px] font-bold text-white tabular-nums">
                              {idx + 1}
                            </span>
                            <span className="text-xs font-semibold text-white">
                              {dest.cityName}
                            </span>
                            <span className="text-[11px] text-white/55 tabular-nums">
                              {dest.arrivalDate} ~ {dest.departureDate}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {weather && (
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                                  weather.isClimateEstimate
                                    ? "border-amber-300/45 bg-amber-500/20 text-amber-100"
                                    : "border-emerald-300/45 bg-emerald-500/20 text-emerald-100"
                                }`}
                              >
                                {weather.isClimateEstimate
                                  ? "历史气候统计参考"
                                  : "16 天实时数值预报"}
                              </span>
                            )}
                            {weather && scoreMeta && (
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[10.5px] font-bold tabular-nums ${scoreMeta.badgeClass}`}
                              >
                                {weather.weatherScore} 分
                              </span>
                            )}
                          </div>
                        </div>

                        {weather ? (
                          <div className="mt-2.5 space-y-2">
                            {weather.activities.length > 0 ? (
                              <ul className="space-y-1.5">
                                {weather.activities.map((advice, adviceIdx) => (
                                  <li
                                    key={`${dest.id}-act-${adviceIdx}`}
                                    className="flex items-start gap-2 text-xs leading-relaxed text-white/85"
                                  >
                                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-300" />
                                    <span>{advice}</span>
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <p className="text-xs text-white/55">
                                暂无该站活动建议
                              </p>
                            )}
                          </div>
                        ) : (
                          <p className="mt-2 text-xs text-white/55">
                            尚未获取天气数据，请点击「刷新全行程天气」生成活动建议。
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </GlassCard>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default TravelPlannerPage;
