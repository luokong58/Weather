import React, { useMemo, useState } from "react";
import {
  CalendarDays,
  Clock,
  CloudRain,
  Droplets,
  Globe,
  MapPin,
  RefreshCw,
  Sun,
  Sunrise,
  Sunset,
  Thermometer,
  Wind,
} from "lucide-react";
import { WeatherIcon } from "@/animations/WeatherIcon";
import { DailyRangeBar } from "@/charts/DailyRangeBar";
import { HourlyTempChart } from "@/charts/HourlyTempChart";
import { PrecipWindChart } from "@/charts/PrecipWindChart";
import {
  EmptyState,
  ErrorState,
  GlassBadge,
  GlassButton,
  GlassCard,
  LoadingState,
} from "@/components/GlassPrimitives";
import { useWeatherStore } from "@/stores/useWeatherStore";
import type { HourlyForecastPoint } from "@/types/weather";
import {
  formatCityDayLabel,
  formatCityHour,
  formatTemperature,
  formatUpdatedTime,
  formatWindSpeed,
  getUvCategory,
} from "@/utils/units";
import { getWmoInfo } from "@/utils/wmo";

type HourlyHorizon = 24 | 48;
type DailyHorizon = 7 | 16;
type SubChartMode = "precip" | "wind";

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

export const ForecastPage: React.FC = () => {
  const cities = useWeatherStore((s) => s.cities);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const weatherByCity = useWeatherStore((s) => s.weatherByCity);
  const weatherLoading = useWeatherStore((s) => s.weatherLoading);
  const weatherError = useWeatherStore((s) => s.weatherError);
  const settings = useWeatherStore((s) => s.settings);
  const setActiveTab = useWeatherStore((s) => s.setActiveTab);
  const refreshActiveCity = useWeatherStore((s) => s.refreshActiveCity);
  const fetchWeather = useWeatherStore((s) => s.fetchWeather);

  const [hourlyHorizon, setHourlyHorizon] = useState<HourlyHorizon>(24);
  const [dailyHorizon, setDailyHorizon] = useState<DailyHorizon>(16);
  const [subChartMode, setSubChartMode] = useState<SubChartMode>("precip");

  const activeCity = useMemo(
    () => cities.find((c) => c.id === activeCityId) ?? null,
    [cities, activeCityId]
  );

  const bundle = activeCityId !== null ? weatherByCity[activeCityId] : undefined;
  const isLoading =
    activeCityId !== null ? Boolean(weatherLoading[activeCityId]) : false;
  const errorMessage =
    activeCityId !== null ? weatherError[activeCityId] ?? null : null;

  const shouldAnimate =
    settings.animationsEnabled && !settings.reduceMotion && !settings.lowPowerMode;

  const hourlySlice = useMemo(() => {
    if (!bundle) return [];
    return sliceUpcomingHourly(bundle.hourly, bundle.current.time, hourlyHorizon);
  }, [bundle, hourlyHorizon]);

  const dailySlice = useMemo(() => {
    if (!bundle) return [];
    return bundle.daily.slice(0, dailyHorizon);
  }, [bundle, dailyHorizon]);

  const hourlyStats = useMemo(() => {
    if (hourlySlice.length === 0) {
      return { minC: null, maxC: null, maxProb: 0, totalPrecip: 0 };
    }
    let minC = Infinity;
    let maxC = -Infinity;
    let maxProb = 0;
    let totalPrecip = 0;
    for (const pt of hourlySlice) {
      if (pt.temperature2m < minC) minC = pt.temperature2m;
      if (pt.temperature2m > maxC) maxC = pt.temperature2m;
      if (
        pt.precipitationProbability !== null &&
        pt.precipitationProbability !== undefined &&
        pt.precipitationProbability > maxProb
      ) {
        maxProb = Math.round(pt.precipitationProbability);
      }
      if (
        pt.precipitation !== null &&
        pt.precipitation !== undefined &&
        Number.isFinite(pt.precipitation)
      ) {
        totalPrecip += Math.max(0, pt.precipitation);
      }
    }
    return {
      minC: Number.isFinite(minC) ? minC : null,
      maxC: Number.isFinite(maxC) ? maxC : null,
      maxProb,
      totalPrecip,
    };
  }, [hourlySlice]);

  const { globalMin, globalMax } = useMemo(() => {
    if (dailySlice.length === 0) return { globalMin: 0, globalMax: 30 };
    let minVal = Infinity;
    let maxVal = -Infinity;
    for (const day of dailySlice) {
      if (day.temperature2mMin < minVal) minVal = day.temperature2mMin;
      if (day.temperature2mMax > maxVal) maxVal = day.temperature2mMax;
    }
    return {
      globalMin: Number.isFinite(minVal) ? minVal : 0,
      globalMax: Number.isFinite(maxVal) ? maxVal : 30,
    };
  }, [dailySlice]);

  if (!activeCity) {
    return (
      <div className="flex min-h-[420px] items-center justify-center">
        <EmptyState
          title="暂未选择关注城市"
          description="添加并选择城市后，即可查看 24/48 小时逐小时与未来 7/16 天专业预报。"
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

  if (isLoading && !bundle) {
    return (
      <div className="flex min-h-[420px] items-center justify-center">
        <LoadingState message={`正在加载 ${activeCity.localName || activeCity.name} 预报中心...`} />
      </div>
    );
  }

  if (errorMessage && !bundle) {
    return (
      <div className="flex min-h-[420px] items-center justify-center">
        <ErrorState
          title="预报数据加载失败"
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
          title="暂无预报数据"
          description="点击下方按钮获取该城市的逐小时与多日天气预报。"
          action={
            <GlassButton
              type="button"
              size="sm"
              onClick={() => void refreshActiveCity()}
            >
              <RefreshCw className="h-4 w-4" />
              <span>刷新预报</span>
            </GlassButton>
          }
        />
      </div>
    );
  }

  const tempUnit = settings.temperatureUnit;
  const windUnit = settings.windSpeedUnit;
  const totalDaysAvailable = bundle.daily.length;
  const has48Hours = bundle.hourly.length >= 36;
  const tzLabel = `${bundle.timezone} (${formatUtcOffset(bundle.utcOffsetSeconds)})`;
  const regionLabel = [activeCity.admin1, activeCity.country]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="mx-auto max-w-[1060px] space-y-4 pb-6">
      {/* 1. Forecast Center Header & Horizon Controls */}
      <GlassCard className="p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
                预报中心 · {activeCity.localName || activeCity.name}
              </h1>
              <GlassBadge tone="info" className="text-[11px]">
                <Globe className="h-3 w-3 text-sky-300" />
                <span>当地时间 · {tzLabel}</span>
              </GlassBadge>
            </div>
            <p className="mt-1 text-xs text-white/60">
              {regionLabel ? `${regionLabel} · ` : ""}
              更新于 {formatUpdatedTime(bundle.fetchedAt, bundle.timezone)} ·
              已载入 {bundle.hourly.length} 小时逐时与 {totalDaysAvailable} 天预报
            </p>
          </div>

          <GlassButton
            type="button"
            size="sm"
            onClick={() => void refreshActiveCity()}
            disabled={isLoading}
            title="刷新当前城市预报"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoading ? "animate-spin text-sky-300" : ""}`}
            />
            <span>{isLoading ? "同步中" : "刷新预报"}</span>
          </GlassButton>
        </div>

        {/* Interactive Horizon Switchers */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3.5">
          {/* Hourly Horizon Toggle */}
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 text-xs text-white/60">
              <Clock className="h-3.5 w-3.5 text-sky-300" />
              <span>逐小时跨度</span>
            </span>
            <div className="inline-flex rounded-full border border-white/15 bg-black/20 p-0.5">
              <button
                type="button"
                onClick={() => setHourlyHorizon(24)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-all ${
                  hourlyHorizon === 24
                    ? "bg-white/22 text-white shadow-sm"
                    : "text-white/65 hover:text-white"
                }`}
              >
                24小时逐小时
              </button>
              <button
                type="button"
                onClick={() => setHourlyHorizon(48)}
                disabled={!has48Hours}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-all disabled:cursor-not-allowed disabled:opacity-40 ${
                  hourlyHorizon === 48
                    ? "bg-white/22 text-white shadow-sm"
                    : "text-white/65 hover:text-white"
                }`}
              >
                48小时逐小时
              </button>
            </div>
          </div>

          {/* Daily Horizon Toggle */}
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 text-xs text-white/60">
              <CalendarDays className="h-3.5 w-3.5 text-amber-300" />
              <span>多日跨度</span>
            </span>
            <div className="inline-flex rounded-full border border-white/15 bg-black/20 p-0.5">
              <button
                type="button"
                onClick={() => setDailyHorizon(7)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-all ${
                  dailyHorizon === 7
                    ? "bg-white/22 text-white shadow-sm"
                    : "text-white/65 hover:text-white"
                }`}
              >
                未来7天
              </button>
              <button
                type="button"
                onClick={() => setDailyHorizon(16)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-all ${
                  dailyHorizon === 16
                    ? "bg-white/22 text-white shadow-sm"
                    : "text-white/65 hover:text-white"
                }`}
              >
                {totalDaysAvailable >= 16
                  ? "未来16天"
                  : `未来${Math.max(totalDaysAvailable, 7)}天`}
              </button>
            </div>
          </div>
        </div>
      </GlassCard>

      {/* 2. Hourly Temperature Trend Chart Card */}
      <GlassCard className="p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Thermometer className="h-4 w-4 text-amber-300" />
              <h2 className="text-sm font-semibold text-white/95">
                未来 {hourlySlice.length} 小时温度与体感趋势
              </h2>
              <GlassBadge className="inline-flex items-center gap-1 text-[10px] text-white/75">
                <Globe className="h-2.5 w-2.5 text-sky-300" />
                <span>城市当地时间 · {bundle.timezone}</span>
              </GlassBadge>
            </div>
          </div>

          {/* Quick Horizon Summary Pills */}
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/75 tabular-nums">
            {hourlyStats.maxC !== null && hourlyStats.minC !== null && (
              <span className="rounded-full border border-white/12 bg-white/[0.07] px-2.5 py-0.5">
                区间 {formatTemperature(hourlyStats.minC, tempUnit)} ~{" "}
                {formatTemperature(hourlyStats.maxC, tempUnit)}
              </span>
            )}
            <span className="rounded-full border border-white/12 bg-white/[0.07] px-2.5 py-0.5 text-sky-200">
              最高降水概率 {hourlyStats.maxProb}%
            </span>
          </div>
        </div>

        <HourlyTempChart
          hourly={hourlySlice}
          temperatureUnit={tempUnit}
          height={240}
        />
      </GlassCard>

      {/* 3. Precipitation & Wind Interactive Sub-Chart Card */}
      <GlassCard className="p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {subChartMode === "precip" ? (
              <CloudRain className="h-4 w-4 text-sky-300" />
            ) : (
              <Wind className="h-4 w-4 text-teal-300" />
            )}
            <h2 className="text-sm font-semibold text-white/95">
              {subChartMode === "precip"
                ? `未来 ${hourlySlice.length} 小时降水概率与降水量`
                : `未来 ${hourlySlice.length} 小时风速趋势`}
            </h2>
            <GlassBadge className="inline-flex items-center gap-1 text-[10px] text-white/75">
              <Globe className="h-2.5 w-2.5 text-sky-300" />
              <span>城市当地时间 · {bundle.timezone}</span>
            </GlassBadge>
          </div>

          {/* Tab Switcher */}
          <div className="inline-flex rounded-full border border-white/15 bg-black/20 p-0.5">
            <button
              type="button"
              onClick={() => setSubChartMode("precip")}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-all ${
                subChartMode === "precip"
                  ? "bg-sky-400/25 text-sky-100 shadow-sm"
                  : "text-white/65 hover:text-white"
              }`}
            >
              <Droplets className="h-3.5 w-3.5" />
              <span>降水概率与降水量</span>
            </button>
            <button
              type="button"
              onClick={() => setSubChartMode("wind")}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-all ${
                subChartMode === "wind"
                  ? "bg-teal-400/25 text-teal-100 shadow-sm"
                  : "text-white/65 hover:text-white"
              }`}
            >
              <Wind className="h-3.5 w-3.5" />
              <span>风速趋势</span>
            </button>
          </div>
        </div>

        <PrecipWindChart
          hourly={hourlySlice}
          windSpeedUnit={windUnit}
          mode={subChartMode}
          height={225}
        />
      </GlassCard>

      {/* 4. Detailed 7-Day / 16-Day Forecast List */}
      <GlassCard className="p-4 sm:p-5">
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <CalendarDays className="h-4 w-4 text-amber-300" />
            <h2 className="text-sm font-semibold text-white/95">
              未来 {dailySlice.length} 天详细预报
            </h2>
            <span className="text-[11px] text-white/55">
              （日出/日落均为 {bundle.timezone} 当地时间）
            </span>
          </div>

          <div className="inline-flex rounded-full border border-white/15 bg-black/20 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setDailyHorizon(7)}
              className={`rounded-full px-2.5 py-0.5 font-medium transition-all ${
                dailyHorizon === 7
                  ? "bg-white/22 text-white"
                  : "text-white/60 hover:text-white"
              }`}
            >
              7天
            </button>
            <button
              type="button"
              onClick={() => setDailyHorizon(16)}
              className={`rounded-full px-2.5 py-0.5 font-medium transition-all ${
                dailyHorizon === 16
                  ? "bg-white/22 text-white"
                  : "text-white/60 hover:text-white"
              }`}
            >
              {totalDaysAvailable >= 16 ? "16天" : `${totalDaysAvailable}天`}
            </button>
          </div>
        </div>

        {dailySlice.length === 0 ? (
          <div className="rounded-xl bg-white/5 py-8 text-center text-xs text-white/55">
            暂无多日预报记录
          </div>
        ) : (
          <div className="space-y-2">
            {dailySlice.map((day, idx) => {
              const dayWmo = getWmoInfo(day.weatherCode, true);
              const shortDate =
                day.date.length >= 10
                  ? day.date.slice(5).replace("-", "/")
                  : day.date;
              const probMax =
                day.precipitationProbabilityMax !== null &&
                day.precipitationProbabilityMax !== undefined &&
                Number.isFinite(day.precipitationProbabilityMax)
                  ? Math.round(day.precipitationProbabilityMax)
                  : null;
              const precipSum =
                day.precipitationSum !== null &&
                day.precipitationSum !== undefined &&
                Number.isFinite(day.precipitationSum)
                  ? day.precipitationSum
                  : null;
              const uvMax =
                day.uvIndexMax !== null &&
                day.uvIndexMax !== undefined &&
                Number.isFinite(day.uvIndexMax)
                  ? day.uvIndexMax
                  : null;
              const uvCat = getUvCategory(uvMax);
              const sunriseStr = day.sunrise ? formatCityHour(day.sunrise) : "--:--";
              const sunsetStr = day.sunset ? formatCityHour(day.sunset) : "--:--";

              return (
                <div
                  key={day.date}
                  className={`rounded-2xl border px-3.5 py-3 transition-colors ${
                    idx === 0
                      ? "border-sky-300/25 bg-white/[0.11]"
                      : "border-white/10 bg-white/[0.045] hover:bg-white/[0.09]"
                  }`}
                >
                  {/* Primary Row: Date + Icon + Temp Range Bar */}
                  <div className="flex flex-wrap items-center gap-3">
                    {/* Weekday & Date */}
                    <div className="w-24 shrink-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-semibold text-white">
                          {formatCityDayLabel(day.date, idx, true)}
                        </span>
                        {idx === 0 && (
                          <span className="rounded-full bg-sky-400/25 px-1.5 py-0.5 text-[10px] leading-none text-sky-200">
                            今日
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-white/55 tabular-nums">
                        {shortDate}
                      </div>
                    </div>

                    {/* Weather Icon & Label */}
                    <div className="flex w-32 shrink-0 items-center gap-2.5">
                      <WeatherIcon
                        weatherCode={day.weatherCode}
                        isDay={true}
                        size={30}
                        animated={shouldAnimate && idx < 3}
                      />
                      <span className="truncate text-xs font-medium text-white/85">
                        {dayWmo.labelZh}
                      </span>
                    </div>

                    {/* Temperature Range Capsule */}
                    <div className="flex min-w-[200px] flex-1 items-center gap-3">
                      <span className="w-10 shrink-0 text-right text-sm text-white/65 tabular-nums">
                        {formatTemperature(day.temperature2mMin, tempUnit)}
                      </span>
                      <div className="flex-1">
                        <DailyRangeBar
                          min={day.temperature2mMin}
                          max={day.temperature2mMax}
                          globalMin={globalMin}
                          globalMax={globalMax}
                          current={
                            idx === 0 ? bundle.current.temperature2m : undefined
                          }
                        />
                      </div>
                      <span className="w-10 shrink-0 text-left text-sm font-semibold text-white tabular-nums">
                        {formatTemperature(day.temperature2mMax, tempUnit)}
                      </span>
                    </div>
                  </div>

                  {/* Secondary Rich Telemetry Strip */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-white/[0.08] pt-2 text-[11px] text-white/70 tabular-nums">
                    {/* Precipitation Probability & Volume */}
                    <span className="inline-flex items-center gap-1.5">
                      <Droplets className="h-3.5 w-3.5 text-sky-300" />
                      <span>
                        降水{" "}
                        <strong className="font-medium text-sky-200">
                          {probMax !== null ? `${probMax}%` : "--"}
                        </strong>
                        {precipSum !== null && (
                          <span className="text-white/55">
                            {" "}
                            · {precipSum.toFixed(1)} mm
                          </span>
                        )}
                      </span>
                    </span>

                    {/* Max Wind Speed */}
                    <span className="inline-flex items-center gap-1.5">
                      <Wind className="h-3.5 w-3.5 text-teal-300" />
                      <span>
                        最大风速{" "}
                        <strong className="font-medium text-white/90">
                          {formatWindSpeed(day.windSpeed10mMax, windUnit)}
                        </strong>
                      </span>
                    </span>

                    {/* UV Max */}
                    <span className="inline-flex items-center gap-1.5">
                      <Sun className="h-3.5 w-3.5 text-yellow-300" />
                      <span>
                        紫外线{" "}
                        <strong
                          className="font-medium"
                          style={{ color: uvCat.color }}
                        >
                          {uvMax !== null ? `${uvMax.toFixed(1)} (${uvCat.label})` : "--"}
                        </strong>
                      </span>
                    </span>

                    {/* Sunrise / Sunset */}
                    <span className="inline-flex items-center gap-2 sm:ml-auto">
                      <span className="inline-flex items-center gap-1">
                        <Sunrise className="h-3.5 w-3.5 text-amber-300" />
                        <span>{sunriseStr}</span>
                      </span>
                      <span className="text-white/30">/</span>
                      <span className="inline-flex items-center gap-1">
                        <Sunset className="h-3.5 w-3.5 text-orange-300" />
                        <span>{sunsetStr}</span>
                      </span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </GlassCard>
    </div>
  );
};

export default ForecastPage;
