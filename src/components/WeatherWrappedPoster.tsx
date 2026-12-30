import React, { useCallback, useMemo, useState } from "react";
import {
  Check,
  Cloud,
  CloudRain,
  Download,
  Droplets,
  Flame,
  MapPin,
  ShieldCheck,
  Snowflake,
  Sparkles,
  Sun,
  Thermometer,
  Wind,
} from "lucide-react";
import { GlassBadge, GlassButton } from "@/components/GlassPrimitives";
import type { AnnualWeatherReport } from "@/types/v2";
import type { TemperatureUnit, WindSpeedUnit } from "@/types/weather";
import { convertTemperature, formatWindSpeed } from "@/utils/units";

export interface WeatherWrappedPosterProps {
  report: AnnualWeatherReport;
  temperatureUnit: TemperatureUnit;
  windSpeedUnit: WindSpeedUnit;
}

const POSTER_WIDTH = 900;
const POSTER_HEIGHT = 1120;
const CANVAS_FONT_FAMILY =
  '"Microsoft YaHei UI", "Segoe UI Variable Display", "PingFang SC", -apple-system, BlinkMacSystemFont, sans-serif';

const FALLBACK_GRADIENT =
  "linear-gradient(135deg, #0ea5e9 0%, #2563eb 52%, #1e1b4b 100%)";
const FALLBACK_DATA_SOURCE_BADGE =
  "Open-Meteo 历史再分析数据（气象模型估算，非地面站实测）";

function formatTempPrecise(
  celsius: number | null | undefined,
  unit: TemperatureUnit
): string {
  if (celsius === null || celsius === undefined || !Number.isFinite(celsius)) {
    return "--";
  }
  const converted = convertTemperature(celsius, unit);
  const suffix = unit === "fahrenheit" ? "°F" : "°C";
  return `${converted.toFixed(1)}${suffix}`;
}

function formatPrecip(mm: number | null | undefined): string {
  if (mm === null || mm === undefined || !Number.isFinite(mm)) {
    return "--";
  }
  return `${mm.toFixed(1)} mm`;
}

