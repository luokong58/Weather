import { describe, expect, it } from "vitest";
import {
  getWeatherGradient,
  getWmoInfo,
  type WeatherScene,
} from "@/utils/wmo";

describe("getWmoInfo", () => {
  it("maps clear sky codes (0, 1) with day vs night icons", () => {
    const day0 = getWmoInfo(0, true);
    expect(day0).toEqual({
      code: 0,
      labelZh: "晴朗",
      labelEn: "Clear Sky",
      scene: "clear",
      iconKey: "sun",
    });

    const night0 = getWmoInfo(0, false);
    expect(night0).toEqual({
      code: 0,
      labelZh: "晴朗",
      labelEn: "Clear Sky",
      scene: "clear",
      iconKey: "moon",
    });

    const day1 = getWmoInfo(1, true);
    expect(day1.scene).toBe("clear");
    expect(day1.labelZh).toBe("大部晴朗");
    expect(day1.labelEn).toBe("Mainly Clear");
    expect(day1.iconKey).toBe("sun");

    const night1 = getWmoInfo(1, false);
    expect(night1.iconKey).toBe("moon");
  });

  it("maps partly-cloudy (2) and overcast/cloudy (3) codes with day vs night icons", () => {
    const pcDay = getWmoInfo(2, true);
    expect(pcDay).toEqual({
      code: 2,
      labelZh: "局部多云",
      labelEn: "Partly Cloudy",
      scene: "partly-cloudy",
      iconKey: "partly-cloudy-day",
    });

    const pcNight = getWmoInfo(2, false);
    expect(pcNight.scene).toBe("partly-cloudy");
    expect(pcNight.iconKey).toBe("partly-cloudy-night");

    const overcastDay = getWmoInfo(3, true);
    const overcastNight = getWmoInfo(3, false);
    expect(overcastDay.scene).toBe("cloudy");
    expect(overcastDay.labelZh).toBe("阴天");
    expect(overcastDay.labelEn).toBe("Overcast");
    expect(overcastDay.iconKey).toBe("cloudy");
    expect(overcastNight.iconKey).toBe("cloudy");
  });

  it("maps fog codes (45, 48)", () => {
    const fog = getWmoInfo(45, true);
    expect(fog.scene).toBe("fog");
    expect(fog.iconKey).toBe("fog");
    expect(fog.labelZh).toBe("有雾");
    expect(fog.labelEn).toBe("Fog");

    const rimeFog = getWmoInfo(48, false);
    expect(rimeFog.scene).toBe("fog");
    expect(rimeFog.iconKey).toBe("fog");
    expect(rimeFog.labelZh).toBe("冻雾");
    expect(rimeFog.labelEn).toBe("Depositing Rime Fog");
  });

  it("maps drizzle and freezing drizzle codes (51, 53, 55, 56, 57)", () => {
    for (const code of [51, 53, 55]) {
      const info = getWmoInfo(code, true);
      expect(info.scene).toBe("rain");
      expect(info.iconKey).toBe("drizzle");
      expect(info.code).toBe(code);
    }

    for (const code of [56, 57]) {
      const info = getWmoInfo(code, false);
      expect(info.scene).toBe("rain");
      expect(info.iconKey).toBe("sleet");
      expect(info.code).toBe(code);
    }
  });

  it("maps rain, freezing rain, and rain shower codes (61-67, 80-82)", () => {
    for (const code of [61, 63, 80, 81]) {
      const info = getWmoInfo(code, true);
      expect(info.scene).toBe("rain");
      expect(info.iconKey).toBe("rain");
    }

    for (const code of [65, 82]) {
      const info = getWmoInfo(code, false);
      expect(info.scene).toBe("rain");
      expect(info.iconKey).toBe("heavy-rain");
    }

    for (const code of [66, 67]) {
      const info = getWmoInfo(code, true);
      expect(info.scene).toBe("rain");
      expect(info.iconKey).toBe("sleet");
    }
  });

  it("maps snow and snow shower codes (71, 73, 75, 77, 85, 86)", () => {
    for (const code of [71, 73, 75, 77, 85, 86]) {
      const dayInfo = getWmoInfo(code, true);
      const nightInfo = getWmoInfo(code, false);
      expect(dayInfo.scene).toBe("snow");
      expect(dayInfo.iconKey).toBe("snow");
      expect(nightInfo.scene).toBe("snow");
      expect(nightInfo.iconKey).toBe("snow");
    }
  });

  it("maps thunderstorm codes (95, 96, 99)", () => {
    for (const code of [95, 96, 99]) {
      const dayInfo = getWmoInfo(code, true);
      const nightInfo = getWmoInfo(code, false);
      expect(dayInfo.scene).toBe("thunderstorm");
      expect(dayInfo.iconKey).toBe("thunderstorm");
      expect(nightInfo.scene).toBe("thunderstorm");
      expect(nightInfo.iconKey).toBe("thunderstorm");
    }
    expect(getWmoInfo(95).labelZh).toBe("雷阵雨");
    expect(getWmoInfo(96).labelEn).toBe("Thunderstorm with Slight Hail");
    expect(getWmoInfo(99).labelZh).toBe("强雷暴伴冰雹");
  });

  it("defaults isDay to true when omitted", () => {
    expect(getWmoInfo(0).iconKey).toBe("sun");
    expect(getWmoInfo(2).iconKey).toBe("partly-cloudy-day");
  });

  it("handles null, undefined, NaN, and Infinity safely by falling back to code 0", () => {
    expect(getWmoInfo(null, true)).toEqual(getWmoInfo(0, true));
    expect(getWmoInfo(undefined, false)).toEqual(getWmoInfo(0, false));
    expect(getWmoInfo(Number.NaN, true)).toEqual(getWmoInfo(0, true));
    expect(getWmoInfo(Number.POSITIVE_INFINITY, false)).toEqual(getWmoInfo(0, false));
  });

  it("rounds floating-point WMO codes to the nearest integer", () => {
    expect(getWmoInfo(61.4, true).code).toBe(61);
    expect(getWmoInfo(61.4, true).iconKey).toBe("rain");
    expect(getWmoInfo(94.6, false).code).toBe(95);
    expect(getWmoInfo(94.6, false).scene).toBe("thunderstorm");
  });

  it("falls back to partly-cloudy for unknown finite WMO codes while respecting isDay", () => {
    const unknownDay = getWmoInfo(42, true);
    expect(unknownDay).toEqual({
      code: 42,
      labelZh: "多云",
      labelEn: "Cloudy",
      scene: "partly-cloudy",
      iconKey: "partly-cloudy-day",
    });

    const unknownNight = getWmoInfo(999, false);
    expect(unknownNight).toEqual({
      code: 999,
      labelZh: "多云",
      labelEn: "Cloudy",
      scene: "partly-cloudy",
      iconKey: "partly-cloudy-night",
    });
  });
});

