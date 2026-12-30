import React, { useId } from "react";
import { motion, type TargetAndTransition, type Transition } from "framer-motion";
import { getWmoInfo, type WmoInfo } from "../utils/wmo";

export interface WeatherIconProps {
  weatherCode: number;
  isDay?: boolean;
  size?: number;
  animated?: boolean;
  className?: string;
}

interface AnimGroupProps {
  animated: boolean;
  initial?: TargetAndTransition;
  animate: TargetAndTransition;
  transition: Transition;
  origin?: string;
  children: React.ReactNode;
}

const AnimGroup: React.FC<AnimGroupProps> = ({
  animated,
  initial,
  animate,
  transition,
  origin,
  children,
}) => {
  if (!animated) {
    return <g>{children}</g>;
  }
  return (
    <motion.g
      initial={initial}
      animate={animate}
      transition={transition}
      style={origin ? { transformOrigin: origin } : undefined}
    >
      {children}
    </motion.g>
  );
};

const MAIN_CLOUD_PATH =
  "M18.5 42 H45.5 C50.75 42 55 37.97 55 33 C55 28.44 51.42 24.67 46.8 24.08 C45.35 17.95 39.85 13.5 33.3 13.5 C26.35 13.5 20.62 18.55 19.65 25.15 C14.7 25.55 11 29.02 11 33.5 C11 38.2 14.36 42 18.5 42 Z";

const BACK_CLOUD_PATH =
  "M23 33.5 H46.5 C50.64 33.5 54 30.32 54 26.4 C54 22.8 51.2 19.84 47.55 19.38 C46.4 14.56 42.1 11 36.9 11 C31.4 11 26.9 14.98 26.15 20.18 C22.25 20.5 19.3 23.25 19.3 26.8 C19.3 30.5 20.8 33.5 23 33.5 Z";

const CRESCENT_PATH =
  "M 38.74 15.31 A 18 18 0 1 0 47.89 40.45 A 14.8 14.8 0 0 1 38.74 15.31 Z";

function renderSparkleStar(cx: number, cy: number, r: number, fill: string, opacity = 0.92) {
  const inner = r * 0.28;
  const d = `M ${cx} ${cy - r} Q ${cx + inner * 0.35} ${cy - inner * 0.35} ${cx + r} ${cy} Q ${cx + inner * 0.35} ${cy + inner * 0.35} ${cx} ${cy + r} Q ${cx - inner * 0.35} ${cy + inner * 0.35} ${cx - r} ${cy} Q ${cx - inner * 0.35} ${cy - inner * 0.35} ${cx} ${cy - r} Z`;
  return <path d={d} fill={fill} opacity={opacity} />;
}

function renderSnowCrystal(cx: number, cy: number, r: number, stroke: string) {
  const d = r * 0.72;
  return (
    <g stroke={stroke} strokeWidth="1.5" strokeLinecap="round">
      <line x1={cx} y1={cy - r} x2={cx} y2={cy + r} />
      <line x1={cx - r} y1={cy} x2={cx + r} y2={cy} />
      <line x1={cx - d} y1={cy - d} x2={cx + d} y2={cy + d} />
      <line x1={cx + d} y1={cy - d} x2={cx - d} y2={cy + d} />
    </g>
  );
}

