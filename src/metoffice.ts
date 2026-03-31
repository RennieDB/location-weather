import type { IconToken } from "./contract";

/** Convert degrees (0-360) into a 16-point compass direction (N, NNE, NE, ...). */
export function degreesToCompass(deg: number | null | undefined): string {
  if (deg == null || !Number.isFinite(deg)) return "";
  const directions = [
    "N",
    "NNE",
    "NE",
    "ENE",
    "E",
    "ESE",
    "SE",
    "SSE",
    "S",
    "SSW",
    "SW",
    "WSW",
    "W",
    "WNW",
    "NW",
    "NNW"
  ];
  const normalized = ((deg % 360) + 360) % 360;
  const idx = Math.round(normalized / 22.5) % 16;
  return directions[idx];
}

// Met Office significant weather codes (Site Specific)
// 0..30 per provided list. Code 4 is 'Not used'.
const SIGNIFICANT_WEATHER_CODE_TO_ICON: Record<number, IconToken> = {
  0: "clear-night",
  1: "sunny-day",
  2: "partly-cloudy-night",
  3: "partly-cloudy-day",
  4: "unknown",
  5: "mist",
  6: "fog",
  7: "cloudy",
  8: "overcast",
  9: "light-rain-shower-night",
  10: "light-rain-shower-day",
  11: "drizzle",
  12: "light-rain",
  13: "heavy-rain-shower-night",
  14: "heavy-rain-shower-day",
  15: "heavy-rain",
  16: "sleet-shower-night",
  17: "sleet-shower-day",
  18: "sleet",
  19: "hail-shower-night",
  20: "hail-shower-day",
  21: "hail",
  22: "light-snow-shower-night",
  23: "light-snow-shower-day",
  24: "light-snow",
  25: "heavy-snow-shower-night",
  26: "heavy-snow-shower-day",
  27: "heavy-snow",
  28: "thunder-shower-night",
  29: "thunder-shower-day",
  30: "thunder"
};

const SIGNIFICANT_WEATHER_CODE_TO_SUMMARY: Record<number, string> = {
  0: "Clear",  //Night
  1: "Sunny",  // Day
  2: "Partly cloudy",  //Night
  3: "Partly cloudy",  // Day
  4: "Not used",
  5: "Mist",
  6: "Fog",
  7: "Cloudy",
  8: "Overcast",
  9: "Light rain shower",  //Night
  10: "Light rain shower",  //Day
  11: "Drizzle",
  12: "Light rain",
  13: "Heavy rain shower",  //Night
  14: "Heavy rain shower",  //Day
  15: "Heavy rain",
  16: "Sleet shower",  //Night
  17: "Sleet shower",  //Day
  18: "Sleet",
  19: "Hail shower",  //Night
  20: "Hail shower",  //Day
  21: "Hail",
  22: "Light snow shower",  //Night
  23: "Light snow shower",  //Day
  24: "Light snow",
  25: "Heavy snow shower",  //Night
  26: "Heavy snow shower",  //Day
  27: "Heavy snow",
  28: "Thunder shower",  //Night
  29: "Thunder shower",  //Day
  30: "Thunder"
};

export function metOfficeWeatherCodeToSummary(code: number | string | null | undefined): string {
  const n = typeof code === "string" ? Number.parseInt(code, 10) : code ?? NaN;
  if (!Number.isFinite(n)) return "Not available";
  return SIGNIFICANT_WEATHER_CODE_TO_SUMMARY[n] ?? "Not available";
}

export function mapMetOfficeWeatherCodeToIcon(code: number | string | null | undefined): IconToken {
  const n = typeof code === "string" ? Number.parseInt(code, 10) : code ?? NaN;
  if (!Number.isFinite(n)) return "unknown";
  return SIGNIFICANT_WEATHER_CODE_TO_ICON[n] ?? "unknown";
}

export interface MetOfficeClientOptions {
  baseUrl: string;
  apiKey: string;
  timeoutMs: number;
}

export async function metOfficeGetJson(
  path: string,
  opts: MetOfficeClientOptions,
  requestId: string
): Promise<unknown> {
  const url = new URL(path, opts.baseUrl);

  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), opts.timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      headers: {
        // Met Office DataHub uses 'apikey' header.
        apikey: opts.apiKey,
        accept: "application/json"
      }
    });

    if (!res.ok) {
      // Don't leak provider internals.
      throw new Error(`UPSTREAM_HTTP_${res.status}_${requestId}`);
    }

    return await res.json();
  } finally {
    clearTimeout(t);
  }
}
