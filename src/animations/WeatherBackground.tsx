import React, { useEffect, useMemo, useRef } from "react";
import { getWeatherGradient, type WeatherScene } from "../utils/wmo";

export interface WeatherBackgroundProps {
  scene: WeatherScene;
  isDay: boolean;
  animationsEnabled: boolean;
  reduceMotion: boolean;
  lowPowerMode: boolean;
  windowFocused: boolean;
  windowVisible: boolean;
  opacity: number;
  className?: string;
}

interface CloudPuff {
  ox: number;
  oy: number;
  r: number;
  alpha: number;
}

interface CloudBank {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  speed: number;
  opacity: number;
  layer: number;
  puffs: CloudPuff[];
}

interface StarParticle {
  x: number;
  y: number;
  radius: number;
  baseAlpha: number;
  twinkleSpeed: number;
  phase: number;
  tint: string;
  sparkle: boolean;
}

interface MeteorState {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  cooldown: number;
}

interface CirrusWisp {
  x: number;
  y: number;
  width: number;
  height: number;
  speed: number;
  opacity: number;
  tilt: number;
}

interface FogWave {
  yRatio: number;
  amplitude: number;
  wavelength: number;
  speed: number;
  phase: number;
  thickness: number;
  opacity: number;
}

interface RainDrop {
  x: number;
  y: number;
  length: number;
  speed: number;
  width: number;
  opacity: number;
  depth: number;
}

interface SplashRipple {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
  speed: number;
}

interface SnowFlake {
  x: number;
  y: number;
  radius: number;
  speedY: number;
  swayAmp: number;
  swayFreq: number;
  phase: number;
  driftX: number;
  opacity: number;
  depth: number;
}

interface BoltSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
}

interface LightningState {
  cooldown: number;
  flashAlpha: number;
  peakAlpha: number;
  age: number;
  duration: number;
  doublePulse: boolean;
  originX: number;
  originY: number;
  radius: number;
  boltSegments: BoltSegment[];
}

interface SceneSimulation {
  width: number;
  height: number;
  elapsed: number;
  stars: StarParticle[];
  meteor: MeteorState;
  cirrus: CirrusWisp[];
  clouds: CloudBank[];
  fogWaves: FogWave[];
  rainDrops: RainDrop[];
  splashes: SplashRipple[];
  snowFlakes: SnowFlake[];
  lightning: LightningState;
}

const THROTTLED_FRAME_MS = 1000 / 12;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function getAmbientHighlight(scene: WeatherScene, isDay: boolean): string {
  if (!isDay) {
    switch (scene) {
      case "clear":
        return "radial-gradient(circle at 82% 18%, rgba(219, 234, 254, 0.24) 0%, rgba(147, 197, 253, 0.09) 26%, rgba(15, 23, 42, 0) 64%)";
      case "partly-cloudy":
        return "radial-gradient(ellipse at 78% 16%, rgba(191, 219, 254, 0.17) 0%, rgba(148, 163, 184, 0.06) 36%, rgba(15, 23, 42, 0) 68%)";
      case "cloudy":
        return "radial-gradient(ellipse at 50% 4%, rgba(203, 213, 225, 0.12) 0%, rgba(100, 116, 139, 0.04) 40%, rgba(15, 23, 42, 0) 72%)";
      case "fog":
        return "radial-gradient(ellipse at 50% 45%, rgba(226, 232, 240, 0.15) 0%, rgba(148, 163, 184, 0.06) 44%, rgba(15, 23, 42, 0) 76%)";
      case "rain":
        return "radial-gradient(ellipse at 50% 0%, rgba(148, 163, 184, 0.14) 0%, rgba(56, 189, 248, 0.05) 36%, rgba(15, 23, 42, 0) 70%)";
      case "snow":
        return "radial-gradient(ellipse at 50% 10%, rgba(224, 242, 254, 0.18) 0%, rgba(148, 163, 184, 0.06) 40%, rgba(15, 23, 42, 0) 74%)";
      case "thunderstorm":
        return "radial-gradient(ellipse at 50% 10%, rgba(167, 139, 250, 0.15) 0%, rgba(99, 102, 241, 0.05) 36%, rgba(10, 15, 31, 0) 68%)";
    }
  }
  switch (scene) {
    case "clear":
      return "radial-gradient(circle at 84% 16%, rgba(255, 247, 205, 0.42) 0%, rgba(253, 224, 71, 0.16) 24%, rgba(255, 255, 255, 0) 62%)";
    case "partly-cloudy":
      return "radial-gradient(ellipse at 80% 14%, rgba(255, 249, 224, 0.28) 0%, rgba(255, 255, 255, 0.08) 34%, rgba(255, 255, 255, 0) 68%)";
    case "cloudy":
      return "radial-gradient(ellipse at 50% 0%, rgba(255, 255, 255, 0.16) 0%, rgba(226, 232, 240, 0.05) 42%, rgba(255, 255, 255, 0) 74%)";
    case "fog":
      return "radial-gradient(ellipse at 50% 42%, rgba(248, 250, 252, 0.22) 0%, rgba(226, 232, 240, 0.08) 46%, rgba(255, 255, 255, 0) 78%)";
    case "rain":
      return "radial-gradient(ellipse at 50% 0%, rgba(203, 213, 225, 0.16) 0%, rgba(125, 211, 252, 0.05) 38%, rgba(255, 255, 255, 0) 72%)";
    case "snow":
      return "radial-gradient(ellipse at 50% 8%, rgba(240, 249, 255, 0.24) 0%, rgba(186, 230, 253, 0.08) 42%, rgba(255, 255, 255, 0) 74%)";
    case "thunderstorm":
      return "radial-gradient(ellipse at 50% 10%, rgba(196, 181, 253, 0.16) 0%, rgba(129, 140, 248, 0.06) 36%, rgba(255, 255, 255, 0) 70%)";
  }
}

