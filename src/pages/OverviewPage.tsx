import React, { useId, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  ChevronRight,
  Clock,
  Cloud,
  CloudRain,
  Droplets,
  Eye,
  Gauge,
  Globe,
  MapPin,
  Navigation,
  RefreshCw,
  Sun,
  Sunrise,
  Sunset,
  Thermometer,
  TrendingUp,
  WifiOff,
  Wind,
} from "lucide-react";
import { WeatherIcon } from "@/animations/WeatherIcon";
import { DailyRangeBar } from "@/charts/DailyRangeBar";
import { HourlyTempChart } from "@/charts/HourlyTempChart";
import {
  EmptyState,
  ErrorState,
  GlassBadge,
  GlassButton,
  GlassCard,
  LoadingState,
} from "@/components/GlassPrimitives";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type { HourlyForecastPoint, WeatherAlert } from "@/types/weather";
import {
  formatCityDayLabel,
  formatCityHour,
  formatPressure,
  formatTemperature,
  formatUpdatedTime,
  formatVisibility,
  formatWindDirection,
  formatWindSpeed,
  getAqiCategory,
  getUvCategory,
} from "@/utils/units";
import { getWmoInfo } from "@/utils/wmo";

function sliceUpcomingHourly(
  hourly: HourlyForecastPoint[],
  currentTime: string,
  count: number
): HourlyForecastPoint[] {
  if (hourly.length === 0) return [];
  const currentHourKey = currentTime.slice(0, 13);
  const startIdx = hourly.findIndex((pt) => pt.time.slice(0, 13) >= currentHourKey);
  if (startIdx >= 0) {
    const sliced = hourly.slice(startIdx, startIdx + count);
    if (sliced.length > 0) return sliced;
  }
  return hourly.slice(0, count);
}

function formatUtcOffset(offsetSeconds: number): string {
  if (!Number.isFinite(offsetSeconds)) return "UTC";
  const sign = offsetSeconds >= 0 ? "+" : "-";
  const absSeconds = Math.abs(offsetSeconds);
  const hours = Math.floor(absSeconds / 3600);
  const minutes = Math.floor((absSeconds % 3600) / 60);
  if (minutes === 0) {
    return `UTC${sign}${hours}`;
  }
  return `UTC${sign}${hours}:${String(minutes).padStart(2, "0")}`;
}

