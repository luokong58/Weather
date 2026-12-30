export type WeatherScene =
  | "clear"
  | "partly-cloudy"
  | "cloudy"
  | "fog"
  | "rain"
  | "snow"
  | "thunderstorm";

export interface WmoInfo {
  code: number;
  labelZh: string;
  labelEn: string;
  scene: WeatherScene;
  iconKey:
    | "sun"
    | "moon"
    | "partly-cloudy-day"
    | "partly-cloudy-night"
    | "cloudy"
    | "fog"
    | "drizzle"
    | "rain"
    | "heavy-rain"
    | "snow"
    | "sleet"
    | "thunderstorm";
}

const WMO_TABLE: Record<number, Omit<WmoInfo, "code" | "iconKey"> & { dayIcon: WmoInfo["iconKey"]; nightIcon: WmoInfo["iconKey"] }> = {
  0: { labelZh: "晴朗", labelEn: "Clear Sky", scene: "clear", dayIcon: "sun", nightIcon: "moon" },
  1: { labelZh: "大部晴朗", labelEn: "Mainly Clear", scene: "clear", dayIcon: "sun", nightIcon: "moon" },
  2: { labelZh: "局部多云", labelEn: "Partly Cloudy", scene: "partly-cloudy", dayIcon: "partly-cloudy-day", nightIcon: "partly-cloudy-night" },
  3: { labelZh: "阴天", labelEn: "Overcast", scene: "cloudy", dayIcon: "cloudy", nightIcon: "cloudy" },
  45: { labelZh: "有雾", labelEn: "Fog", scene: "fog", dayIcon: "fog", nightIcon: "fog" },
  48: { labelZh: "冻雾", labelEn: "Depositing Rime Fog", scene: "fog", dayIcon: "fog", nightIcon: "fog" },
  51: { labelZh: "毛毛雨", labelEn: "Light Drizzle", scene: "rain", dayIcon: "drizzle", nightIcon: "drizzle" },
  53: { labelZh: "中度毛毛雨", labelEn: "Moderate Drizzle", scene: "rain", dayIcon: "drizzle", nightIcon: "drizzle" },
  55: { labelZh: "浓毛毛雨", labelEn: "Dense Drizzle", scene: "rain", dayIcon: "drizzle", nightIcon: "drizzle" },
  56: { labelZh: "轻度冻毛毛雨", labelEn: "Light Freezing Drizzle", scene: "rain", dayIcon: "sleet", nightIcon: "sleet" },
  57: { labelZh: "浓冻毛毛雨", labelEn: "Dense Freezing Drizzle", scene: "rain", dayIcon: "sleet", nightIcon: "sleet" },
  61: { labelZh: "小雨", labelEn: "Slight Rain", scene: "rain", dayIcon: "rain", nightIcon: "rain" },
  63: { labelZh: "中雨", labelEn: "Moderate Rain", scene: "rain", dayIcon: "rain", nightIcon: "rain" },
  65: { labelZh: "大雨", labelEn: "Heavy Rain", scene: "rain", dayIcon: "heavy-rain", nightIcon: "heavy-rain" },
  66: { labelZh: "轻度冻雨", labelEn: "Light Freezing Rain", scene: "rain", dayIcon: "sleet", nightIcon: "sleet" },
  67: { labelZh: "强冻雨", labelEn: "Heavy Freezing Rain", scene: "rain", dayIcon: "sleet", nightIcon: "sleet" },
  71: { labelZh: "小雪", labelEn: "Slight Snow", scene: "snow", dayIcon: "snow", nightIcon: "snow" },
  73: { labelZh: "中雪", labelEn: "Moderate Snow", scene: "snow", dayIcon: "snow", nightIcon: "snow" },
  75: { labelZh: "大雪", labelEn: "Heavy Snow", scene: "snow", dayIcon: "snow", nightIcon: "snow" },
  77: { labelZh: "雪粒", labelEn: "Snow Grains", scene: "snow", dayIcon: "snow", nightIcon: "snow" },
  80: { labelZh: "小阵雨", labelEn: "Slight Rain Showers", scene: "rain", dayIcon: "rain", nightIcon: "rain" },
  81: { labelZh: "中阵雨", labelEn: "Moderate Rain Showers", scene: "rain", dayIcon: "rain", nightIcon: "rain" },
  82: { labelZh: "大阵雨", labelEn: "Violent Rain Showers", scene: "rain", dayIcon: "heavy-rain", nightIcon: "heavy-rain" },
  85: { labelZh: "小阵雪", labelEn: "Slight Snow Showers", scene: "snow", dayIcon: "snow", nightIcon: "snow" },
  86: { labelZh: "大阵雪", labelEn: "Heavy Snow Showers", scene: "snow", dayIcon: "snow", nightIcon: "snow" },
  95: { labelZh: "雷阵雨", labelEn: "Thunderstorm", scene: "thunderstorm", dayIcon: "thunderstorm", nightIcon: "thunderstorm" },
  96: { labelZh: "雷暴伴小冰雹", labelEn: "Thunderstorm with Slight Hail", scene: "thunderstorm", dayIcon: "thunderstorm", nightIcon: "thunderstorm" },
  99: { labelZh: "强雷暴伴冰雹", labelEn: "Thunderstorm with Heavy Hail", scene: "thunderstorm", dayIcon: "thunderstorm", nightIcon: "thunderstorm" },
};