function buildCloudBank(
  rand: () => number,
  width: number,
  height: number,
  layer: number,
  yMinRatio: number,
  yMaxRatio: number,
  baseOpacity: number
): CloudBank {
  const puffCount = 5 + Math.floor(rand() * 3);
  const puffs: CloudPuff[] = [];
  for (let i = 0; i < puffCount; i++) {
    const t = puffCount > 1 ? i / (puffCount - 1) - 0.5 : 0;
    puffs.push({
      ox: t * (1.25 + rand() * 0.4),
      oy: (rand() - 0.55) * 0.34 - Math.cos(t * Math.PI) * 0.16,
      r: 0.42 + (1 - Math.abs(t)) * 0.34 + rand() * 0.16,
      alpha: 0.52 + rand() * 0.34,
    });
  }
  const sizeBase = Math.max(width, 320);
  const scaleX = sizeBase * (0.16 + layer * 0.055 + rand() * 0.07);
  const scaleY = scaleX * (0.42 + rand() * 0.14);
  return {
    x: rand() * (width + scaleX * 2) - scaleX,
    y: height * (yMinRatio + rand() * (yMaxRatio - yMinRatio)),
    scaleX,
    scaleY,
    speed: (5.5 + layer * 4.5 + rand() * 4.5) * (sizeBase / 520),
    opacity: baseOpacity * (0.75 + rand() * 0.45),
    layer,
    puffs,
  };
}

function createBoltSegments(
  originX: number,
  originY: number,
  height: number
): BoltSegment[] {
  const segments: BoltSegment[] = [];
  let cx = originX;
  let cy = originY;
  const steps = 6;
  const maxDrop = Math.min(height * 0.34, 180);
  const stepY = maxDrop / steps;

  for (let i = 0; i < steps; i++) {
    const nx = cx + (Math.random() - 0.48) * 34;
    const ny = cy + stepY * (0.75 + Math.random() * 0.5);
    segments.push({
      x1: cx,
      y1: cy,
      x2: nx,
      y2: ny,
      width: Math.max(0.8, 2.2 - i * 0.26),
    });

    if (i === 1 || i === 3) {
      const bx = nx + (Math.random() > 0.5 ? 1 : -1) * (16 + Math.random() * 18);
      const by = ny + stepY * (0.8 + Math.random() * 0.45);
      segments.push({
        x1: nx,
        y1: ny,
        x2: bx,
        y2: by,
        width: 0.9,
      });
    }
    cx = nx;
    cy = ny;
  }

  return segments;
}