function parseMinutesOfDay(isoLocal?: string | null): number | null {
  if (!isoLocal) return null;
  const match = isoLocal.match(/T(\d{2}):(\d{2})/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  return hours * 60 + minutes;
}

function formatDaylightDuration(
  sunrise?: string | null,
  sunset?: string | null
): string | null {
  const sr = parseMinutesOfDay(sunrise);
  const ss = parseMinutesOfDay(sunset);
  if (sr === null || ss === null || ss <= sr) return null;
  const totalMin = ss - sr;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${h}小时${m}分`;
}

function getSeverityRank(severity: string): number {
  switch (severity) {
    case "Extreme":
      return 4;
    case "Severe":
      return 3;
    case "Moderate":
      return 2;
    case "Minor":
      return 1;
    default:
      return 0;
  }
}

function getSeverityStyle(severity: string): {
  bannerClass: string;
  badgeClass: string;
  label: string;
} {
  switch (severity) {
    case "Extreme":
      return {
        bannerClass:
          "border-rose-400/45 bg-rose-500/20 hover:bg-rose-500/28 text-rose-50",
        badgeClass: "bg-rose-500/80 text-white border-rose-300/40",
        label: "极端预警",
      };
    case "Severe":
      return {
        bannerClass:
          "border-orange-400/45 bg-orange-500/20 hover:bg-orange-500/28 text-orange-50",
        badgeClass: "bg-orange-500/80 text-white border-orange-300/40",
        label: "严重预警",
      };
    case "Moderate":
      return {
        bannerClass:
          "border-amber-300/40 bg-amber-500/18 hover:bg-amber-500/26 text-amber-50",
        badgeClass: "bg-amber-500/75 text-slate-950 border-amber-200/50",
        label: "中度预警",
      };
    default:
      return {
        bannerClass:
          "border-sky-300/35 bg-sky-500/18 hover:bg-sky-500/26 text-sky-50",
        badgeClass: "bg-sky-400/75 text-slate-950 border-sky-200/45",
        label: "气象提示",
      };
  }
}

function getApparentInsight(temp: number, apparent: number): string {
  const diff = apparent - temp;
  if (diff <= -3) return "受风寒或低温影响，体感明显偏冷，外出注意保暖。";
  if (diff <= -1.2) return "微风带来凉意，体感略低于实际气温。";
  if (diff >= 3) return "湿度与热辐射叠加，体感较实际气温偏闷热。";
  if (diff >= 1.2) return "体感略高于实际气温，注意适时补水。";
  return "体感与实际气温接近，舒适度较均衡。";
}

function getHumidityLabel(humidity: number): string {
  if (humidity < 30) return "空气偏干燥";
  if (humidity <= 65) return "湿度体感舒适";
  if (humidity <= 80) return "空气较为湿润";
  return "湿度偏高，易感潮湿";
}

function getCloudCoverLabel(cloud: number): string {
  if (cloud < 15) return "晴空万里";
  if (cloud < 45) return "少云通透";
  if (cloud < 80) return "多云覆盖";
  return "阴云密布";
}

function getUvAdvice(uv: number | null): string {
  if (uv === null) return "暂无实时紫外线强度读数。";
  if (uv < 3) return "紫外线较弱，日常活动无需特别防护。";
  if (uv < 6) return "中等紫外线，正午外出建议佩戴墨镜或防晒。";
  if (uv < 8) return "紫外线较强，请涂抹 SPF30+ 防晒并减少直晒。";
  if (uv < 11) return "紫外线很强，尽量避免 10:00–16:00 暴晒。";
  return "极端紫外线，务必做好全面遮阳与物理防晒。";
}

function getPressureHint(hpa: number): { label: string; pct: number } {
  const pct = Math.min(100, Math.max(0, ((hpa - 980) / 60) * 100));
  if (hpa < 1005) return { label: "低压偏低", pct };
  if (hpa <= 1020) return { label: "标准气压", pct };
  return { label: "高压稳定", pct };
}

function getVisibilityHint(meters?: number | null): string {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) {
    return "暂无能见度观测";
  }
  if (meters >= 10000) return "视野极佳";
  if (meters >= 5000) return "视野良好";
  if (meters >= 2000) return "轻度雾霾或降雨影响";
  return "能见度偏低，行车注意安全";
}

function formatPollutant(value?: number | null, unit = "µg/m³"): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "--";
  }
  return `${Math.round(value * 10) / 10} ${unit}`;
}

interface CompassSvgProps {
  directionDeg: number;
}

const WindCompassSvg: React.FC<CompassSvgProps> = ({ directionDeg }) => {
  const safeDeg = Number.isFinite(directionDeg) ? directionDeg : 0;
  return (
    <svg
      viewBox="0 0 88 88"
      className="h-20 w-20 shrink-0"
      aria-label={`风向罗盘 ${Math.round(safeDeg)} 度`}
    >
      <circle
        cx="44"
        cy="44"
        r="36"
        fill="rgba(255,255,255,0.05)"
        stroke="rgba(255,255,255,0.18)"
        strokeWidth="1.2"
      />
      <circle
        cx="44"
        cy="44"
        r="31"
        fill="none"
        stroke="rgba(255,255,255,0.18)"
        strokeWidth="1"
        strokeDasharray="1.5 4.5"
      />
      <text
        x="44"
        y="15"
        textAnchor="middle"
        fill="rgba(255,255,255,0.75)"
        fontSize="8.5"
        fontWeight="600"
      >
        北
      </text>
      <text
        x="74"
        y="47"
        textAnchor="middle"
        fill="rgba(255,255,255,0.5)"
        fontSize="8"
      >
        东
      </text>
      <text
        x="44"
        y="79"
        textAnchor="middle"
        fill="rgba(255,255,255,0.5)"
        fontSize="8"
      >
        南
      </text>
      <text
        x="14"
        y="47"
        textAnchor="middle"
        fill="rgba(255,255,255,0.5)"
        fontSize="8"
      >
        西
      </text>

      <g transform={`rotate(${safeDeg} 44 44)`}>
        <line
          x1="44"
          y1="62"
          x2="44"
          y2="24"
          stroke="#38bdf8"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <polygon points="44,19 39.5,29 44,26.5 48.5,29" fill="#7dd3fc" />
        <circle
          cx="44"
          cy="62"
          r="2.6"
          fill="rgba(255,255,255,0.45)"
          stroke="rgba(56,189,248,0.8)"
          strokeWidth="1"
        />
      </g>

      <circle
        cx="44"
        cy="44"
        r="3.2"
        fill="#0f172a"
        stroke="rgba(255,255,255,0.85)"
        strokeWidth="1.5"
      />
    </svg>
  );
};

interface SunArcSvgProps {
  currentTime: string;
  sunrise?: string | null;
  sunset?: string | null;
}

const SunArcSvg: React.FC<SunArcSvgProps> = ({
  currentTime,
  sunrise,
  sunset,
}) => {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const dayGradId = `sun-arc-day-${uid}`;
  const fillGradId = `sun-arc-fill-${uid}`;

  const curMin = parseMinutesOfDay(currentTime);
  const srMin = parseMinutesOfDay(sunrise);
  const ssMin = parseMinutesOfDay(sunset);

  let isDaytimeProgress = false;
  let sunX = 90;
  let sunY = 54;

  if (curMin !== null && srMin !== null && ssMin !== null && ssMin > srMin) {
    if (curMin >= srMin && curMin <= ssMin) {
      isDaytimeProgress = true;
      const t = (curMin - srMin) / (ssMin - srMin);
      // Quadratic Bezier P0=(22,56), P1=(90,-10), P2=(158,56)
      const oneMinusT = 1 - t;
      sunX = oneMinusT * oneMinusT * 22 + 2 * oneMinusT * t * 90 + t * t * 158;
      sunY = oneMinusT * oneMinusT * 56 + 2 * oneMinusT * t * -10 + t * t * 56;
    } else if (curMin < srMin) {
      sunX = 16;
      sunY = 63;
    } else {
      sunX = 164;
      sunY = 63;
    }
  }

  return (
    <svg
      viewBox="0 0 180 76"
      className="h-[74px] w-full overflow-visible"
      aria-label="日出与日落太阳轨迹"
    >
      <defs>
        <linearGradient id={dayGradId} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#fb923c" stopOpacity="0.85" />
          <stop offset="50%" stopColor="#fde047" stopOpacity="1" />
          <stop offset="100%" stopColor="#f97316" stopOpacity="0.85" />
        </linearGradient>
        <linearGradient id={fillGradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fbbf24" stopOpacity="0.24" />
          <stop offset="100%" stopColor="#fbbf24" stopOpacity="0.0" />
        </linearGradient>
      </defs>

      {/* Subtle area fill under daytime arc */}
      <path d="M 22 56 Q 90 -10 158 56 Z" fill={`url(#${fillGradId})`} />

      {/* Night curve extensions below horizon */}
      <path
        d="M 8 66 Q 15 62 22 56"
        fill="none"
        stroke="rgba(148,163,184,0.35)"
        strokeWidth="1.5"
        strokeDasharray="2.5 3"
      />
      <path
        d="M 158 56 Q 165 62 172 66"
        fill="none"
        stroke="rgba(148,163,184,0.35)"
        strokeWidth="1.5"
        strokeDasharray="2.5 3"
      />

      {/* Horizon line */}
      <line
        x1="6"
        y1="56"
        x2="174"
        y2="56"
        stroke="rgba(255,255,255,0.22)"
        strokeWidth="1"
        strokeDasharray="3 3"
      />

      {/* Main daytime solar arc */}
      <path
        d="M 22 56 Q 90 -10 158 56"
        fill="none"
        stroke={`url(#${dayGradId})`}
        strokeWidth="2.4"
        strokeLinecap="round"
      />

      {/* Sunrise & Sunset anchor points */}
      <circle cx="22" cy="56" r="2.5" fill="#fb923c" />
      <circle cx="158" cy="56" r="2.5" fill="#f97316" />

      {/* Current Sun Position Marker */}
      {isDaytimeProgress ? (
        <g>
          <circle cx={sunX} cy={sunY} r="8" fill="rgba(253, 224, 71, 0.28)" />
          <circle
            cx={sunX}
            cy={sunY}
            r="4.5"
            fill="#fef08a"
            stroke="#ffffff"
            strokeWidth="1.5"
          />
        </g>
      ) : (
        <g>
          <circle cx={sunX} cy={sunY} r="6" fill="rgba(148, 163, 184, 0.2)" />
          <circle
            cx={sunX}
            cy={sunY}
            r="3.2"
            fill="#cbd5e1"
            stroke="rgba(15,23,42,0.75)"
            strokeWidth="1.2"
          />
        </g>
      )}
    </svg>
  );
};

export const OverviewPage: React.FC = () => {
  const cities = useWeatherStore((s) => s.cities);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const weatherByCity = useWeatherStore((s) => s.weatherByCity);
  const weatherLoading = useWeatherStore((s) => s.weatherLoading);
  const weatherError = useWeatherStore((s) => s.weatherError);
  const alertsByCity = useWeatherStore((s) => s.alertsByCity);
  const settings = useWeatherStore((s) => s.settings);
  const setActiveTab = useWeatherStore((s) => s.setActiveTab);
  const refreshActiveCity = useWeatherStore((s) => s.refreshActiveCity);
  const fetchWeather = useWeatherStore((s) => s.fetchWeather);

  const [showHourlyChart, setShowHourlyChart] = useState(true);

  const activeCity = useMemo(
    () => cities.find((c) => c.id === activeCityId) ?? null,
    [cities, activeCityId]
  );

  const bundle = activeCityId !== null ? weatherByCity[activeCityId] : undefined;
  const isLoading =
    activeCityId !== null ? Boolean(weatherLoading[activeCityId]) : false;
  const errorMessage =
    activeCityId !== null ? weatherError[activeCityId] ?? null : null;

  const activeAlerts = useMemo<WeatherAlert[]>(() => {
    if (activeCityId === null) return [];
    const list = alertsByCity[activeCityId]?.activeAlerts ?? [];
    return [...list].sort(
      (a, b) => getSeverityRank(b.severity) - getSeverityRank(a.severity)
    );
  }, [activeCityId, alertsByCity]);

  const shouldAnimate =
    settings.animationsEnabled && !settings.reduceMotion && !settings.lowPowerMode;

  const hourly24 = useMemo(() => {
    if (!bundle) return [];
    return sliceUpcomingHourly(bundle.hourly, bundle.current.time, 24);
  }, [bundle]);

  const daily7 = useMemo(() => {
    if (!bundle) return [];
    return bundle.daily.slice(0, 7);
  }, [bundle]);

  const { weekMin, weekMax } = useMemo(() => {
    if (daily7.length === 0) return { weekMin: 0, weekMax: 30 };
    let minVal = Infinity;
    let maxVal = -Infinity;
    for (const day of daily7) {
      if (day.temperature2mMin < minVal) minVal = day.temperature2mMin;
      if (day.temperature2mMax > maxVal) maxVal = day.temperature2mMax;
    }
    return {
      weekMin: Number.isFinite(minVal) ? minVal : 0,
      weekMax: Number.isFinite(maxVal) ? maxVal : 30,
    };
  }, [daily7]);

  // Empty state when no city has been configured
  if (!activeCity) {
    return (
      <div className="flex min-h-[420px] items-center justify-center">
        <EmptyState
          title="暂未选择关注城市"
          description="请先在城市管理中搜索添加城市，或开启自动定位获取当前位置天气。"
          action={
            <GlassButton
              type="button"
              variant="primary"
              size="sm"
              onClick={() => setActiveTab("cities")}
            >
              <MapPin className="h-4 w-4" />
              <span>前往城市管理</span>
            </GlassButton>
          }
        />
      </div>
    );
  }

  // Initial loading state (no cached weather yet)
  if (isLoading && !bundle) {
    return (
      <div className="flex min-h-[420px] items-center justify-center">
        <LoadingState message={`正在同步 ${activeCity.localName || activeCity.name} 实时天气...`} />
      </div>
    );
  }

  // Error state (no cached weather available)
  if (errorMessage && !bundle) {
    return (
      <div className="flex min-h-[420px] items-center justify-center">
        <ErrorState
          title="天气数据加载失败"
          message={errorMessage}
          onRetry={() => {
            if (activeCityId !== null) {
              void fetchWeather(activeCityId, true);
            }
          }}
        />
      </div>
    );
  }

  if (!bundle) {
    return (
      <div className="flex min-h-[420px] items-center justify-center">
        <EmptyState
          title="等待获取天气数据"
          description="点击下方按钮立即拉取最新气象信息。"
          action={
            <GlassButton
              type="button"
              size="sm"
              onClick={() => void refreshActiveCity()}
            >
              <RefreshCw className="h-4 w-4" />
              <span>立即刷新</span>
            </GlassButton>
          }
        />
      </div>
    );
  }

  const { current, airQuality } = bundle;
  const today = bundle.daily[0];
  const wmo = getWmoInfo(current.weatherCode, current.isDay);
  const tempUnit = settings.temperatureUnit;
  const windUnit = settings.windSpeedUnit;
  const unitLabel = tempUnit === "fahrenheit" ? "°F" : "°C";
  const regionLabel = [activeCity.admin1, activeCity.country]
    .filter(Boolean)
    .join(" · ");
  const currentHourKey = current.time.slice(0, 13);

  // UV metric calculations
  const uvVal =
    current.uvIndex !== null &&
    current.uvIndex !== undefined &&
    Number.isFinite(current.uvIndex)
      ? current.uvIndex
      : today?.uvIndexMax !== null &&
          today?.uvIndexMax !== undefined &&
          Number.isFinite(today.uvIndexMax)
        ? today.uvIndexMax
        : null;
  const isShowingTodayUvMax =
    (current.uvIndex === null || current.uvIndex === undefined) && uvVal !== null;
  const uvCat = getUvCategory(uvVal);
  const uvPct =
    uvVal !== null ? Math.min(100, Math.max(0, (uvVal / 11) * 100)) : 0;

  // Pressure & daylight calculations
  const pressureInfo = getPressureHint(current.pressureMsl);
  const sunriseText = today?.sunrise ? formatCityHour(today.sunrise) : "--:--";
  const sunsetText = today?.sunset ? formatCityHour(today.sunset) : "--:--";
  const daylightDuration = formatDaylightDuration(today?.sunrise, today?.sunset);

  // Air quality calculations
  const hasAirQuality =
    airQuality !== null &&
    airQuality !== undefined &&
    (airQuality.usAqi !== null && airQuality.usAqi !== undefined ||
      airQuality.europeanAqi !== null && airQuality.europeanAqi !== undefined ||
      airQuality.pm25 !== null && airQuality.pm25 !== undefined ||
      airQuality.pm10 !== null && airQuality.pm10 !== undefined);
  const primaryAqi = airQuality?.usAqi ?? airQuality?.europeanAqi ?? null;
  const aqiCat = getAqiCategory(primaryAqi);
  const aqiPct =
    primaryAqi !== null && Number.isFinite(primaryAqi)
      ? Math.min(100, Math.max(0, (primaryAqi / 300) * 100))
      : 0;

  const topAlert = activeAlerts[0] ?? null;
  const topAlertStyle = topAlert ? getSeverityStyle(topAlert.severity) : null;

  return (
    <div className="mx-auto max-w-[1060px] space-y-4 pb-6">
      {/* 1. Hero Header Card */}
      <GlassCard className="relative overflow-hidden p-5 sm:p-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 h-64 w-64 rounded-full bg-sky-400/15 blur-3xl"
        />

        {/* Top Meta Bar */}
        <div className="relative flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                {activeCity.localName || activeCity.name}
              </h1>
              {activeCity.isAutoLocated && (
                <span
                  title="自动定位城市"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-sky-400/20 text-sky-300"
                >
                  <Navigation className="h-3.5 w-3.5" />
                </span>
              )}
            </div>
            {regionLabel && (
              <p className="mt-0.5 text-xs text-white/65">{regionLabel}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <GlassBadge tone="info" className="text-[11px]">
              <Globe className="h-3 w-3 text-sky-300" />
              <span>
                {bundle.timezone} · {formatUtcOffset(bundle.utcOffsetSeconds)}
              </span>
            </GlassBadge>

            <GlassBadge className="text-[11px] text-white/75">
              <Clock className="h-3 w-3 text-white/60" />
              <span>
                更新于 {formatUpdatedTime(bundle.fetchedAt, bundle.timezone)}
              </span>
            </GlassBadge>

            <GlassButton
              type="button"
              size="sm"
              onClick={() => void refreshActiveCity()}
              disabled={isLoading}
              title="刷新当前城市天气"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? "animate-spin text-sky-300" : ""}`}
              />
              <span>{isLoading ? "刷新中" : "刷新"}</span>
            </GlassButton>
          </div>
        </div>

        {/* Main Hero Temperature & Condition */}
        <div className="relative mt-5 flex flex-wrap items-end justify-between gap-6">
          <div className="flex items-center gap-4 sm:gap-5">
            <WeatherIcon
              weatherCode={current.weatherCode}
              isDay={current.isDay}
              size={78}
              animated={shouldAnimate}
              className="shrink-0 drop-shadow-[0_8px_22px_rgba(0,0,0,0.28)]"
            />
            <div>
              <div className="flex items-start">
                <span className="text-6xl font-extralight leading-none tracking-tight text-white tabular-nums sm:text-7xl">
                  {formatTemperature(current.temperature2m, tempUnit)}
                </span>
                <span className="mt-1.5 ml-1 text-base font-light text-white/60">
                  {unitLabel}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2.5 text-sm">
                <span className="font-medium text-white/95">{wmo.labelZh}</span>
                <span className="text-white/35">·</span>
                <span className="text-white/75 tabular-nums">
                  体感 {formatTemperature(current.apparentTemperature, tempUnit)}
                </span>
              </div>
            </div>
          </div>

          {/* High / Low & Quick Highlight */}
          <div className="flex flex-col items-start gap-2 sm:items-end">
            {today && (
              <div className="inline-flex items-center gap-3 rounded-2xl border border-white/15 bg-white/[0.08] px-4 py-2 text-sm tabular-nums">
                <span className="text-white/90">
                  最高{" "}
                  <strong className="font-semibold text-amber-200">
                    {formatTemperature(today.temperature2mMax, tempUnit)}
                  </strong>
                </span>
                <span className="h-3.5 w-px bg-white/20" />
                <span className="text-white/85">
                  最低{" "}
                  <strong className="font-semibold text-sky-200">
                    {formatTemperature(today.temperature2mMin, tempUnit)}
                  </strong>
                </span>
              </div>
            )}
            <div className="flex items-center gap-3 text-xs text-white/65 tabular-nums">
              <span>湿度 {Math.round(current.relativeHumidity2m)}%</span>
              <span>·</span>
              <span>
                {formatWindDirection(current.windDirection10m, true)}{" "}
                {formatWindSpeed(current.windSpeed10m, windUnit)}
              </span>
            </div>
          </div>
        </div>
      </GlassCard>

      {/* 2. Stale / Offline Cache Banner */}
      {bundle.isStale && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/35 bg-amber-500/15 px-4 py-3 text-amber-50 backdrop-blur-md"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <WifiOff className="h-4 w-4 shrink-0 text-amber-300" />
            <div className="min-w-0">
              <p className="text-xs font-medium text-amber-100">
                当前显示本地缓存天气（数据可能已过期）
              </p>
              <p className="mt-0.5 text-[11px] text-amber-200/80">
                {bundle.warningMessage ||
                  "网络暂时不可用或气象接口响应超时，恢复连接后可点击刷新同步最新实况。"}
              </p>
            </div>
          </div>
          <GlassButton
            type="button"
            size="sm"
            onClick={() => void refreshActiveCity()}
            disabled={isLoading}
            className="shrink-0"
          >
            立即重试
          </GlassButton>
        </div>
      )}

      {/* 3. Active Weather Alert Banner */}
      {topAlert && topAlertStyle && (
        <button
          type="button"
          onClick={() => setActiveTab("alerts")}
          className={`group flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left backdrop-blur-md transition-all ${topAlertStyle.bannerClass}`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-black/20">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${topAlertStyle.badgeClass}`}
                >
                  {topAlertStyle.label}
                </span>
                <span className="truncate text-sm font-semibold">
                  {topAlert.event || topAlert.headline}
                </span>
                {activeAlerts.length > 1 && (
                  <span className="rounded-full bg-white/15 px-2 py-0.5 text-[11px] tabular-nums">
                    共 {activeAlerts.length} 条生效预警
                  </span>
                )}
              </div>
              {topAlert.headline && topAlert.headline !== topAlert.event && (
                <p className="mt-0.5 truncate text-xs opacity-85">
                  {topAlert.headline}
                </p>
              )}
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium opacity-90 group-hover:translate-x-0.5 transition-transform">
            <span>查看详情</span>
            <ChevronRight className="h-4 w-4" />
          </span>
        </button>
      )}

      {/* 4. 24-Hour Forecast Glass Card */}
      <GlassCard className="p-4 sm:p-5">
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-sky-300" />
            <h2 className="text-sm font-semibold tracking-tight text-white/95">
              24小时逐小时预报
            </h2>
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-white/65">
              当地时间 · {bundle.timezone}
            </span>
          </div>

          <GlassButton
            type="button"
            size="sm"
            onClick={() => setShowHourlyChart((prev) => !prev)}
          >
            <TrendingUp className="h-3.5 w-3.5 text-amber-300" />
            <span>{showHourlyChart ? "收起温度曲线" : "展开温度曲线"}</span>
          </GlassButton>
        </div>

        {/* Horizontal Scrollable 24h Cards */}
        {hourly24.length === 0 ? (
          <div className="rounded-xl bg-white/5 py-6 text-center text-xs text-white/55">
            暂无逐小时预报数据
          </div>
        ) : (
          <div className="flex gap-2 overflow-x-auto pb-2 weather-scroll">
            {hourly24.map((pt, idx) => {
              const isNow = idx === 0 && pt.time.slice(0, 13) === currentHourKey;
              const prob =
                pt.precipitationProbability !== null &&
                pt.precipitationProbability !== undefined &&
                Number.isFinite(pt.precipitationProbability)
                  ? Math.round(pt.precipitationProbability)
                  : 0;
              return (
                <div
                  key={pt.time}
                  className={`flex min-w-[72px] shrink-0 flex-col items-center justify-between gap-1.5 rounded-2xl border px-2.5 py-3 transition-colors ${
                    isNow
                      ? "border-sky-300/35 bg-white/18 shadow-sm"
                      : "border-white/10 bg-white/[0.06] hover:bg-white/12"
                  }`}
                >
                  <span
                    className={`text-[11px] tabular-nums ${
                      isNow ? "font-semibold text-white" : "text-white/70"
                    }`}
                  >
                    {isNow ? "现在" : formatCityHour(pt.time)}
                  </span>

                  <WeatherIcon
                    weatherCode={pt.weatherCode}
                    isDay={pt.isDay}
                    size={26}
                    animated={false}
                  />

                  <span
                    className={`h-3.5 text-[10px] font-medium tabular-nums ${
                      prob >= 15 ? "text-sky-300" : "text-transparent select-none"
                    }`}
                  >
                    {prob >= 15 ? `${prob}%` : "0%"}
                  </span>

                  <span className="text-sm font-semibold text-white tabular-nums">
                    {formatTemperature(pt.temperature2m, tempUnit)}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Toggleable Recharts Temperature Curve */}
        <AnimatePresence initial={false}>
          {showHourlyChart && hourly24.length > 0 && (
            <motion.div
              initial={settings.reduceMotion ? { opacity: 1 } : { opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={settings.reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
              transition={{ duration: settings.reduceMotion ? 0.01 : 0.2 }}
              className="overflow-hidden"
            >
              <div className="mt-3 border-t border-white/10 pt-3">
                <HourlyTempChart
                  hourly={hourly24}
                  temperatureUnit={tempUnit}
                  height={195}
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </GlassCard>

      {/* 5. 7-Day Forecast Preview Glass Card */}
      <GlassCard className="p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-sky-300" />
            <h2 className="text-sm font-semibold tracking-tight text-white/95">
              7日天气预报
            </h2>
          </div>

          <GlassButton
            type="button"
            size="sm"
            onClick={() => setActiveTab("forecast")}
          >
            <span>查看 16 天完整预报</span>
            <ArrowRight className="h-3.5 w-3.5 text-sky-300" />
          </GlassButton>
        </div>

        {daily7.length === 0 ? (
          <div className="rounded-xl bg-white/5 py-6 text-center text-xs text-white/55">
            暂无多日预报数据
          </div>
        ) : (
          <div className="divide-y divide-white/10">
            {daily7.map((day, idx) => {
              const dayWmo = getWmoInfo(day.weatherCode, true);
              const probMax =
                day.precipitationProbabilityMax !== null &&
                day.precipitationProbabilityMax !== undefined &&
                Number.isFinite(day.precipitationProbabilityMax)
                  ? Math.round(day.precipitationProbabilityMax)
                  : 0;
              const shortDate = day.date.length >= 10 ? day.date.slice(5).replace("-", "/") : day.date;

              return (
                <div
                  key={day.date}
                  className="flex items-center gap-3 py-2.5 first:pt-1 last:pb-1"
                >
                  <div className="w-20 shrink-0">
                    <div className="text-sm font-medium text-white/95">
                      {formatCityDayLabel(day.date, idx, true)}
                    </div>
                    <div className="text-[11px] text-white/50 tabular-nums">
                      {shortDate}
                    </div>
                  </div>

                  <div className="flex w-20 shrink-0 items-center gap-2">
                    <WeatherIcon
                      weatherCode={day.weatherCode}
                      isDay={true}
                      size={26}
                      animated={shouldAnimate && idx === 0}
                    />
                    {probMax >= 15 && (
                      <span className="text-[11px] font-medium text-sky-300 tabular-nums">
                        {probMax}%
                      </span>
                    )}
                  </div>

                  <span className="hidden w-24 shrink-0 truncate text-xs text-white/65 sm:block">
                    {dayWmo.labelZh}
                  </span>

                  <div className="flex flex-1 items-center gap-3">
                    <span className="w-9 shrink-0 text-right text-sm text-white/60 tabular-nums">
                      {formatTemperature(day.temperature2mMin, tempUnit)}
                    </span>
                    <div className="flex-1">
                      <DailyRangeBar
                        min={day.temperature2mMin}
                        max={day.temperature2mMax}
                        globalMin={weekMin}
                        globalMax={weekMax}
                        current={idx === 0 ? current.temperature2m : undefined}
                      />
                    </div>
                    <span className="w-9 shrink-0 text-left text-sm font-semibold text-white tabular-nums">
                      {formatTemperature(day.temperature2mMax, tempUnit)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </GlassCard>

      {/* 6. Comprehensive Apple Weather Metrics Grid (8 Glass Cards) */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {/* Card 1: 体感温度 */}
        <GlassCard className="flex flex-col justify-between p-4">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-white/55">
            <Thermometer className="h-3.5 w-3.5 text-amber-300" />
            <span>体感温度</span>
          </div>
          <div className="my-3">
            <div className="text-3xl font-light text-white tabular-nums">
              {formatTemperature(current.apparentTemperature, tempUnit, true)}
            </div>
            <div className="mt-1 text-xs text-white/60 tabular-nums">
              实际气温 {formatTemperature(current.temperature2m, tempUnit, true)}
            </div>
          </div>
          <p className="text-xs leading-relaxed text-white/70">
            {getApparentInsight(current.temperature2m, current.apparentTemperature)}
          </p>
        </GlassCard>

        {/* Card 2: 相对湿度与云量 */}
        <GlassCard className="flex flex-col justify-between p-4">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-white/55">
            <Droplets className="h-3.5 w-3.5 text-sky-300" />
            <span>相对湿度与云量</span>
          </div>
          <div className="my-2.5 space-y-2.5">
            <div className="flex items-baseline justify-between">
              <span className="text-3xl font-light text-white tabular-nums">
                {Math.round(current.relativeHumidity2m)}%
              </span>
              <span className="text-xs text-sky-200/90">
                {getHumidityLabel(current.relativeHumidity2m)}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
              <div
                className="h-full rounded-full bg-gradient-to-r from-sky-400 to-cyan-200"
                style={{
                  width: `${Math.min(100, Math.max(0, current.relativeHumidity2m))}%`,
                }}
              />
            </div>
          </div>
          <div className="flex items-center justify-between border-t border-white/10 pt-2.5 text-xs text-white/75">
            <span className="inline-flex items-center gap-1.5">
              <Cloud className="h-3.5 w-3.5 text-white/60" />
              <span>云量 {Math.round(current.cloudCover)}%</span>
            </span>
            <span className="text-white/55">
              {getCloudCoverLabel(current.cloudCover)}
            </span>
          </div>
        </GlassCard>

        {/* Card 3: 紫外线指数 */}
        <GlassCard className="flex flex-col justify-between p-4">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-white/55">
            <span className="inline-flex items-center gap-1.5">
              <Sun className="h-3.5 w-3.5 text-yellow-300" />
              <span>紫外线指数</span>
            </span>
            {isShowingTodayUvMax && (
              <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] normal-case text-white/65">
                今日峰值
              </span>
            )}
          </div>
          <div className="my-2.5 space-y-2.5">
            <div className="flex items-baseline gap-2.5">
              <span className="text-3xl font-light text-white tabular-nums">
                {uvVal !== null ? uvVal.toFixed(1) : "--"}
              </span>
              <span
                className="rounded-full px-2 py-0.5 text-xs font-medium"
                style={{
                  backgroundColor: `${uvCat.color}24`,
                  color: uvCat.color,
                  border: `1px solid ${uvCat.color}55`,
                }}
              >
                {uvCat.label}
              </span>
            </div>

            {/* UV Rainbow Spectrum Bar */}
            <div className="relative h-2 w-full rounded-full bg-white/15">
              <div
                className="h-full w-full rounded-full"
                style={{
                  background:
                    "linear-gradient(90deg, #4ade80 0%, #facc15 28%, #fb923c 55%, #f87171 78%, #c084fc 100%)",
                }}
              />
              {uvVal !== null && (
                <span
                  className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white ring-2 ring-slate-950/70"
                  style={{
                    left: `${uvPct}%`,
                    boxShadow: "0 0 8px rgba(255,255,255,0.9)",
                  }}
                />
              )}
            </div>
          </div>
          <p className="text-xs leading-relaxed text-white/70">
            {getUvAdvice(uvVal)}
          </p>
        </GlassCard>

        {/* Card 4: 风速、阵风与风向 */}
        <GlassCard className="flex flex-col justify-between p-4">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-white/55">
            <Wind className="h-3.5 w-3.5 text-teal-300" />
            <span>风速与风向</span>
          </div>
          <div className="my-2 flex items-center justify-between gap-2">
            <div className="space-y-1.5 min-w-0">
              <div className="text-2xl font-light text-white tabular-nums">
                {formatWindSpeed(current.windSpeed10m, windUnit)}
              </div>
              <div className="text-xs text-white/70 tabular-nums">
                阵风 {formatWindSpeed(current.windGusts10m, windUnit)}
              </div>
              <div className="text-xs text-sky-200/90 tabular-nums">
                {formatWindDirection(current.windDirection10m, true)} ·{" "}
                {Math.round(current.windDirection10m)}°
              </div>
            </div>
            <WindCompassSvg directionDeg={current.windDirection10m} />
          </div>
        </GlassCard>

        {/* Card 5: 实时降水 */}
        <GlassCard className="flex flex-col justify-between p-4">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-white/55">
            <CloudRain className="h-3.5 w-3.5 text-blue-300" />
            <span>实时降水</span>
          </div>
          <div className="my-2.5">
            <div className="flex items-baseline gap-1.5">
              <span className="text-3xl font-light text-white tabular-nums">
                {current.precipitation.toFixed(1)}
              </span>
              <span className="text-xs text-white/60">mm</span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[11px] tabular-nums">
            <div className="rounded-xl bg-white/[0.06] px-2.5 py-1.5">
              <span className="text-white/55">降雨 </span>
              <span className="font-medium text-white/90">
                {current.rain.toFixed(1)} mm
              </span>
            </div>
            <div className="rounded-xl bg-white/[0.06] px-2.5 py-1.5">
              <span className="text-white/55">阵雨 </span>
              <span className="font-medium text-white/90">
                {current.showers.toFixed(1)} mm
              </span>
            </div>
            <div className="rounded-xl bg-white/[0.06] px-2.5 py-1.5">
              <span className="text-white/55">降雪 </span>
              <span className="font-medium text-white/90">
                {current.snowfall.toFixed(1)} cm
              </span>
            </div>
            <div className="rounded-xl bg-white/[0.06] px-2.5 py-1.5">
              <span className="text-white/55">今日 </span>
              <span className="font-medium text-sky-200">
                {(today?.precipitationSum ?? 0).toFixed(1)} mm
              </span>
            </div>
          </div>
        </GlassCard>

        {/* Card 6: 气压与能见度 */}
        <GlassCard className="flex flex-col justify-between p-4">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-white/55">
            <Gauge className="h-3.5 w-3.5 text-indigo-300" />
            <span>气压与能见度</span>
          </div>
          <div className="my-2.5 space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-2xl font-light text-white tabular-nums">
                {formatPressure(current.pressureMsl)}
              </span>
              <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-white/75">
                {pressureInfo.label}
              </span>
            </div>
            <div className="relative h-1.5 w-full rounded-full bg-white/15">
              <div
                className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-indigo-300 ring-2 ring-slate-950/70"
                style={{ left: `${pressureInfo.pct}%` }}
              />
            </div>
          </div>
          <div className="border-t border-white/10 pt-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 text-white/75">
                <Eye className="h-3.5 w-3.5 text-sky-300" />
                <span>能见度</span>
              </span>
              <span className="font-medium text-white tabular-nums">
                {formatVisibility(current.visibility)}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-white/55">
              {getVisibilityHint(current.visibility)}
            </p>
          </div>
        </GlassCard>

        {/* Card 7: 日出与日落 */}
        <GlassCard className="flex flex-col justify-between p-4">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-white/55">
            <span className="inline-flex items-center gap-1.5">
              <Sunrise className="h-3.5 w-3.5 text-amber-300" />
              <span>日出与日落</span>
            </span>
            {daylightDuration && (
              <span className="normal-case text-white/60">
                日照 {daylightDuration}
              </span>
            )}
          </div>

          <div className="my-1">
            <SunArcSvg
              currentTime={current.time}
              sunrise={today?.sunrise}
              sunset={today?.sunset}
            />
          </div>

          <div className="flex items-center justify-between border-t border-white/10 pt-2 text-xs tabular-nums">
            <div className="flex items-center gap-1.5">
              <Sunrise className="h-3.5 w-3.5 text-amber-300" />
              <span className="text-white/60">日出</span>
              <span className="font-medium text-white">{sunriseText}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Sunset className="h-3.5 w-3.5 text-orange-300" />
              <span className="text-white/60">日落</span>
              <span className="font-medium text-white">{sunsetText}</span>
            </div>
          </div>
        </GlassCard>

        {/* Card 8: 空气质量 */}
        <GlassCard className="flex flex-col justify-between p-4">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-white/55">
            <span className="inline-flex items-center gap-1.5">
              <Activity className="h-3.5 w-3.5 text-emerald-300" />
              <span>空气质量</span>
            </span>
            {hasAirQuality && airQuality?.usAqi != null && (
              <span className="normal-case text-white/50">US AQI</span>
            )}
          </div>

          {hasAirQuality && airQuality ? (
            <>
              <div className="my-2 space-y-2">
                <div className="flex items-baseline gap-2.5">
                  <span className="text-3xl font-light text-white tabular-nums">
                    {primaryAqi !== null ? Math.round(primaryAqi) : "--"}
                  </span>
                  <span
                    className="rounded-full px-2 py-0.5 text-xs font-medium"
                    style={{
                      backgroundColor: `${aqiCat.color}24`,
                      color: aqiCat.color,
                      border: `1px solid ${aqiCat.color}55`,
                    }}
                  >
                    {aqiCat.label}
                  </span>
                </div>

                {/* AQI Spectrum Bar */}
                <div className="relative h-2 w-full rounded-full bg-white/15">
                  <div
                    className="h-full w-full rounded-full"
                    style={{
                      background:
                        "linear-gradient(90deg, #4ade80 0%, #facc15 24%, #fb923c 48%, #f87171 68%, #c084fc 85%, #e11d48 100%)",
                    }}
                  />
                  {primaryAqi !== null && (
                    <span
                      className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white ring-2 ring-slate-950/70"
                      style={{
                        left: `${aqiPct}%`,
                        boxShadow: "0 0 8px rgba(255,255,255,0.9)",
                      }}
                    />
                  )}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1.5 border-t border-white/10 pt-2 text-[10px] tabular-nums">
                <div className="rounded-lg bg-white/[0.05] px-1.5 py-1">
                  <div className="text-white/50">US / EU</div>
                  <div className="font-medium text-white/90">
                    {airQuality.usAqi != null ? Math.round(airQuality.usAqi) : "--"}
                    {" / "}
                    {airQuality.europeanAqi != null
                      ? Math.round(airQuality.europeanAqi)
                      : "--"}
                  </div>
                </div>
                <div className="rounded-lg bg-white/[0.05] px-1.5 py-1">
                  <div className="text-white/50">PM2.5</div>
                  <div className="truncate font-medium text-white/90">
                    {formatPollutant(airQuality.pm25, "")}
                  </div>
                </div>
                <div className="rounded-lg bg-white/[0.05] px-1.5 py-1">
                  <div className="text-white/50">PM10</div>
                  <div className="truncate font-medium text-white/90">
                    {formatPollutant(airQuality.pm10, "")}
                  </div>
                </div>
                <div className="rounded-lg bg-white/[0.05] px-1.5 py-1">
                  <div className="text-white/50">O₃</div>
                  <div className="truncate font-medium text-white/90">
                    {formatPollutant(airQuality.ozone, "")}
                  </div>
                </div>
                <div className="rounded-lg bg-white/[0.05] px-1.5 py-1">
                  <div className="text-white/50">NO₂</div>
                  <div className="truncate font-medium text-white/90">
                    {formatPollutant(airQuality.nitrogenDioxide, "")}
                  </div>
                </div>
                <div className="rounded-lg bg-white/[0.05] px-1.5 py-1">
                  <div className="text-white/50">单位</div>
                  <div className="font-medium text-white/65">µg/m³</div>
                </div>
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center py-4 text-center">
              <span className="text-sm font-medium text-white/70">
                暂无空气质量数据
              </span>
              <p className="mt-1 text-[11px] leading-relaxed text-white/45">
                当前区域暂未返回实时 AQI 与污染物浓度监测
              </p>
            </div>
          )}
        </GlassCard>
      </div>

      {/* Subtle Attribution Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-white/45">
        <span>
          数据源：{bundle.dataSource}
          {airQuality?.dataSource ? ` · 空气质量：${airQuality.dataSource}` : ""}
        </span>
        <span>
          {bundle.fromCache ? "来自本地 SQLite 缓存" : "实时同步"} · 城市时区{" "}
          {bundle.timezone}
        </span>
      </div>
    </div>
  );
};

export default OverviewPage;