export function getWmoInfo(code: number | null | undefined, isDay = true): WmoInfo {
  const safeCode = typeof code === "number" && Number.isFinite(code) ? Math.round(code) : 0;
  const entry = WMO_TABLE[safeCode];
  if (entry) {
    return {
      code: safeCode,
      labelZh: entry.labelZh,
      labelEn: entry.labelEn,
      scene: entry.scene,
      iconKey: isDay ? entry.dayIcon : entry.nightIcon,
    };
  }
  return {
    code: safeCode,
    labelZh: "多云",
    labelEn: "Cloudy",
    scene: "partly-cloudy",
    iconKey: isDay ? "partly-cloudy-day" : "partly-cloudy-night",
  };
}

export function getWeatherGradient(scene: WeatherScene, isDay: boolean): string {
  if (!isDay) {
    switch (scene) {
      case "clear":
        return "linear-gradient(160deg, #09142b 0%, #14274e 52%, #1d3557 100%)";
      case "partly-cloudy":
        return "linear-gradient(160deg, #101c36 0%, #1f3256 54%, #2a3f66 100%)";
      case "cloudy":
        return "linear-gradient(160deg, #1a2232 0%, #2a3447 55%, #374151 100%)";
      case "fog":
        return "linear-gradient(160deg, #1e293b 0%, #334155 55%, #475569 100%)";
      case "rain":
        return "linear-gradient(160deg, #0f172a 0%, #1e293b 50%, #273b56 100%)";
      case "snow":
        return "linear-gradient(160deg, #17253d 0%, #2b3f5e 52%, #475d7c 100%)";
      case "thunderstorm":
        return "linear-gradient(160deg, #0a0f1f 0%, #1e1b3a 52%, #2e294e 100%)";
    }
  }
  switch (scene) {
    case "clear":
      return "linear-gradient(160deg, #1558b0 0%, #287be0 48%, #4da3f5 100%)";
    case "partly-cloudy":
      return "linear-gradient(160deg, #1f4f8e 0%, #3872b0 52%, #5c91c4 100%)";
    case "cloudy":
      return "linear-gradient(160deg, #33455e 0%, #4b5d75 52%, #64748b 100%)";
    case "fog":
      return "linear-gradient(160deg, #475569 0%, #64748b 52%, #7f8ea3 100%)";
    case "rain":
      return "linear-gradient(160deg, #1e3148 0%, #2d445f 52%, #3f5873 100%)";
    case "snow":
      return "linear-gradient(160deg, #325072 0%, #4d6f94 52%, #7694b5 100%)";
    case "thunderstorm":
      return "linear-gradient(160deg, #182038 0%, #2a2f52 52%, #3d3e66 100%)";
  }
}