function createSimulation(
  scene: WeatherScene,
  isDay: boolean,
  width: number,
  height: number
): SceneSimulation {
  const areaScale = clamp((width * height) / (520 * 360), 0.55, 2.1);
  const seed =
    scene.split("").reduce((acc, ch) => acc + ch.charCodeAt(0) * 31, 17) +
    (isDay ? 101 : 307);
  const rand = seededRandom(seed);

  const stars: StarParticle[] = [];
  const cirrus: CirrusWisp[] = [];
  const clouds: CloudBank[] = [];
  const fogWaves: FogWave[] = [];
  const rainDrops: RainDrop[] = [];
  const splashes: SplashRipple[] = [];
  const snowFlakes: SnowFlake[] = [];

  if (scene === "clear") {
    if (isDay) {
      const wispCount = Math.max(4, Math.round(6 * Math.sqrt(areaScale)));
      for (let i = 0; i < wispCount; i++) {
        cirrus.push({
          x: rand() * (width + 240) - 120,
          y: height * (0.14 + rand() * 0.52),
          width: 110 + rand() * 170,
          height: 12 + rand() * 18,
          speed: 4 + rand() * 6,
          opacity: 0.06 + rand() * 0.08,
          tilt: (rand() - 0.5) * 0.14,
        });
      }
    } else {
      const starTints = ["#ffffff", "#e0f2fe", "#dbeafe", "#fef3c7"];
      const starCount = Math.max(36, Math.round(68 * Math.sqrt(areaScale)));
      for (let i = 0; i < starCount; i++) {
        const radius = 0.55 + Math.pow(rand(), 2.2) * 1.65;
        stars.push({
          x: rand() * width,
          y: rand() * height * 0.86,
          radius,
          baseAlpha: 0.28 + rand() * 0.58,
          twinkleSpeed: 0.9 + rand() * 2.1,
          phase: rand() * Math.PI * 2,
          tint: starTints[Math.floor(rand() * starTints.length)] ?? "#ffffff",
          sparkle: radius > 1.55,
        });
      }
    }
  } else if (scene === "partly-cloudy") {
    if (!isDay) {
      const starCount = Math.max(18, Math.round(28 * Math.sqrt(areaScale)));
      for (let i = 0; i < starCount; i++) {
        stars.push({
          x: rand() * width,
          y: rand() * height * 0.56,
          radius: 0.5 + rand() * 1.15,
          baseAlpha: 0.2 + rand() * 0.42,
          twinkleSpeed: 0.8 + rand() * 1.6,
          phase: rand() * Math.PI * 2,
          tint: "#e0f2fe",
          sparkle: false,
        });
      }
    }
    const cloudCount = Math.max(6, Math.round(8 * Math.sqrt(areaScale)));
    for (let i = 0; i < cloudCount; i++) {
      const layer = i % 3;
      clouds.push(
        buildCloudBank(
          rand,
          width,
          height,
          layer,
          0.08 + layer * 0.12,
          0.34 + layer * 0.16,
          isDay ? 0.24 : 0.16
        )
      );
    }
  } else if (scene === "cloudy") {
    const cloudCount = Math.max(8, Math.round(12 * Math.sqrt(areaScale)));
    for (let i = 0; i < cloudCount; i++) {
      const layer = i % 3;
      clouds.push(
        buildCloudBank(
          rand,
          width,
          height,
          layer,
          0.02 + layer * 0.11,
          0.36 + layer * 0.18,
          isDay ? 0.28 : 0.2
        )
      );
    }
  } else if (scene === "fog") {
    const waveCount = 6;
    for (let i = 0; i < waveCount; i++) {
      fogWaves.push({
        yRatio: 0.14 + (i / (waveCount - 1)) * 0.72,
        amplitude: 10 + rand() * 18,
        wavelength: 180 + rand() * 220,
        speed: (0.22 + rand() * 0.34) * (i % 2 === 0 ? 1 : -0.85),
        phase: rand() * Math.PI * 2,
        thickness: height * (0.18 + rand() * 0.14),
        opacity: (isDay ? 0.13 : 0.1) + rand() * 0.08,
      });
    }
  } else if (scene === "rain" || scene === "thunderstorm") {
    const isStorm = scene === "thunderstorm";
    const cloudCount = isStorm ? 8 : 5;
    for (let i = 0; i < cloudCount; i++) {
      clouds.push(
        buildCloudBank(
          rand,
          width,
          height,
          i % 2,
          -0.06,
          isStorm ? 0.34 : 0.26,
          isStorm ? 0.28 : 0.17
        )
      );
    }
    const dropCount = Math.max(
      isStorm ? 64 : 46,
      Math.round((isStorm ? 116 : 82) * Math.sqrt(areaScale))
    );
    for (let i = 0; i < dropCount; i++) {
      const depth = rand();
      rainDrops.push({
        x: rand() * (width + 120) - 60,
        y: rand() * height,
        length: (isStorm ? 16 : 12) + depth * (isStorm ? 22 : 16),
        speed: (isStorm ? 460 : 340) + depth * (isStorm ? 310 : 230),
        width: 0.75 + depth * (isStorm ? 1.05 : 0.8),
        opacity: (isStorm ? 0.16 : 0.14) + depth * 0.32,
        depth,
      });
    }
    const splashCount = Math.max(6, Math.round(12 * Math.sqrt(areaScale)));
    for (let i = 0; i < splashCount; i++) {
      splashes.push({
        x: rand() * width,
        y: height * (0.9 + rand() * 0.08),
        radius: rand() * 8,
        maxRadius: 8 + rand() * 12,
        alpha: 0.12 + rand() * 0.16,
        speed: 18 + rand() * 20,
      });
    }
  } else if (scene === "snow") {
    const flakeCount = Math.max(42, Math.round(78 * Math.sqrt(areaScale)));
    for (let i = 0; i < flakeCount; i++) {
      const depth = rand();
      snowFlakes.push({
        x: rand() * width,
        y: rand() * height,
        radius: 1.5 + depth * 3.8,
        speedY: 18 + depth * 42,
        swayAmp: 8 + depth * 18,
        swayFreq: 0.55 + rand() * 1.0,
        phase: rand() * Math.PI * 2,
        driftX: (rand() - 0.38) * 14,
        opacity: 0.26 + depth * 0.52,
        depth,
      });
    }
  }

  return {
    width,
    height,
    elapsed: 0,
    stars,
    meteor: {
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 0.65,
      cooldown: 6 + rand() * 7,
    },
    cirrus,
    clouds,
    fogWaves,
    rainDrops,
    splashes,
    snowFlakes,
    lightning: {
      cooldown: 3.2 + rand() * 4.5,
      flashAlpha: 0,
      peakAlpha: 0.28,
      age: 0,
      duration: 0.36,
      doublePulse: true,
      originX: width * 0.5,
      originY: height * 0.12,
      radius: Math.max(width, height) * 0.5,
      boltSegments: [],
    },
  };
}

