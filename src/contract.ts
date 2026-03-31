export const ICON_TOKENS = [
  // Met Office significant weather (0..30) semantic tokens
  "clear-night",
  "sunny-day",
  "partly-cloudy-night",
  "partly-cloudy-day",
  "mist",
  "fog",
  "cloudy",
  "overcast",
  "light-rain-shower-night",
  "light-rain-shower-day",
  "drizzle",
  "light-rain",
  "heavy-rain-shower-night",
  "heavy-rain-shower-day",
  "heavy-rain",
  "sleet-shower-night",
  "sleet-shower-day",
  "sleet",
  "hail-shower-night",
  "hail-shower-day",
  "hail",
  "light-snow-shower-night",
  "light-snow-shower-day",
  "light-snow",
  "heavy-snow-shower-night",
  "heavy-snow-shower-day",
  "heavy-snow",
  "thunder-shower-night",
  "thunder-shower-day",
  "thunder",

  // Fallback
  "unknown"
] as const;

export type IconToken = (typeof ICON_TOKENS)[number];

export type ErrorCode =
  | "INVALID_REQUEST"
  | "UPSTREAM_UNAVAILABLE"
  | "NO_DATA"
  | "INTERNAL_ERROR";

export interface ErrorResponse {
  error: {
    code: ErrorCode;
    message: string;
    requestId: string;
  };
}

export interface ForecastResponse {
  location: {
    /** Primary display name (e.g. provided by the widget/client). */
    name: string;
    /** Optional provider/location name if available from Met Office DataHub. */
    providerName?: string;
    lat: number;
    lon: number;
  };
  provider: { name: "Met Office"; product: string; modelRunDate: string };
  generatedAt: string;
  timezone: string;
  forecast: {
    daily: DailyForecast[]; 
    hourly: HourlyForecast[];
  };
  meta: {
    units: "metric";
    licence: "Met Office Open Data";
  };
}

export interface DailyForecast {
  date: string; // YYYY-MM-DD
  /** Daytime condition summary derived from day significant weather code. */
  summary: string;
  /** Night-time condition summary derived from night significant weather code. */
  nightSummary: string;
  icons: { day: IconToken; night: IconToken };
  temperature: { max: number; min: number; feelsLikeMax?: number };
  wind: { speed: number; direction: string; gust?: number };
  precipitation: { probability: number; day?: number; night?: number };
  uvIndex: number;
}

export interface HourlyForecast {
  time: string; // ISO-8601 with offset
  /** Condition summary derived from significant weather code. */
  summary: string;
  icon: IconToken;
  temperature: number;
  feelsLike: number;
  wind: { speed: number; gust?: number; direction: string };
  precipitation: { probability: number; rateMmPerHour?: number };
}