function sanitizeFileSegment(value: string): string {
  const cleaned = value.trim().replace(/[<>:"/\\|?*\x00-\x1f]+/g, "_");
  return cleaned || "City";
}

function extractGradientHexColors(gradientCss: string): [string, string, string] {
  const matches = gradientCss.match(/#[0-9a-fA-F]{6}/g);
  if (matches && matches.length >= 3) {
    return [matches[0], matches[1], matches[2]];
  }
  if (matches && matches.length === 2) {
    return [matches[0], matches[1], "#0f172a"];
  }
  if (matches && matches.length === 1) {
    return [matches[0], "#2563eb", "#0f172a"];
  }
  return ["#0ea5e9", "#2563eb", "#0f172a"];
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number
): void {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const chars = Array.from(trimmed);
  const lines: string[] = [];
  let current = "";

  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    if (ch === "\n") {
      lines.push(current);
      current = "";
      if (lines.length >= maxLines) break;
      continue;
    }
    const candidate = current + ch;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current.length === 0) {
        lines.push(ch);
      } else {
        lines.push(current);
        current = ch;
      }
      if (lines.length >= maxLines) {
        // Truncate last line cleanly with ellipsis if characters remain
        const lastIdx = maxLines - 1;
        let last = lines[lastIdx];
        while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
          last = last.slice(0, -1);
        }
        lines[lastIdx] = `${last}…`;
        return lines;
      }
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

interface WeatherDistributionItem {
  key: "sunny" | "cloudy" | "rainy" | "snowy";
  label: string;
  days: number;
  pct: number;
  color: string;
  barClass: string;
  textClass: string;
}

function computeDistribution(report: AnnualWeatherReport): WeatherDistributionItem[] {
  const sunny = Math.max(0, report.sunnyDays);
  const cloudy = Math.max(0, report.cloudyDays);
  const rainy = Math.max(0, report.rainyDays);
  const snowy = Math.max(0, report.snowyDays);
  const totalClassified = sunny + cloudy + rainy + snowy;
  const denom = Math.max(1, totalClassified > 0 ? totalClassified : report.daysAnalyzed);

  return [
    {
      key: "sunny",
      label: "晴",
      days: sunny,
      pct: Math.round((sunny / denom) * 100),
      color: "#fbbf24",
      barClass: "bg-amber-400",
      textClass: "text-amber-200",
    },
    {
      key: "cloudy",
      label: "阴/云",
      days: cloudy,
      pct: Math.round((cloudy / denom) * 100),
      color: "#94a3b8",
      barClass: "bg-slate-300/85",
      textClass: "text-slate-200",
    },
    {
      key: "rainy",
      label: "雨",
      days: rainy,
      pct: Math.round((rainy / denom) * 100),
      color: "#38bdf8",
      barClass: "bg-sky-400",
      textClass: "text-sky-200",
    },
    {
      key: "snowy",
      label: "雪",
      days: snowy,
      pct: Math.round((snowy / denom) * 100),
      color: "#e0f2fe",
      barClass: "bg-cyan-100",
      textClass: "text-cyan-100",
    },
  ];
}

function renderWrappedPosterToCanvas(
  report: AnnualWeatherReport,
  temperatureUnit: TemperatureUnit,
  windSpeedUnit: WindSpeedUnit
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = POSTER_WIDTH;
  canvas.height = POSTER_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("无法创建浏览器 2D Canvas 绘图上下文");
  }

  const poster = report.wrappedPoster;
  const cityName = poster.cityName || report.cityName;
  const badgeText = poster.dataSourceBadge || FALLBACK_DATA_SOURCE_BADGE;
  const [c1, c2, c3] = extractGradientHexColors(
    poster.accentGradient || FALLBACK_GRADIENT
  );

  // 1. Vibrant multi-stop diagonal background gradient
  const bgGrad = ctx.createLinearGradient(0, 0, POSTER_WIDTH, POSTER_HEIGHT);
  bgGrad.addColorStop(0, c1);
  bgGrad.addColorStop(0.52, c2);
  bgGrad.addColorStop(1, c3);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);

  // Atmospheric soft light orbs
  const orbTop = ctx.createRadialGradient(730, 140, 20, 730, 140, 380);
  orbTop.addColorStop(0, "rgba(255, 255, 255, 0.34)");
  orbTop.addColorStop(0.5, "rgba(186, 230, 253, 0.14)");
  orbTop.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = orbTop;
  ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);

  const orbBottom = ctx.createRadialGradient(160, 940, 20, 160, 940, 360);
  orbBottom.addColorStop(0, "rgba(56, 189, 248, 0.25)");
  orbBottom.addColorStop(0.6, "rgba(99, 102, 241, 0.12)");
  orbBottom.addColorStop(1, "rgba(15, 23, 42, 0)");
  ctx.fillStyle = orbBottom;
  ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);

  // Deep atmospheric vignette for contrast
  const vignette = ctx.createLinearGradient(0, 0, 0, POSTER_HEIGHT);
  vignette.addColorStop(0, "rgba(8, 13, 28, 0.18)");
  vignette.addColorStop(0.5, "rgba(8, 13, 28, 0.36)");
  vignette.addColorStop(1, "rgba(6, 10, 22, 0.62)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);

  // 2. Frosted inner glass card container
  const frameX = 34;
  const frameY = 34;
  const frameW = POSTER_WIDTH - frameX * 2;
  const frameH = POSTER_HEIGHT - frameY * 2;
  drawRoundedRectPath(ctx, frameX, frameY, frameW, frameH, 34);
  ctx.fillStyle = "rgba(12, 19, 36, 0.44)";
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.24)";
  ctx.stroke();

  // Subtle top specular highlight along inner card edge
  const sheen = ctx.createLinearGradient(frameX, frameY, frameX, frameY + 120);
  sheen.addColorStop(0, "rgba(255, 255, 255, 0.14)");
  sheen.addColorStop(1, "rgba(255, 255, 255, 0)");
  drawRoundedRectPath(ctx, frameX + 1, frameY + 1, frameW - 2, 120, 33);
  ctx.fillStyle = sheen;
  ctx.fill();

  const padX = 68;
  const contentW = POSTER_WIDTH - padX * 2;

  // 3. Top Year Badge + Days Analyzed Pill
  const yearBadgeLabel = `${report.year} WEATHER WRAPPED`;
  ctx.font = `700 14px ${CANVAS_FONT_FAMILY}`;
  const badgeW = Math.max(210, ctx.measureText(yearBadgeLabel).width + 38);
  drawRoundedRectPath(ctx, padX, 66, badgeW, 34, 17);
  ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.30)";
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.fillText(yearBadgeLabel, padX + 19, 83);

  const daysPillText = `已统计 ${report.daysAnalyzed} 天`;
  ctx.font = `600 13px ${CANVAS_FONT_FAMILY}`;
  const daysPillW = ctx.measureText(daysPillText).width + 30;
  const daysPillX = padX + contentW - daysPillW;
  drawRoundedRectPath(ctx, daysPillX, 66, daysPillW, 34, 17);
  ctx.fillStyle = "rgba(56, 189, 248, 0.22)";
  ctx.fill();
  ctx.strokeStyle = "rgba(125, 211, 252, 0.42)";
  ctx.stroke();
  ctx.fillStyle = "#e0f2fe";
  ctx.fillText(daysPillText, daysPillX + 15, 83);

  // 4. City Name & Annual Header
  ctx.textBaseline = "alphabetic";
  ctx.font = `700 44px ${CANVAS_FONT_FAMILY}`;
  ctx.fillStyle = "#ffffff";
  const cityLines = wrapCanvasText(ctx, cityName, contentW - 180, 1);
  ctx.fillText(cityLines[0] || cityName, padX, 156);

  ctx.font = `500 16px ${CANVAS_FONT_FAMILY}`;
  ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
  ctx.fillText(`${report.year} 年度气候记忆海报`, padX, 184);

  // 5. Weather Persona Hero Box
  const heroY = 204;
  const heroH = 132;
  drawRoundedRectPath(ctx, padX, heroY, contentW, heroH, 22);
  ctx.fillStyle = "rgba(255, 255, 255, 0.11)";
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
  ctx.stroke();

  ctx.font = `600 13px ${CANVAS_FONT_FAMILY}`;
  ctx.fillStyle = "#bae6fd";
  ctx.fillText("年度天气人格 · WEATHER PERSONA", padX + 24, heroY + 28);

  ctx.font = `800 34px ${CANVAS_FONT_FAMILY}`;
  ctx.fillStyle = "#ffffff";
  const personaTitleLines = wrapCanvasText(
    ctx,
    poster.personaTitle || "四季气候漫游者",
    contentW - 48,
    1
  );
  ctx.fillText(personaTitleLines[0] || "四季气候漫游者", padX + 24, heroY + 69);

  ctx.font = `400 16px ${CANVAS_FONT_FAMILY}`;
  ctx.fillStyle = "rgba(255, 255, 255, 0.84)";
  const subLines = wrapCanvasText(
    ctx,
    poster.personaSubtitle || "",
    contentW - 48,
    2
  );
  subLines.forEach((line, idx) => {
    ctx.fillText(line, padX + 24, heroY + 98 + idx * 22);
  });

  // 6. Key Annual Extreme Stat Tiles (3 cols x 2 rows)
  const tiles: Array<{
    label: string;
    value: string;
    sub: string;
    dot: string;
  }> = [
    {
      label: "年均温",
      value: formatTempPrecise(report.avgTempMean, temperatureUnit),
      sub: `覆盖 ${report.monthlyStats.length || 12} 个月统计`,
      dot: "#f8fafc",
    },
    {
      label: "最热日",
      value: formatTempPrecise(report.hottestTemp, temperatureUnit),
      sub: report.hottestDay ?? "--",
      dot: "#fb923c",
    },
    {
      label: "最冷日",
      value: formatTempPrecise(report.coldestTemp, temperatureUnit),
      sub: report.coldestDay ?? "--",
      dot: "#38bdf8",
    },
    {
      label: "总降水量",
      value: formatPrecip(report.totalPrecipMm),
      sub: `全年降雨 ${report.rainyDays} 天`,
      dot: "#60a5fa",
    },
    {
      label: "最大单日降水",
      value: formatPrecip(report.wettestPrecipMm),
      sub: report.wettestDay ?? "无明显降水日",
      dot: "#22d3ee",
    },
    {
      label: "最大日风速",
      value: formatWindSpeed(report.windiestSpeedKmh, windSpeedUnit),
      sub: report.windiestDay ?? "--",
      dot: "#2dd4bf",
    },
  ];

  const tileGap = 14;
  const tileW = (contentW - tileGap * 2) / 3;
  const tileH = 100;
  const tileStartY = 354;

  tiles.forEach((tile, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const tx = padX + col * (tileW + tileGap);
    const ty = tileStartY + row * (tileH + tileGap);

    drawRoundedRectPath(ctx, tx, ty, tileW, tileH, 18);
    ctx.fillStyle = "rgba(255, 255, 255, 0.09)";
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
    ctx.stroke();

    // Accent dot
    ctx.beginPath();
    ctx.arc(tx + 20, ty + 23, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = tile.dot;
    ctx.fill();

    ctx.font = `500 13px ${CANVAS_FONT_FAMILY}`;
    ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
    ctx.fillText(tile.label, tx + 32, ty + 28);

    ctx.font = `700 25px ${CANVAS_FONT_FAMILY}`;
    ctx.fillStyle = "#ffffff";
    const valLines = wrapCanvasText(ctx, tile.value, tileW - 32, 1);
    ctx.fillText(valLines[0] || tile.value, tx + 16, ty + 62);

    ctx.font = `400 12px ${CANVAS_FONT_FAMILY}`;
    ctx.fillStyle = "rgba(255, 255, 255, 0.58)";
    const subTileLines = wrapCanvasText(ctx, tile.sub, tileW - 32, 1);
    ctx.fillText(subTileLines[0] || tile.sub, tx + 16, ty + 84);
  });

  // 7. Weather-Type Distribution Bar Card (晴/阴/雨/雪)
  const distY = 584;
  const distH = 110;
  drawRoundedRectPath(ctx, padX, distY, contentW, distH, 20);
  ctx.fillStyle = "rgba(255, 255, 255, 0.09)";
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
  ctx.stroke();

  ctx.font = `600 14px ${CANVAS_FONT_FAMILY}`;
  ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
  ctx.fillText("晴 / 阴 / 雨 / 雪 天数分布", padX + 20, distY + 28);

  const distItems = computeDistribution(report);
  const totalDistDays = Math.max(
    1,
    distItems.reduce((sum, item) => sum + item.days, 0)
  );
  const barX = padX + 20;
  const barY = distY + 42;
  const barW = contentW - 40;
  const barH = 18;

  ctx.save();
  drawRoundedRectPath(ctx, barX, barY, barW, barH, 9);
  ctx.fillStyle = "rgba(255, 255, 255, 0.12)";
  ctx.fill();
  ctx.clip();

  let segX = barX;
  distItems.forEach((item) => {
    if (item.days <= 0) return;
    const segW = (item.days / totalDistDays) * barW;
    ctx.fillStyle = item.color;
    ctx.fillRect(segX, barY, Math.max(2, segW), barH);
    segX += segW;
  });
  ctx.restore();

  // Legend row for 晴/阴/雨/雪
  const legColW = barW / 4;
  distItems.forEach((item, idx) => {
    const lx = barX + idx * legColW;
    const ly = distY + 86;
    ctx.beginPath();
    ctx.arc(lx + 6, ly - 4, 5, 0, Math.PI * 2);
    ctx.fillStyle = item.color;
    ctx.fill();

    ctx.font = `600 14px ${CANVAS_FONT_FAMILY}`;
    ctx.fillStyle = "#ffffff";
    ctx.fillText(`${item.label} ${item.days} 天`, lx + 18, ly);

    ctx.font = `400 12px ${CANVAS_FONT_FAMILY}`;
    ctx.fillStyle = "rgba(255, 255, 255, 0.60)";
    const labelW = ctx.measureText(`${item.label} ${item.days} 天`).width;
    ctx.fillText(`(${item.pct}%)`, lx + 24 + labelW, ly);
  });

  // 8. Grounded Highlights List
  const hlY = 712;
  const hlH = 248;
  drawRoundedRectPath(ctx, padX, hlY, contentW, hlH, 20);
  ctx.fillStyle = "rgba(255, 255, 255, 0.09)";
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
  ctx.stroke();

  ctx.font = `600 14px ${CANVAS_FONT_FAMILY}`;
  ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
  ctx.fillText("年度气候高光记录", padX + 20, hlY + 28);

  const highlights =
    poster.highlights.length > 0
      ? poster.highlights.slice(0, 4)
      : [`${report.year} 年共完成 ${report.daysAnalyzed} 天历史再分析统计。`];

  ctx.font = `400 15px ${CANVAS_FONT_FAMILY}`;
  let curY = hlY + 58;
  highlights.forEach((hl, idx) => {
    if (curY > hlY + hlH - 18) return;
    const dotColors = ["#fbbf24", "#38bdf8", "#a78bfa", "#34d399"];
    ctx.beginPath();
    ctx.arc(padX + 26, curY - 5, 4, 0, Math.PI * 2);
    ctx.fillStyle = dotColors[idx % dotColors.length];
    ctx.fill();

    ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
    const lines = wrapCanvasText(ctx, hl, contentW - 60, 2);
    lines.forEach((line, lineIdx) => {
      ctx.fillText(line, padX + 40, curY + lineIdx * 21);
    });
    curY += Math.max(1, lines.length) * 21 + 14;
  });

  // 9. Mandatory Provenance Footer Badge
  ctx.beginPath();
  ctx.moveTo(padX, 980);
  ctx.lineTo(padX + contentW, 980);
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
  ctx.stroke();

  ctx.font = `600 13px ${CANVAS_FONT_FAMILY}`;
  const provText = `数据溯源：${badgeText}`;
  const provW = Math.min(contentW - 220, ctx.measureText(provText).width + 28);
  drawRoundedRectPath(ctx, padX, 996, provW, 32, 16);
  ctx.fillStyle = "rgba(14, 165, 233, 0.20)";
  ctx.fill();
  ctx.strokeStyle = "rgba(125, 211, 252, 0.40)";
  ctx.stroke();
  ctx.fillStyle = "#e0f2fe";
  ctx.textBaseline = "middle";
  const provDisplay = wrapCanvasText(ctx, provText, provW - 22, 1)[0] || provText;
  ctx.fillText(provDisplay, padX + 14, 1012);

  // Right-aligned brand mark
  ctx.textAlign = "right";
  ctx.font = `600 14px ${CANVAS_FONT_FAMILY}`;
  ctx.fillStyle = "rgba(255, 255, 255, 0.78)";
  ctx.fillText("Weather Time Machine", padX + contentW, 1012);

  // Explicit model disclaimer footnote
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.font = `400 12px ${CANVAS_FONT_FAMILY}`;
  ctx.fillStyle = "rgba(255, 255, 255, 0.54)";
  ctx.fillText(
    "注：以上年度统计基于 Open-Meteo 历史气象再分析模型估算，非当地地面气象站实测年报。",
    padX,
    1056
  );

  return canvas;
}