function drawCloudBank(
  ctx: CanvasRenderingContext2D,
  cloud: CloudBank,
  topColor: [number, number, number],
  bottomColor: [number, number, number]
): void {
  const [tr, tg, tb] = topColor;
  const [br, bg, bb] = bottomColor;

  for (let i = 0; i < cloud.puffs.length; i++) {
    const puff = cloud.puffs[i];
    const px = cloud.x + puff.ox * cloud.scaleX;
    const py = cloud.y + puff.oy * cloud.scaleY;
    const rx = puff.r * cloud.scaleX * 0.72;
    const ry = puff.r * cloud.scaleY * 1.05;
    const r = Math.max(rx, ry);
    if (r <= 1) continue;

    ctx.save();
    ctx.translate(px, py);
    ctx.scale(rx / r, ry / r);
    const grad = ctx.createRadialGradient(0, -r * 0.18, r * 0.08, 0, r * 0.06, r);
    const a = cloud.opacity * puff.alpha;
    grad.addColorStop(0, `rgba(${tr}, ${tg}, ${tb}, ${a.toFixed(3)})`);
    grad.addColorStop(0.56, `rgba(${br}, ${bg}, ${bb}, ${(a * 0.62).toFixed(3)})`);
    grad.addColorStop(1, `rgba(${br}, ${bg}, ${bb}, 0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawClearDay(
  ctx: CanvasRenderingContext2D,
  sim: SceneSimulation,
  dt: number,
  particleFactor: number
): void {
  const { width, height, elapsed } = sim;
  const sunX = width * 0.84;
  const sunY = height * 0.17;
  const baseRadius = clamp(Math.min(width, height) * 0.28, 64, 210);

  // Soft golden outer halo
  const halo = ctx.createRadialGradient(sunX, sunY, baseRadius * 0.04, sunX, sunY, baseRadius * 1.75);
  halo.addColorStop(0, "rgba(255, 251, 224, 0.44)");
  halo.addColorStop(0.22, "rgba(254, 240, 138, 0.24)");
  halo.addColorStop(0.55, "rgba(251, 191, 36, 0.08)");
  halo.addColorStop(1, "rgba(251, 191, 36, 0)");
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(sunX, sunY, baseRadius * 1.75, 0, Math.PI * 2);
  ctx.fill();

  // Gently rotating translucent sun rays
  const rayCount = particleFactor < 1 ? 6 : 10;
  ctx.save();
  ctx.translate(sunX, sunY);
  ctx.rotate(elapsed * 0.038);
  for (let i = 0; i < rayCount; i++) {
    const angle = (i / rayCount) * Math.PI * 2;
    const pulse = 0.72 + 0.28 * Math.sin(elapsed * 0.75 + i * 1.3);
    const rayLen = baseRadius * (1.28 + (i % 2) * 0.34);
    const halfSpread = 0.085 + (i % 2) * 0.02;

    const rayGrad = ctx.createRadialGradient(0, 0, baseRadius * 0.12, 0, 0, rayLen);
    rayGrad.addColorStop(0, `rgba(255, 248, 214, ${(0.11 * pulse).toFixed(3)})`);
    rayGrad.addColorStop(0.6, `rgba(253, 224, 71, ${(0.045 * pulse).toFixed(3)})`);
    rayGrad.addColorStop(1, "rgba(253, 224, 71, 0)");

    ctx.fillStyle = rayGrad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, rayLen, angle - halfSpread, angle + halfSpread);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Warm sun core
  const core = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, baseRadius * 0.42);
  core.addColorStop(0, "rgba(255, 253, 240, 0.62)");
  core.addColorStop(0.5, "rgba(254, 240, 138, 0.22)");
  core.addColorStop(1, "rgba(254, 240, 138, 0)");
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(sunX, sunY, baseRadius * 0.42, 0, Math.PI * 2);
  ctx.fill();

  // Slow drifting high-altitude cirrus clouds
  const count = Math.max(2, Math.ceil(sim.cirrus.length * particleFactor));
  for (let i = 0; i < count; i++) {
    const wisp = sim.cirrus[i];
    wisp.x += wisp.speed * dt;
    if (wisp.x - wisp.width > width + 60) {
      wisp.x = -wisp.width - 40;
    }

    ctx.save();
    ctx.translate(wisp.x, wisp.y);
    ctx.rotate(wisp.tilt);
    ctx.scale(1, wisp.height / wisp.width);
    const wGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, wisp.width);
    wGrad.addColorStop(0, `rgba(255, 255, 255, ${wisp.opacity.toFixed(3)})`);
    wGrad.addColorStop(0.58, `rgba(241, 245, 249, ${(wisp.opacity * 0.48).toFixed(3)})`);
    wGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = wGrad;
    ctx.beginPath();
    ctx.arc(0, 0, wisp.width, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawStars(
  ctx: CanvasRenderingContext2D,
  stars: StarParticle[],
  elapsed: number,
  particleFactor: number
): void {
  const count = Math.max(8, Math.ceil(stars.length * particleFactor));
  for (let i = 0; i < count; i++) {
    const s = stars[i];
    const twinkle = 0.45 + 0.55 * Math.sin(elapsed * s.twinkleSpeed + s.phase);
    const alpha = s.baseAlpha * twinkle;

    ctx.globalAlpha = alpha;
    ctx.fillStyle = s.tint;
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
    ctx.fill();

    if (s.sparkle && twinkle > 0.72) {
      const arm = s.radius * 3.1 * twinkle;
      ctx.globalAlpha = alpha * 0.52;
      ctx.strokeStyle = s.tint;
      ctx.lineWidth = 0.65;
      ctx.beginPath();
      ctx.moveTo(s.x - arm, s.y);
      ctx.lineTo(s.x + arm, s.y);
      ctx.moveTo(s.x, s.y - arm);
      ctx.lineTo(s.x, s.y + arm);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

function drawClearNight(
  ctx: CanvasRenderingContext2D,
  sim: SceneSimulation,
  dt: number,
  particleFactor: number
): void {
  const { width, height, elapsed } = sim;
  const moonX = width * 0.82;
  const moonY = height * 0.18;
  const glowRadius = clamp(Math.min(width, height) * 0.3, 62, 180);

  // Soft moonlight halo
  const pulse = 0.92 + 0.08 * Math.sin(elapsed * 0.55);
  const halo = ctx.createRadialGradient(moonX, moonY, glowRadius * 0.05, moonX, moonY, glowRadius * 1.4);
  halo.addColorStop(0, `rgba(224, 242, 254, ${(0.28 * pulse).toFixed(3)})`);
  halo.addColorStop(0.28, `rgba(147, 197, 253, ${(0.11 * pulse).toFixed(3)})`);
  halo.addColorStop(0.64, `rgba(96, 165, 250, ${(0.035 * pulse).toFixed(3)})`);
  halo.addColorStop(1, "rgba(30, 58, 138, 0)");
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(moonX, moonY, glowRadius * 1.4, 0, Math.PI * 2);
  ctx.fill();

  drawStars(ctx, sim.stars, elapsed, particleFactor);

  // Subtle occasional shooting star in normal mode
  if (particleFactor >= 1) {
    const m = sim.meteor;
    if (!m.active) {
      m.cooldown -= dt;
      if (m.cooldown <= 0) {
        m.active = true;
        m.x = width * (0.2 + Math.random() * 0.55);
        m.y = height * (0.06 + Math.random() * 0.24);
        m.vx = 240 + Math.random() * 140;
        m.vy = 110 + Math.random() * 80;
        m.life = 0;
        m.maxLife = 0.52 + Math.random() * 0.26;
      }
    } else {
      m.life += dt;
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      const progress = m.life / m.maxLife;
      if (progress >= 1) {
        m.active = false;
        m.cooldown = 9 + Math.random() * 11;
      } else {
        const fade = Math.sin(progress * Math.PI);
        const tailX = m.x - m.vx * 0.11;
        const tailY = m.y - m.vy * 0.11;
        const grad = ctx.createLinearGradient(tailX, tailY, m.x, m.y);
        grad.addColorStop(0, "rgba(224, 242, 254, 0)");
        grad.addColorStop(1, `rgba(240, 249, 255, ${(0.62 * fade).toFixed(3)})`);
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.3;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(m.x, m.y);
        ctx.stroke();
      }
    }
  }
}

function drawCloudsScene(
  ctx: CanvasRenderingContext2D,
  sim: SceneSimulation,
  dt: number,
  isDay: boolean,
  overcast: boolean,
  particleFactor: number
): void {
  const { width, height, elapsed } = sim;

  if (!overcast) {
    if (isDay) {
      const sunX = width * 0.82;
      const sunY = height * 0.16;
      const r = clamp(Math.min(width, height) * 0.34, 70, 190);
      const glow = ctx.createRadialGradient(sunX, sunY, r * 0.05, sunX, sunY, r);
      glow.addColorStop(0, "rgba(255, 250, 220, 0.34)");
      glow.addColorStop(0.45, "rgba(253, 224, 71, 0.1)");
      glow.addColorStop(1, "rgba(253, 224, 71, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(sunX, sunY, r, 0, Math.PI * 2);
      ctx.fill();
    } else {
      drawStars(ctx, sim.stars, elapsed, particleFactor);
    }
  }

  const topColor: [number, number, number] = overcast
    ? isDay
      ? [226, 232, 240]
      : [120, 136, 160]
    : isDay
      ? [255, 255, 255]
      : [186, 204, 232];
  const bottomColor: [number, number, number] = overcast
    ? isDay
      ? [148, 163, 184]
      : [51, 65, 85]
    : isDay
      ? [203, 213, 225]
      : [71, 85, 105];

  const count = Math.max(3, Math.ceil(sim.clouds.length * particleFactor));
  for (let i = 0; i < count; i++) {
    const cloud = sim.clouds[i];
    cloud.x += cloud.speed * dt;
    if (cloud.x - cloud.scaleX * 1.4 > width) {
      cloud.x = -cloud.scaleX * 1.4;
    }
    drawCloudBank(ctx, cloud, topColor, bottomColor);
  }
}

function drawFogScene(
  ctx: CanvasRenderingContext2D,
  sim: SceneSimulation,
  isDay: boolean,
  particleFactor: number
): void {
  const { width, height, elapsed } = sim;
  const count = Math.max(3, Math.ceil(sim.fogWaves.length * particleFactor));
  const rgb = isDay ? "241, 245, 249" : "203, 213, 225";
  const stepX = Math.max(20, Math.floor(width / 22));

  for (let i = 0; i < count; i++) {
    const wave = sim.fogWaves[i];
    const baseY = wave.yRatio * height;
    const phase = wave.phase + elapsed * wave.speed;

    ctx.beginPath();
    ctx.moveTo(0, baseY + wave.thickness);
    for (let x = 0; x <= width + stepX; x += stepX) {
      const y =
        baseY +
        Math.sin((x / wave.wavelength) * Math.PI * 2 + phase) * wave.amplitude +
        Math.cos((x / (wave.wavelength * 0.55)) * Math.PI * 2 - phase * 0.65) *
          (wave.amplitude * 0.38);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(width, baseY + wave.thickness);
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, baseY - wave.amplitude, 0, baseY + wave.thickness);
    grad.addColorStop(0, `rgba(${rgb}, 0)`);
    grad.addColorStop(0.35, `rgba(${rgb}, ${wave.opacity.toFixed(3)})`);
    grad.addColorStop(0.75, `rgba(${rgb}, ${(wave.opacity * 0.58).toFixed(3)})`);
    grad.addColorStop(1, `rgba(${rgb}, 0)`);

    ctx.fillStyle = grad;
    ctx.fill();
  }
}

function drawRainScene(
  ctx: CanvasRenderingContext2D,
  sim: SceneSimulation,
  dt: number,
  isDay: boolean,
  isStorm: boolean,
  particleFactor: number
): void {
  const { width, height } = sim;

  // Upper brooding rain cloud layer
  const cloudCount = Math.max(2, Math.ceil(sim.clouds.length * particleFactor));
  const topColor: [number, number, number] = isStorm
    ? [100, 110, 146]
    : isDay
      ? [186, 202, 220]
      : [94, 112, 138];
  const bottomColor: [number, number, number] = isStorm
    ? [36, 40, 68]
    : isDay
      ? [100, 116, 139]
      : [30, 41, 59];

  for (let i = 0; i < cloudCount; i++) {
    const cloud = sim.clouds[i];
    cloud.x += cloud.speed * (isStorm ? 1.45 : 1.1) * dt;
    if (cloud.x - cloud.scaleX * 1.4 > width) {
      cloud.x = -cloud.scaleX * 1.4;
    }
    drawCloudBank(ctx, cloud, topColor, bottomColor);
  }

  // Gentle realistic distant cloud lightning for thunderstorm
  if (isStorm) {
    const l = sim.lightning;
    if (l.flashAlpha <= 0.002) {
      l.cooldown -= dt;
      if (l.cooldown <= 0) {
        l.age = 0;
        l.duration = 0.34 + Math.random() * 0.18;
        l.doublePulse = Math.random() > 0.38;
        l.peakAlpha = 0.22 + Math.random() * 0.1;
        l.flashAlpha = l.peakAlpha;
        l.originX = width * (0.18 + Math.random() * 0.64);
        l.originY = height * (0.06 + Math.random() * 0.18);
        l.radius = Math.max(width, height) * (0.42 + Math.random() * 0.24);
        l.boltSegments = createBoltSegments(l.originX, l.originY, height);
        l.cooldown = (particleFactor < 1 ? 8.5 : 5.5) + Math.random() * 6.5;
      }
    } else {
      l.age += dt;
      const t = l.age / l.duration;
      if (t >= 1) {
        l.flashAlpha = 0;
      } else if (l.doublePulse) {
        const pulse1 = Math.exp(-Math.pow((t - 0.14) / 0.11, 2));
        const pulse2 = 0.76 * Math.exp(-Math.pow((t - 0.54) / 0.16, 2));
        l.flashAlpha = l.peakAlpha * Math.max(pulse1, pulse2);
      } else {
        l.flashAlpha = l.peakAlpha * Math.exp(-Math.pow((t - 0.18) / 0.24, 2));
      }

      if (l.flashAlpha > 0.005) {
        // Soft cloud-diffused sheet lightning glow
        const glow = ctx.createRadialGradient(
          l.originX,
          l.originY,
          8,
          l.originX,
          l.originY,
          l.radius
        );
        glow.addColorStop(0, `rgba(238, 242, 255, ${(l.flashAlpha * 1.25).toFixed(3)})`);
        glow.addColorStop(0.38, `rgba(196, 181, 253, ${(l.flashAlpha * 0.58).toFixed(3)})`);
        glow.addColorStop(1, "rgba(129, 140, 248, 0)");
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, width, height);

        // Subtle distant bolt silhouette in upper cloud layer
        ctx.save();
        ctx.strokeStyle = `rgba(241, 245, 255, ${(l.flashAlpha * 1.65).toFixed(3)})`;
        ctx.lineCap = "round";
        for (let i = 0; i < l.boltSegments.length; i++) {
          const seg = l.boltSegments[i];
          ctx.lineWidth = seg.width;
          ctx.beginPath();
          ctx.moveTo(seg.x1, seg.y1);
          ctx.lineTo(seg.x2, seg.y2);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }

  // Angled translucent rain streaks
  const windSlope = isStorm ? -0.26 : -0.18;
  const dropCount = Math.max(20, Math.ceil(sim.rainDrops.length * particleFactor));
  ctx.lineCap = "round";

  for (let i = 0; i < dropCount; i++) {
    const drop = sim.rainDrops[i];
    drop.y += drop.speed * dt;
    drop.x += drop.speed * windSlope * dt;

    if (drop.y - drop.length > height) {
      drop.y = -drop.length - Math.random() * 40;
      drop.x = Math.random() * (width + 140) - 40;
    } else if (drop.x < -60) {
      drop.x = width + 40;
    }

    const tailX = drop.x - drop.length * windSlope;
    const tailY = drop.y - drop.length;
    const grad = ctx.createLinearGradient(tailX, tailY, drop.x, drop.y);
    const tint = isStorm ? "196, 222, 255" : isDay ? "224, 242, 254" : "186, 230, 253";
    grad.addColorStop(0, `rgba(${tint}, 0)`);
    grad.addColorStop(1, `rgba(${tint}, ${drop.opacity.toFixed(3)})`);

    ctx.strokeStyle = grad;
    ctx.lineWidth = drop.width;
    ctx.beginPath();
    ctx.moveTo(tailX, tailY);
    ctx.lineTo(drop.x, drop.y);
    ctx.stroke();
  }

  // Subtle bottom mist shimmer & landing ripples
  const shimmerHeight = Math.min(48, height * 0.16);
  const shimmer = ctx.createLinearGradient(0, height - shimmerHeight, 0, height);
  shimmer.addColorStop(0, "rgba(186, 230, 253, 0)");
  shimmer.addColorStop(1, isStorm ? "rgba(148, 163, 184, 0.14)" : "rgba(186, 230, 253, 0.12)");
  ctx.fillStyle = shimmer;
  ctx.fillRect(0, height - shimmerHeight, width, shimmerHeight);

  const splashCount = Math.max(3, Math.ceil(sim.splashes.length * particleFactor));
  for (let i = 0; i < splashCount; i++) {
    const sp = sim.splashes[i];
    sp.radius += sp.speed * dt;
    if (sp.radius >= sp.maxRadius) {
      sp.radius = 0.5;
      sp.x = Math.random() * width;
      sp.y = height * (0.91 + Math.random() * 0.07);
    }
    const lifeAlpha = sp.alpha * (1 - sp.radius / sp.maxRadius);
    ctx.strokeStyle = `rgba(224, 242, 254, ${lifeAlpha.toFixed(3)})`;
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.ellipse(sp.x, sp.y, sp.radius, sp.radius * 0.28, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function drawSnowScene(
  ctx: CanvasRenderingContext2D,
  sim: SceneSimulation,
  dt: number,
  particleFactor: number
): void {
  const { width, height, elapsed } = sim;
  const count = Math.max(18, Math.ceil(sim.snowFlakes.length * particleFactor));

  for (let i = 0; i < count; i++) {
    const f = sim.snowFlakes[i];
    f.y += f.speedY * dt;
    f.x += (Math.sin(elapsed * f.swayFreq + f.phase) * f.swayAmp + f.driftX) * dt;

    if (f.y - f.radius > height) {
      f.y = -f.radius - Math.random() * 24;
      f.x = Math.random() * width;
    }
    if (f.x < -f.radius * 2) f.x = width + f.radius * 2;
    if (f.x > width + f.radius * 2) f.x = -f.radius * 2;

    const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.radius);
    grad.addColorStop(0, `rgba(255, 255, 255, ${f.opacity.toFixed(3)})`);
    grad.addColorStop(0.45, `rgba(240, 249, 255, ${(f.opacity * 0.64).toFixed(3)})`);
    grad.addColorStop(1, "rgba(224, 242, 254, 0)");

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
    ctx.fill();
  }

  // Gentle frosted bottom horizon bloom
  const frostH = Math.min(44, height * 0.14);
  const frost = ctx.createLinearGradient(0, height - frostH, 0, height);
  frost.addColorStop(0, "rgba(240, 249, 255, 0)");
  frost.addColorStop(1, "rgba(224, 242, 254, 0.1)");
  ctx.fillStyle = frost;
  ctx.fillRect(0, height - frostH, width, frostH);
}

export const WeatherBackground: React.FC<WeatherBackgroundProps> = ({
  scene,
  isDay,
  animationsEnabled,
  reduceMotion,
  lowPowerMode,
  windowFocused,
  windowVisible,
  opacity,
  className = "",
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef<SceneSimulation | null>(null);

  const shouldAnimate = windowVisible && animationsEnabled && !reduceMotion;
  const throttled = !windowFocused || lowPowerMode;
  const clampedOpacity = clamp(Number.isFinite(opacity) ? opacity : 1, 0, 1);

  const throttledRef = useRef<boolean>(throttled);
  throttledRef.current = throttled;

  const skyGradient = useMemo(() => getWeatherGradient(scene, isDay), [scene, isDay]);
  const ambientHighlight = useMemo(() => getAmbientHighlight(scene, isDay), [scene, isDay]);

  useEffect(() => {
    if (!shouldAnimate) {
      return;
    }

    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) {
      return;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }

    let cancelled = false;
    let rafId = 0;
    let logicalWidth = 0;
    let logicalHeight = 0;
    let lastDrawTime = 0;
    const dprCap = lowPowerMode ? 1.0 : 1.5;

    const syncCanvasSize = () => {
      const rect = container.getBoundingClientRect();
      const nextWidth = Math.max(1, Math.round(rect.width || container.clientWidth || 320));
      const nextHeight = Math.max(1, Math.round(rect.height || container.clientHeight || 200));
      const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
      const pixelWidth = Math.max(1, Math.round(nextWidth * dpr));
      const pixelHeight = Math.max(1, Math.round(nextHeight * dpr));

      const sizeChanged = nextWidth !== logicalWidth || nextHeight !== logicalHeight;
      logicalWidth = nextWidth;
      logicalHeight = nextHeight;

      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      if (
        !simRef.current ||
        (sizeChanged &&
          (Math.abs(simRef.current.width - nextWidth) > 36 ||
            Math.abs(simRef.current.height - nextHeight) > 36))
      ) {
        simRef.current = createSimulation(scene, isDay, nextWidth, nextHeight);
      } else {
        simRef.current.width = nextWidth;
        simRef.current.height = nextHeight;
      }
    };

    // Always initialize fresh simulation when scene or isDay changes
    simRef.current = null;
    syncCanvasSize();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        if (!cancelled) {
          syncCanvasSize();
        }
      });
      resizeObserver.observe(container);
    } else {
      window.addEventListener("resize", syncCanvasSize);
    }

    const renderFrame = (now: number) => {
      if (cancelled) return;

      const isThrottled = throttledRef.current;
      if (lastDrawTime === 0) {
        lastDrawTime = now;
      }

      const elapsedSinceDraw = now - lastDrawTime;
      if (!isThrottled || elapsedSinceDraw >= THROTTLED_FRAME_MS || elapsedSinceDraw === 0) {
        const dt = clamp(elapsedSinceDraw / 1000, 0, isThrottled ? 0.14 : 0.08);
        lastDrawTime = now;

        const sim = simRef.current;
        if (sim && logicalWidth > 0 && logicalHeight > 0) {
          sim.elapsed += dt;
          ctx.clearRect(0, 0, logicalWidth, logicalHeight);
          const particleFactor = isThrottled ? 0.5 : 1;

          switch (scene) {
            case "clear":
              if (isDay) {
                drawClearDay(ctx, sim, dt, particleFactor);
              } else {
                drawClearNight(ctx, sim, dt, particleFactor);
              }
              break;
            case "partly-cloudy":
              drawCloudsScene(ctx, sim, dt, isDay, false, particleFactor);
              break;
            case "cloudy":
              drawCloudsScene(ctx, sim, dt, isDay, true, particleFactor);
              break;
            case "fog":
              drawFogScene(ctx, sim, isDay, particleFactor);
              break;
            case "rain":
              drawRainScene(ctx, sim, dt, isDay, false, particleFactor);
              break;
            case "thunderstorm":
              drawRainScene(ctx, sim, dt, isDay, true, particleFactor);
              break;
            case "snow":
              drawSnowScene(ctx, sim, dt, particleFactor);
              break;
          }
        }
      }

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      cancelled = true;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
      } else {
        window.removeEventListener("resize", syncCanvasSize);
      }
    };
  }, [scene, isDay, shouldAnimate, lowPowerMode]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      data-scene={scene}
      data-is-day={isDay ? "true" : "false"}
      data-animated={shouldAnimate ? "true" : "false"}
      className={`pointer-events-none absolute inset-0 overflow-hidden select-none ${className}`}
    >
      {/* Apple Weather Day/Night Sky Gradient */}
      <div
        className="absolute inset-0 transition-opacity duration-300"
        style={{
          background: skyGradient,
          opacity: clampedOpacity,
        }}
      />

      {/* Subtle Ambient Radial CSS Highlight (always active, even in static/0% CPU mode) */}
      <div
        className="absolute inset-0 transition-opacity duration-300"
        style={{
          background: ambientHighlight,
          opacity: clampedOpacity,
        }}
      />

      {/* Atmospheric Canvas Overlay (mounted only when animation is active) */}
      {shouldAnimate && (
        <canvas
          ref={canvasRef}
          className="absolute inset-0 h-full w-full"
          style={{ opacity: clampedOpacity }}
        />
      )}

      {/* Subtle bottom depth scrim to preserve foreground legibility */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(180deg, rgba(255, 255, 255, 0.04) 0%, rgba(0, 0, 0, 0) 36%, rgba(4, 10, 24, 0.22) 100%)",
          opacity: clampedOpacity,
        }}
      />
    </div>
  );
};

export default WeatherBackground;