describe("getWeatherGradient", () => {
  const ALL_SCENES: WeatherScene[] = [
    "clear",
    "partly-cloudy",
    "cloudy",
    "fog",
    "rain",
    "snow",
    "thunderstorm",
  ];

  it("returns valid CSS linear-gradient strings for every scene in day and night", () => {
    for (const scene of ALL_SCENES) {
      const dayGradient = getWeatherGradient(scene, true);
      const nightGradient = getWeatherGradient(scene, false);

      expect(dayGradient).toMatch(/^linear-gradient\(160deg, #[0-9a-f]{6} 0%, #[0-9a-f]{6} \d+%, #[0-9a-f]{6} 100%\)$/i);
      expect(nightGradient).toMatch(/^linear-gradient\(160deg, #[0-9a-f]{6} 0%, #[0-9a-f]{6} \d+%, #[0-9a-f]{6} 100%\)$/i);
      expect(dayGradient).not.toBe(nightGradient);
    }
  });

  it("produces unique gradients across all weather scenes for both day and night", () => {
    const daySet = new Set(ALL_SCENES.map((s) => getWeatherGradient(s, true)));
    const nightSet = new Set(ALL_SCENES.map((s) => getWeatherGradient(s, false)));

    expect(daySet.size).toBe(ALL_SCENES.length);
    expect(nightSet.size).toBe(ALL_SCENES.length);
  });
});