export const WeatherIcon: React.FC<WeatherIconProps> = ({
  weatherCode,
  isDay = true,
  size = 48,
  animated = true,
  className = "",
}) => {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const info: WmoInfo = getWmoInfo(weatherCode, isDay);
  const key = info.iconKey;

  const id = (name: string) => `wi-${uid}-${name}`;

  const renderIconBody = () => {
    switch (key) {
      case "sun":
        return (
          <g>
            {/* Outer warm glow */}
            <AnimGroup
              animated={animated}
              animate={{ scale: [1, 1.08, 1], opacity: [0.78, 1, 0.78] }}
              transition={{ duration: 4.2, repeat: Infinity, ease: "easeInOut" }}
              origin="32px 32px"
            >
              <circle cx="32" cy="32" r="26" fill={`url(#${id("sunGlow")})`} />
            </AnimGroup>

            {/* Radiant sun beams */}
            <AnimGroup
              animated={animated}
              animate={{ rotate: 360 }}
              transition={{ duration: 36, repeat: Infinity, ease: "linear" }}
              origin="32px 32px"
            >
              {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
                <line
                  key={deg}
                  x1="32"
                  y1="7.5"
                  x2="32"
                  y2="13.5"
                  stroke={`url(#${id("sunRay")})`}
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  transform={`rotate(${deg} 32 32)`}
                />
              ))}
            </AnimGroup>

            {/* Luminous golden sphere */}
            <AnimGroup
              animated={animated}
              animate={{ scale: [1, 1.03, 1] }}
              transition={{ duration: 3.6, repeat: Infinity, ease: "easeInOut" }}
              origin="32px 32px"
            >
              <circle
                cx="32"
                cy="32"
                r="14.5"
                fill={`url(#${id("sunSphere")})`}
                filter={`url(#${id("softGlow")})`}
              />
              <ellipse cx="27.5" cy="26.5" rx="5.5" ry="3.5" fill="#ffffff" opacity="0.34" transform="rotate(-24 27.5 26.5)" />
            </AnimGroup>
          </g>
        );

      case "moon":
        return (
          <g>
            {/* Silvery atmospheric halo */}
            <AnimGroup
              animated={animated}
              animate={{ scale: [1, 1.07, 1], opacity: [0.7, 0.98, 0.7] }}
              transition={{ duration: 4.8, repeat: Infinity, ease: "easeInOut" }}
              origin="32px 32px"
            >
              <circle cx="31" cy="33" r="24" fill={`url(#${id("moonGlow")})`} />
            </AnimGroup>

            {/* Twinkling companion stars */}
            <AnimGroup
              animated={animated}
              animate={{ opacity: [0.45, 1, 0.45], scale: [0.85, 1.15, 0.85] }}
              transition={{ duration: 2.8, repeat: Infinity, ease: "easeInOut" }}
              origin="47px 17px"
            >
              {renderSparkleStar(47, 17, 4.4, "#F8FAFC")}
            </AnimGroup>
            <AnimGroup
              animated={animated}
              animate={{ opacity: [0.9, 0.35, 0.9], scale: [1.05, 0.8, 1.05] }}
              transition={{ duration: 3.4, repeat: Infinity, ease: "easeInOut", delay: 0.6 }}
              origin="51px 28px"
            >
              {renderSparkleStar(51, 28, 2.8, "#BAE6FD")}
            </AnimGroup>

            {/* Crescent body */}
            <AnimGroup
              animated={animated}
              animate={{ y: [0, -1.6, 0] }}
              transition={{ duration: 4.4, repeat: Infinity, ease: "easeInOut" }}
              origin="32px 32px"
            >
              <path
                d={CRESCENT_PATH}
                fill={`url(#${id("moonGrad")})`}
                filter={`url(#${id("softGlow")})`}
              />
            </AnimGroup>
          </g>
        );

      case "partly-cloudy-day":
        return (
          <g>
            {/* Sun behind cloud */}
            <AnimGroup
              animated={animated}
              animate={{ scale: [1, 1.06, 1], opacity: [0.92, 1, 0.92] }}
              transition={{ duration: 3.8, repeat: Infinity, ease: "easeInOut" }}
              origin="42px 22px"
            >
              <circle cx="42" cy="22" r="18" fill={`url(#${id("sunGlow")})`} />
              <circle
                cx="42"
                cy="22"
                r="10.8"
                fill={`url(#${id("sunSphere")})`}
                filter={`url(#${id("softGlow")})`}
              />
            </AnimGroup>

            {/* Sculpted foreground cloud */}
            <AnimGroup
              animated={animated}
              animate={{ x: [0, 2.2, 0] }}
              transition={{ duration: 5.4, repeat: Infinity, ease: "easeInOut" }}
            >
              <g transform="translate(-3, 7) scale(0.92)">
                <path
                  d={MAIN_CLOUD_PATH}
                  fill={`url(#${id("cloudLight")})`}
                  filter={`url(#${id("cloudShadow")})`}
                />
                <path
                  d={MAIN_CLOUD_PATH}
                  fill={`url(#${id("cloudTopSheen")})`}
                  opacity="0.72"
                />
              </g>
            </AnimGroup>
          </g>
        );

      case "partly-cloudy-night":
        return (
          <g>
            {/* Moon peeking from upper right */}
            <AnimGroup
              animated={animated}
              animate={{ y: [0, -1.2, 0] }}
              transition={{ duration: 4.6, repeat: Infinity, ease: "easeInOut" }}
              origin="44px 20px"
            >
              <circle cx="44" cy="20" r="16" fill={`url(#${id("moonGlow")})`} />
              <g transform="translate(22, -2) scale(0.66)">
                <path d={CRESCENT_PATH} fill={`url(#${id("moonGrad")})`} />
              </g>
            </AnimGroup>

            {/* Companion star */}
            <AnimGroup
              animated={animated}
              animate={{ opacity: [0.45, 1, 0.45], scale: [0.85, 1.12, 0.85] }}
              transition={{ duration: 2.9, repeat: Infinity, ease: "easeInOut" }}
              origin="20px 15px"
            >
              {renderSparkleStar(20, 15, 3.2, "#E0F2FE")}
            </AnimGroup>

            {/* Cool moonlit foreground cloud */}
            <AnimGroup
              animated={animated}
              animate={{ x: [0, 2, 0] }}
              transition={{ duration: 5.8, repeat: Infinity, ease: "easeInOut" }}
            >
              <g transform="translate(-3, 8) scale(0.92)">
                <path
                  d={MAIN_CLOUD_PATH}
                  fill={`url(#${id("cloudNight")})`}
                  filter={`url(#${id("cloudShadow")})`}
                />
                <path
                  d={MAIN_CLOUD_PATH}
                  fill={`url(#${id("cloudTopSheen")})`}
                  opacity="0.45"
                />
              </g>
            </AnimGroup>
          </g>
        );

      case "cloudy":
        return (
          <g>
            {/* Deeper back cloud */}
            <AnimGroup
              animated={animated}
              animate={{ x: [0, -2.2, 0] }}
              transition={{ duration: 6.4, repeat: Infinity, ease: "easeInOut" }}
            >
              <g transform="translate(3, 5) scale(0.95)">
                <path d={BACK_CLOUD_PATH} fill={`url(#${id("cloudMid")})`} />
              </g>
            </AnimGroup>

            {/* Foreground luminous cloud */}
            <AnimGroup
              animated={animated}
              animate={{ x: [0, 2.2, 0] }}
              transition={{ duration: 5.2, repeat: Infinity, ease: "easeInOut" }}
            >
              <g transform="translate(-2, 7) scale(0.95)">
                <path
                  d={MAIN_CLOUD_PATH}
                  fill={`url(#${id("cloudLight")})`}
                  filter={`url(#${id("cloudShadow")})`}
                />
                <path
                  d={MAIN_CLOUD_PATH}
                  fill={`url(#${id("cloudTopSheen")})`}
                  opacity="0.6"
                />
              </g>
            </AnimGroup>
          </g>
        );

      case "fog":
        return (
          <g>
            {/* Soft misty cloud crown */}
            <AnimGroup
              animated={animated}
              animate={{ x: [0, 1.8, 0] }}
              transition={{ duration: 6, repeat: Infinity, ease: "easeInOut" }}
            >
              <g transform="translate(0, -2) scale(0.95)">
                <path
                  d={MAIN_CLOUD_PATH}
                  fill={`url(#${id("cloudMid")})`}
                  opacity="0.92"
                />
              </g>
            </AnimGroup>

            {/* Layered horizontal mist bars */}
            {[
              { x1: 11, x2: 53, y: 44, dx: 2.8, dur: 4.4 },
              { x1: 15, x2: 49, y: 50, dx: -2.6, dur: 5.0 },
              { x1: 19, x2: 45, y: 56, dx: 2.2, dur: 4.8 },
            ].map((bar, idx) => (
              <AnimGroup
                key={idx}
                animated={animated}
                animate={{ x: [-bar.dx, bar.dx, -bar.dx], opacity: [0.58, 0.94, 0.58] }}
                transition={{ duration: bar.dur, repeat: Infinity, ease: "easeInOut" }}
              >
                <line
                  x1={bar.x1}
                  y1={bar.y}
                  x2={bar.x2}
                  y2={bar.y}
                  stroke={`url(#${id("fogBar")})`}
                  strokeWidth="3.4"
                  strokeLinecap="round"
                />
              </AnimGroup>
            ))}
          </g>
        );

      case "drizzle":
        return (
          <g>
            <g transform="translate(0, -3) scale(0.95)">
              <path
                d={MAIN_CLOUD_PATH}
                fill={`url(#${id("cloudLight")})`}
                filter={`url(#${id("cloudShadow")})`}
              />
            </g>

            {/* Delicate falling drizzle droplets */}
            {[
              { cx: 22, cy: 46, delay: 0 },
              { cx: 32, cy: 49, delay: 0.42 },
              { cx: 42, cy: 46, delay: 0.84 },
            ].map((d, idx) => (
              <AnimGroup
                key={idx}
                animated={animated}
                initial={{ y: -3, x: 1, opacity: 0 }}
                animate={{ y: [-3, 9], x: [1, -2.5], opacity: [0, 0.95, 0] }}
                transition={{
                  duration: 1.5,
                  repeat: Infinity,
                  ease: "easeIn",
                  delay: d.delay,
                }}
              >
                <line
                  x1={d.cx}
                  y1={d.cy}
                  x2={d.cx - 1.8}
                  y2={d.cy + 5.2}
                  stroke={`url(#${id("rainDrop")})`}
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
              </AnimGroup>
            ))}
          </g>
        );

      case "rain":
        return (
          <g>
            <g transform="translate(0, -4) scale(0.96)">
              <path
                d={MAIN_CLOUD_PATH}
                fill={`url(#${id("cloudMid")})`}
                filter={`url(#${id("cloudShadow")})`}
              />
              <path
                d={MAIN_CLOUD_PATH}
                fill={`url(#${id("cloudTopSheen")})`}
                opacity="0.45"
              />
            </g>

            {/* Crisp angled rain streaks */}
            {[
              { x: 19, y: 42, len: 9.5, delay: 0 },
              { x: 28, y: 44, len: 10.5, delay: 0.28 },
              { x: 37, y: 42, len: 9.5, delay: 0.56 },
              { x: 45, y: 44, len: 9.5, delay: 0.82 },
            ].map((drop, idx) => (
              <AnimGroup
                key={idx}
                animated={animated}
                initial={{ y: -3, x: 1.5, opacity: 0 }}
                animate={{ y: [-3, 10], x: [1.5, -3], opacity: [0, 1, 0] }}
                transition={{
                  duration: 1.15,
                  repeat: Infinity,
                  ease: "linear",
                  delay: drop.delay,
                }}
              >
                <line
                  x1={drop.x}
                  y1={drop.y}
                  x2={drop.x - 3}
                  y2={drop.y + drop.len}
                  stroke={`url(#${id("rainDrop")})`}
                  strokeWidth="2.6"
                  strokeLinecap="round"
                />
              </AnimGroup>
            ))}
          </g>
        );

      case "heavy-rain":
        return (
          <g>
            <g transform="translate(3, -5) scale(0.92)">
              <path d={BACK_CLOUD_PATH} fill={`url(#${id("cloudStorm")})`} />
            </g>
            <g transform="translate(-2, -4) scale(0.96)">
              <path
                d={MAIN_CLOUD_PATH}
                fill={`url(#${id("cloudMid")})`}
                filter={`url(#${id("cloudShadow")})`}
              />
            </g>

            {/* Dense brisk rainfall streaks */}
            {[
              { x: 17, y: 41, len: 11.5, delay: 0 },
              { x: 24, y: 43, len: 12.5, delay: 0.16 },
              { x: 31, y: 41, len: 11.5, delay: 0.34 },
              { x: 38, y: 43, len: 12.5, delay: 0.5 },
              { x: 45, y: 41, len: 11.5, delay: 0.68 },
              { x: 51, y: 43, len: 10.5, delay: 0.84 },
            ].map((drop, idx) => (
              <AnimGroup
                key={idx}
                animated={animated}
                initial={{ y: -4, x: 2, opacity: 0 }}
                animate={{ y: [-4, 11], x: [2, -3.5], opacity: [0, 1, 0] }}
                transition={{
                  duration: 0.9,
                  repeat: Infinity,
                  ease: "linear",
                  delay: drop.delay,
                }}
              >
                <line
                  x1={drop.x}
                  y1={drop.y}
                  x2={drop.x - 3.6}
                  y2={drop.y + drop.len}
                  stroke={`url(#${id("rainHeavy")})`}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                />
              </AnimGroup>
            ))}
          </g>
        );

      case "snow":
        return (
          <g>
            <g transform="translate(0, -4) scale(0.95)">
              <path
                d={MAIN_CLOUD_PATH}
                fill={`url(#${id("cloudSnow")})`}
                filter={`url(#${id("cloudShadow")})`}
              />
            </g>

            {/* Drifting snowflakes & ice crystals */}
            {[
              { cx: 20, cy: 46, r: 3.4, crystal: true, delay: 0 },
              { cx: 32, cy: 50, r: 3.8, crystal: true, delay: 0.6 },
              { cx: 44, cy: 46, r: 3.3, crystal: true, delay: 1.1 },
              { cx: 26, cy: 55, r: 2.0, crystal: false, delay: 0.3 },
              { cx: 39, cy: 55, r: 1.9, crystal: false, delay: 0.9 },
            ].map((flake, idx) => (
              <AnimGroup
                key={idx}
                animated={animated}
                initial={{ y: -4, x: 0, opacity: 0 }}
                animate={{
                  y: [-4, 8],
                  x: [0, idx % 2 === 0 ? 2.5 : -2.5, 0],
                  opacity: [0, 0.96, 0],
                }}
                transition={{
                  duration: 2.4,
                  repeat: Infinity,
                  ease: "easeInOut",
                  delay: flake.delay,
                }}
              >
                {flake.crystal ? (
                  renderSnowCrystal(flake.cx, flake.cy, flake.r, "#E0F2FE")
                ) : (
                  <circle cx={flake.cx} cy={flake.cy} r={flake.r} fill="#FFFFFF" opacity="0.92" />
                )}
              </AnimGroup>
            ))}
          </g>
        );

      case "sleet":
        return (
          <g>
            <g transform="translate(0, -4) scale(0.95)">
              <path
                d={MAIN_CLOUD_PATH}
                fill={`url(#${id("cloudMid")})`}
                filter={`url(#${id("cloudShadow")})`}
              />
            </g>

            {/* Alternating icy rain streaks */}
            {[
              { x: 20, y: 42, delay: 0 },
              { x: 35, y: 42, delay: 0.45 },
              { x: 47, y: 43, delay: 0.85 },
            ].map((drop, idx) => (
              <AnimGroup
                key={`r-${idx}`}
                animated={animated}
                initial={{ y: -3, x: 1.5, opacity: 0 }}
                animate={{ y: [-3, 9], x: [1.5, -2.5], opacity: [0, 0.95, 0] }}
                transition={{
                  duration: 1.2,
                  repeat: Infinity,
                  ease: "linear",
                  delay: drop.delay,
                }}
              >
                <line
                  x1={drop.x}
                  y1={drop.y}
                  x2={drop.x - 2.6}
                  y2={drop.y + 8.5}
                  stroke={`url(#${id("rainDrop")})`}
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
              </AnimGroup>
            ))}

            {/* Frosted sleet ice pellets */}
            {[
              { cx: 26, cy: 48, delay: 0.2 },
              { cx: 41, cy: 50, delay: 0.7 },
            ].map((pellet, idx) => (
              <AnimGroup
                key={`p-${idx}`}
                animated={animated}
                initial={{ y: -4, opacity: 0 }}
                animate={{ y: [-4, 8], x: [0, -1.5], opacity: [0, 1, 0] }}
                transition={{
                  duration: 1.55,
                  repeat: Infinity,
                  ease: "easeIn",
                  delay: pellet.delay,
                }}
              >
                <circle
                  cx={pellet.cx}
                  cy={pellet.cy}
                  r="2.4"
                  fill="#F0F9FF"
                  stroke="#7DD3FC"
                  strokeWidth="1"
                />
              </AnimGroup>
            ))}
          </g>
        );

      case "thunderstorm":
        return (
          <g>
            {/* Dark storm cloud layers */}
            <g transform="translate(3, -5) scale(0.92)">
              <path d={BACK_CLOUD_PATH} fill={`url(#${id("cloudStormDeep")})`} />
            </g>
            <g transform="translate(-2, -4) scale(0.96)">
              <path
                d={MAIN_CLOUD_PATH}
                fill={`url(#${id("cloudStorm")})`}
                filter={`url(#${id("cloudShadow")})`}
              />
            </g>

            {/* Flanking rain streaks */}
            {[
              { x: 18, y: 42, delay: 0 },
              { x: 47, y: 42, delay: 0.48 },
            ].map((drop, idx) => (
              <AnimGroup
                key={idx}
                animated={animated}
                initial={{ y: -3, x: 1.5, opacity: 0 }}
                animate={{ y: [-3, 9], x: [1.5, -2.5], opacity: [0, 0.9, 0] }}
                transition={{
                  duration: 0.95,
                  repeat: Infinity,
                  ease: "linear",
                  delay: drop.delay,
                }}
              >
                <line
                  x1={drop.x}
                  y1={drop.y}
                  x2={drop.x - 3}
                  y2={drop.y + 9}
                  stroke={`url(#${id("rainHeavy")})`}
                  strokeWidth="2.3"
                  strokeLinecap="round"
                />
              </AnimGroup>
            ))}

            {/* Glowing golden lightning bolt */}
            <AnimGroup
              animated={animated}
              animate={{
                opacity: [0.82, 1, 0.72, 1, 0.82],
                scale: [1, 1.04, 0.99, 1.03, 1],
              }}
              transition={{
                duration: 2.8,
                repeat: Infinity,
                ease: "easeInOut",
                times: [0, 0.14, 0.24, 0.34, 1],
              }}
              origin="33px 45px"
            >
              <path
                d="M 35.5 32 L 24.5 46.5 H 32.2 L 28.5 59.5 L 41.5 43.2 H 33.6 L 35.5 32 Z"
                fill={`url(#${id("boltGrad")})`}
                filter={`url(#${id("boltGlow")})`}
              />
            </AnimGroup>
          </g>
        );
    }
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      role="img"
      aria-label={`${info.labelZh} (${info.labelEn})`}
      data-icon-key={key}
      className={`shrink-0 overflow-visible select-none ${className}`}
    >
      <defs>
        {/* Sun Gradients */}
        <radialGradient id={id("sunSphere")} cx="38%" cy="32%" r="68%">
          <stop offset="0%" stopColor="#FFFBEB" />
          <stop offset="35%" stopColor="#FDE047" />
          <stop offset="80%" stopColor="#F59E0B" />
          <stop offset="100%" stopColor="#EA580C" />
        </radialGradient>
        <radialGradient id={id("sunGlow")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FEF08A" stopOpacity="0.62" />
          <stop offset="55%" stopColor="#FBBF24" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#F59E0B" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id("sunRay")} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>

        {/* Moon Gradients */}
        <linearGradient id={id("moonGrad")} x1="18%" y1="12%" x2="82%" y2="88%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="48%" stopColor="#E0F2FE" />
          <stop offset="100%" stopColor="#93C5FD" />
        </linearGradient>
        <radialGradient id={id("moonGlow")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#BAE6FD" stopOpacity="0.46" />
          <stop offset="58%" stopColor="#60A5FA" stopOpacity="0.14" />
          <stop offset="100%" stopColor="#3B82F6" stopOpacity="0" />
        </radialGradient>

        {/* Sculpted Cloud Gradients */}
        <linearGradient id={id("cloudLight")} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="56%" stopColor="#F1F5F9" />
          <stop offset="100%" stopColor="#CBD5E1" />
        </linearGradient>
        <linearGradient id={id("cloudTopSheen")} x1="20%" y1="0%" x2="40%" y2="65%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={id("cloudNight")} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#F1F5F9" />
          <stop offset="55%" stopColor="#CBD5E1" />
          <stop offset="100%" stopColor="#94A3B8" />
        </linearGradient>
        <linearGradient id={id("cloudMid")} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#E2E8F0" />
          <stop offset="55%" stopColor="#CBD5E1" />
          <stop offset="100%" stopColor="#94A3B8" />
        </linearGradient>
        <linearGradient id={id("cloudSnow")} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="60%" stopColor="#E0F2FE" />
          <stop offset="100%" stopColor="#BAE6FD" />
        </linearGradient>
        <linearGradient id={id("cloudStorm")} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#CBD5E1" />
          <stop offset="50%" stopColor="#64748B" />
          <stop offset="100%" stopColor="#475569" />
        </linearGradient>
        <linearGradient id={id("cloudStormDeep")} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#94A3B8" />
          <stop offset="100%" stopColor="#334155" />
        </linearGradient>

        {/* Precipitation & Fog Gradients */}
        <linearGradient id={id("fogBar")} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#E2E8F0" stopOpacity="0.28" />
          <stop offset="50%" stopColor="#F8FAFC" stopOpacity="0.96" />
          <stop offset="100%" stopColor="#E2E8F0" stopOpacity="0.28" />
        </linearGradient>
        <linearGradient id={id("rainDrop")} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#BAE6FD" />
          <stop offset="100%" stopColor="#38BDF8" />
        </linearGradient>
        <linearGradient id={id("rainHeavy")} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#7DD3FC" />
          <stop offset="100%" stopColor="#0284C7" />
        </linearGradient>
        <linearGradient id={id("boltGrad")} x1="25%" y1="0%" x2="75%" y2="100%">
          <stop offset="0%" stopColor="#FEF9C3" />
          <stop offset="45%" stopColor="#FACC15" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>

        {/* Soft Apple Weather Glow & Depth Filters */}
        <filter id={id("softGlow")} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="1.6" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <filter id={id("boltGlow")} x="-45%" y="-35%" width="190%" height="180%">
          <feGaussianBlur stdDeviation="2.1" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <filter id={id("cloudShadow")} x="-20%" y="-20%" width="140%" height="150%">
          <feDropShadow dx="0" dy="2.5" stdDeviation="2.4" floodColor="#0F172A" floodOpacity="0.28" />
        </filter>
      </defs>

      {renderIconBody()}
    </svg>
  );
};

export default WeatherIcon;