export const WeatherWrappedPoster: React.FC<WeatherWrappedPosterProps> = ({
  report,
  temperatureUnit,
  windSpeedUnit,
}) => {
  const [exporting, setExporting] = useState(false);
  const [exported, setExported] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const poster = report.wrappedPoster;
  const cityName = poster.cityName || report.cityName;
  const dataSourceBadge = poster.dataSourceBadge || FALLBACK_DATA_SOURCE_BADGE;
  const distribution = useMemo(() => computeDistribution(report), [report]);
  const totalDistDays = useMemo(
    () => Math.max(1, distribution.reduce((sum, item) => sum + item.days, 0)),
    [distribution]
  );

  const handleExportPng = useCallback(() => {
    setExporting(true);
    setExportError(null);
    try {
      const canvas = renderWrappedPosterToCanvas(
        report,
        temperatureUnit,
        windSpeedUnit
      );
      const dataUrl = canvas.toDataURL("image/png");
      const link = document.createElement("a");
      const safeCity = sanitizeFileSegment(cityName);
      link.download = `Weather_Wrapped_${safeCity}_${report.year}.png`;
      link.href = dataUrl;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setExported(true);
      window.setTimeout(() => setExported(false), 2600);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "导出海报失败，请稍后重试";
      setExportError(msg);
    } finally {
      setExporting(false);
    }
  }, [report, temperatureUnit, windSpeedUnit, cityName]);

  const statTiles = useMemo(
    () => [
      {
        label: "年均温",
        value: formatTempPrecise(report.avgTempMean, temperatureUnit),
        sub: `共统计 ${report.daysAnalyzed} 天`,
        icon: Thermometer,
        iconClass: "text-white/90",
      },
      {
        label: "最热日",
        value: formatTempPrecise(report.hottestTemp, temperatureUnit),
        sub: report.hottestDay ?? "--",
        icon: Flame,
        iconClass: "text-orange-300",
      },
      {
        label: "最冷日",
        value: formatTempPrecise(report.coldestTemp, temperatureUnit),
        sub: report.coldestDay ?? "--",
        icon: Snowflake,
        iconClass: "text-sky-300",
      },
      {
        label: "总降水量",
        value: formatPrecip(report.totalPrecipMm),
        sub: `降雨 ${report.rainyDays} 天`,
        icon: Droplets,
        iconClass: "text-blue-300",
      },
      {
        label: "最大单日降水",
        value: formatPrecip(report.wettestPrecipMm),
        sub: report.wettestDay ?? "无明显降水日",
        icon: CloudRain,
        iconClass: "text-cyan-300",
      },
      {
        label: "最大日风速",
        value: formatWindSpeed(report.windiestSpeedKmh, windSpeedUnit),
        sub: report.windiestDay ?? "--",
        icon: Wind,
        iconClass: "text-teal-300",
      },
    ],
    [report, temperatureUnit, windSpeedUnit]
  );

  return (
    <div className="flex flex-col gap-3">
      {/* Apple Music Replay / Weather Wrapped Poster Card */}
      <div
        className="relative mx-auto flex w-full max-w-[460px] flex-col rounded-[26px] border border-white/25 p-[1px] shadow-[0_24px_60px_rgba(0,0,0,0.45)] aspect-[4/5]"
        style={{
          background: poster.accentGradient || FALLBACK_GRADIENT,
        }}
      >
        {/* Clipped Decorative Atmospheric Orbs & Vignette */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden rounded-[25px]"
        >
          <div className="absolute -right-14 -top-14 h-52 w-52 rounded-full bg-white/25 blur-3xl" />
          <div className="absolute -bottom-16 -left-16 h-56 w-56 rounded-full bg-sky-300/20 blur-3xl" />
          <div className="absolute inset-0 bg-gradient-to-b from-slate-950/20 via-slate-950/42 to-slate-950/75" />
        </div>

        {/* Inner Frosted Glass Content */}
        <div className="relative z-10 flex flex-1 flex-col justify-between gap-3 rounded-[25px] bg-slate-950/25 p-4 backdrop-blur-md sm:p-5">
          {/* Top Row: Year Badge + City */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/30 bg-white/15 px-3 py-1 text-[11px] font-bold tracking-[0.12em] text-white uppercase shadow-sm backdrop-blur-md">
                <Sparkles className="h-3 w-3 text-amber-200" aria-hidden="true" />
                {report.year} WEATHER WRAPPED
              </span>
              <GlassBadge tone="info" className="tabular-nums text-[10px]">
                统计 {report.daysAnalyzed} 天
              </GlassBadge>
            </div>

            <div className="flex items-center gap-1.5 text-white">
              <MapPin className="h-4 w-4 shrink-0 text-sky-200" aria-hidden="true" />
              <h3 className="truncate text-2xl font-bold tracking-tight">
                {cityName}
              </h3>
            </div>

            {/* Weather Persona Hero Block */}
            <div className="rounded-2xl border border-white/20 bg-white/[0.11] px-3.5 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]">
              <div className="text-[10px] font-semibold tracking-wider text-sky-200/90 uppercase">
                年度天气人格
              </div>
              <div className="mt-0.5 text-lg font-extrabold tracking-tight text-white sm:text-xl">
                {poster.personaTitle}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-white/80">
                {poster.personaSubtitle}
              </p>
            </div>
          </div>

          {/* Key Annual Extreme Stat Tiles */}
          <div className="grid grid-cols-2 gap-2">
            {statTiles.map((tile) => {
              const Icon = tile.icon;
              return (
                <div
                  key={tile.label}
                  className="rounded-xl border border-white/15 bg-white/[0.09] px-2.5 py-2 backdrop-blur-sm"
                >
                  <div className="flex items-center gap-1 text-[10px] text-white/68">
                    <Icon className={`h-3 w-3 shrink-0 ${tile.iconClass}`} aria-hidden="true" />
                    <span className="truncate">{tile.label}</span>
                  </div>
                  <div className="mt-1 truncate text-sm font-bold tabular-nums text-white">
                    {tile.value}
                  </div>
                  <div className="truncate text-[10px] tabular-nums text-white/55">
                    {tile.sub}
                  </div>
                </div>
              );
            })}
          </div>

          {/* 晴/阴/雨/雪 Distribution Bar */}
          <div className="space-y-2 rounded-2xl border border-white/15 bg-white/[0.08] px-3 py-2.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-white/85">
              <span>晴 / 阴 / 雨 / 雪 天数分布</span>
              <span className="tabular-nums text-[10px] text-white/58">
                {report.year}
              </span>
            </div>

            <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-white/12">
              {distribution.map((item) => {
                if (item.days <= 0) return null;
                const widthPct = (item.days / totalDistDays) * 100;
                return (
                  <div
                    key={item.key}
                    style={{ width: `${widthPct}%` }}
                    title={`${item.label}：${item.days} 天 (${item.pct}%)`}
                    className={`h-full transition-all duration-300 ${item.barClass}`}
                  />
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[10px] tabular-nums sm:grid-cols-4">
              {distribution.map((item) => {
                const Icon =
                  item.key === "sunny"
                    ? Sun
                    : item.key === "cloudy"
                      ? Cloud
                      : item.key === "rainy"
                        ? CloudRain
                        : Snowflake;
                return (
                  <div
                    key={item.key}
                    className="flex items-center gap-1 truncate text-white/80"
                  >
                    <Icon className={`h-3 w-3 shrink-0 ${item.textClass}`} aria-hidden="true" />
                    <span className="truncate">
                      {item.label} {item.days}天
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Grounded Highlights List */}
          {poster.highlights.length > 0 && (
            <div className="space-y-1.5 rounded-2xl border border-white/15 bg-white/[0.08] px-3 py-2.5">
              <div className="text-[11px] font-semibold text-white/88">
                年度气候高光
              </div>
              <ul className="space-y-1">
                {poster.highlights.slice(0, 4).map((hl, idx) => (
                  <li
                    key={`${idx}-${hl.slice(0, 12)}`}
                    className="flex items-start gap-2 text-[11px] leading-snug text-white/80"
                  >
                    <span
                      aria-hidden="true"
                      className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-300"
                    />
                    <span>{hl}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Mandatory Provenance Footer Badge */}
          <div className="space-y-1 border-t border-white/15 pt-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <GlassBadge
                tone="info"
                className="max-w-full truncate text-[10px]"
              >
                <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{dataSourceBadge}</span>
              </GlassBadge>
              <span className="text-[10px] font-medium tracking-wide text-white/55">
                Weather Time Machine
              </span>
            </div>
            <p className="text-[10px] leading-snug text-white/52">
              基于历史气象再分析模型估算生成，非当地气象站实测年报。
            </p>
          </div>
        </div>
      </div>

      {/* Real Client-Side PNG Export Button */}
      <div className="mx-auto flex w-full max-w-[460px] flex-col gap-1.5">
        <GlassButton
          variant="primary"
          size="md"
          loading={exporting}
          onClick={handleExportPng}
          className="w-full justify-center"
        >
          {!exporting &&
            (exported ? (
              <Check className="h-4 w-4 text-emerald-200" aria-hidden="true" />
            ) : (
              <Download className="h-4 w-4" aria-hidden="true" />
            ))}
          <span>
            {exported ? "已导出高清 PNG 海报" : "导出 Wrapped 海报 (PNG)"}
          </span>
        </GlassButton>
        {exportError && (
          <p className="text-center text-xs text-rose-300" role="alert">
            {exportError}
          </p>
        )}
      </div>
    </div>
  );
};

export default WeatherWrappedPoster;
