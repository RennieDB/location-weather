import type { ErrorCode, ErrorResponse, ForecastResponse } from "./contract";
import { cacheGet, cacheKey, cachePut } from "./cache";
import {
  degreesToCompass,
  mapMetOfficeWeatherCodeToIcon,
  metOfficeGetJson,
  metOfficeWeatherCodeToSummary
} from "./metoffice";
import { Temporal } from "@js-temporal/polyfill";

export interface Env {
  FORECAST_CACHE: KVNamespace;
  METOFFICE_API_KEY: string;
  METOFFICE_BASE_URL?: string;
}

function json(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...(init?.headers ?? {})
    }
  });
}

function requestIdFrom(req: Request): string {
  // Prefer platform header if present; otherwise a short random id.
  const h = req.headers.get("cf-ray") ?? "";
  if (h) return h.split("-")[0];
  return crypto.getRandomValues(new Uint32Array(1))[0].toString(16);
}

function errorResponse(code: ErrorCode, requestId: string): Response {
  const messageByCode: Record<ErrorCode, string> = {
    INVALID_REQUEST: "Invalid request",
    UPSTREAM_UNAVAILABLE: "Weather data is temporarily unavailable",
    NO_DATA: "No forecast available",
    INTERNAL_ERROR: "Unexpected error"
  };

  const body: ErrorResponse = {
    error: {
      code,
      message: messageByCode[code],
      requestId
    }
  };

  const status = code === "INVALID_REQUEST" ? 400 : code === "NO_DATA" ? 404 : 503;
  return json(body, { status });
}

function parseNumber(q: string | null): number | null {
  if (q == null) return null;
  const n = Number(q);
  return Number.isFinite(n) ? n : null;
}

function clampDays(n: number | null): number {
  if (n == null) return 3;
  if (!Number.isFinite(n)) return 3;
  const i = Math.trunc(n);
  if (i < 1) return 1;
  if (i > 7) return 7;
  return i;
}

function tzOrDefault(tz: string | null): string {
  return tz && tz.trim() ? tz : "Europe/London";
}

function locationNameOrDefault(name: string | null): string {
  const n = name?.trim();
  return n ? n : "";
}

function extractProviderLocationName(upstream: unknown): string | undefined {
  // DataHub site-specific samples don't include a human readable name,
  // but keep this extractor in case it appears in other products.
  const u = upstream as any;
  return (
    u?.features?.[0]?.properties?.locationName ||
    u?.features?.[0]?.properties?.name ||
    u?.features?.[0]?.name ||
    undefined
  );
}

function withCacheHeaders(res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set("Cache-Control", "public, max-age=1800");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

type DataHubHourlyFeatureCollection = {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    geometry?: { type: "Point"; coordinates?: [number, number, number?] };
    properties?: {
      modelRunDate?: string;
      timeSeries?: Array<{
        time: string;
        screenTemperature?: number;
        feelsLikeTemperature?: number;
        windSpeed10m?: number;
        windGustSpeed10m?: number;
        windDirectionFrom10m?: number;
        probOfPrecipitation?: number;
        precipitationRate?: number;
        totalPrecipAmount?: number;
        significantWeatherCode?: number;
        uvIndex?: number;
        maxScreenAirTemp?: number;
        minScreenAirTemp?: number;
      }>;
    };
  }>;
};

type DataHubDailyFeatureCollection = {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    properties?: {
      modelRunDate?: string;
      timeSeries?: Array<{
        time: string;
        daySignificantWeatherCode?: number;
        nightSignificantWeatherCode?: number;
        dayMaxScreenTemperature?: number;
        nightMinScreenTemperature?: number;
        dayMaxFeelsLikeTemp?: number;
        midday10MWindSpeed?: number;
        midday10MWindDirection?: number;
        midday10MWindGust?: number;
        dayProbabilityOfPrecipitation?: number;
        nightProbabilityOfPrecipitation?: number;
        maxUvIndex?: number;
      }>;
    };
  }>;
};

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function toIsoWithOffsetFromZ(isoZ: string, timezone: string): string {
  // Input from DataHub samples: e.g. 2026-03-23T16:00Z (UTC)
  // Output required by contract: ISO-8601 with offset, preferably localized for Europe/London.

  // If already has an explicit offset, keep it.
  if (/[+-]\d\d:\d\d$/.test(isoZ)) return isoZ;

  // Convert trailing Z -> local offset when tz is Europe/London (UK DST).
  if (isoZ.endsWith("Z") && timezone === "Europe/London") {
    const instant = Temporal.Instant.from(isoZ);
    const zdt = instant.toZonedDateTimeISO("Europe/London");
    // Ensure seconds are present and offset is explicit.
    // Temporal prints with seconds by default when needed; force seconds for stable format.
    const date = zdt.toPlainDate().toString();
    const time = zdt.toPlainTime().toString({ smallestUnit: "minute" }) + ":00";
    const offset = zdt.offset; // e.g. +00:00 or +01:00
    return `${date}T${time}${offset}`;
  }

  // Fallback: treat Z as +00:00
  if (isoZ.endsWith("Z")) return isoZ.replace(/Z$/, "+00:00");

  return isoZ;
}

function ymdFromIso(iso: string): string {
  return iso.slice(0, 10);
}

function todayYmdInTimezone(timezone: string): string {
  if (timezone === "Europe/London") {
    return Temporal.Now.zonedDateTimeISO("Europe/London").toPlainDate().toString();
  }
  // Fallback: UTC "today"; contract only guarantees Europe/London correctness.
  return new Date().toISOString().slice(0, 10);
}

// pickSummaryFromIcon is no longer used; summaries now come directly from significant weather codes.

function isFiniteNumber(x: unknown): x is number {
  return typeof x === "number" && Number.isFinite(x);
}

async function buildForecastFromUpstream(
  lat: number,
  lon: number,
  days: number,
  timezone: string,
  env: Env,
  requestId: string,
  primaryLocationName: string
): Promise<ForecastResponse> {
  if (!env.METOFFICE_API_KEY) {
    throw new Error(`MISSING_API_KEY_${requestId}`);
  }

  const baseUrl = env.METOFFICE_BASE_URL || "https://data.hub.api.metoffice.gov.uk";

  // Use hourly endpoint for HourlyForecast objects.
  const hourlyPath = `/sitespecific/v0/point/hourly?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lon)}`;
  const hourlyUnknown = await metOfficeGetJson(
    hourlyPath,
    { baseUrl, apiKey: env.METOFFICE_API_KEY, timeoutMs: 8000 },
    requestId
  );

  const hourlyUpstream = hourlyUnknown as DataHubHourlyFeatureCollection;
  const hourlyFeature = hourlyUpstream?.features?.[0];
  const hourlyProps = hourlyFeature?.properties;
  const hourlySeries = hourlyProps?.timeSeries ?? [];

  // Use daily endpoint for DailyForecast objects.
  const dailyPath = `/sitespecific/v0/point/daily?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lon)}`;
  const dailyUnknown = await metOfficeGetJson(
    dailyPath,
    { baseUrl, apiKey: env.METOFFICE_API_KEY, timeoutMs: 8000 },
    requestId
  );

  const dailyUpstream = dailyUnknown as DataHubDailyFeatureCollection;
  const dailyFeature = dailyUpstream?.features?.[0];
  const dailyProps = dailyFeature?.properties;
  const dailySeries = dailyProps?.timeSeries ?? [];

  const modelRunDate = hourlyProps?.modelRunDate || dailyProps?.modelRunDate;
  if (!modelRunDate) {
    throw new Error(`NO_DATA_${requestId}`);
  }

  const providerName = extractProviderLocationName(dailyUnknown) ?? extractProviderLocationName(hourlyUnknown);

  const hourly = hourlySeries
    .filter((p) => typeof p.time === "string")
    .slice(0, days * 24)
    .map((p) => {
      const icon = mapMetOfficeWeatherCodeToIcon(p.significantWeatherCode ?? null);
      const summary = metOfficeWeatherCodeToSummary(p.significantWeatherCode ?? null);

      const gust = isFiniteNumber(p.windGustSpeed10m) ? round1(p.windGustSpeed10m) : undefined;
      const rateMmPerHour = isFiniteNumber(p.precipitationRate) ? round1(p.precipitationRate) : undefined;

      return {
        time: toIsoWithOffsetFromZ(p.time, timezone),
        summary,
        icon,
        temperature: round1(isFiniteNumber(p.screenTemperature) ? p.screenTemperature : NaN),
        feelsLike: round1(isFiniteNumber(p.feelsLikeTemperature) ? p.feelsLikeTemperature : NaN),
        wind: {
          speed: round1(isFiniteNumber(p.windSpeed10m) ? p.windSpeed10m : NaN),
          ...(gust == null ? {} : { gust }),
          direction: degreesToCompass(p.windDirectionFrom10m ?? null)
        },
        precipitation: {
          probability: Math.round(isFiniteNumber(p.probOfPrecipitation) ? p.probOfPrecipitation : 0),
          ...(rateMmPerHour == null ? {} : { rateMmPerHour })
        }
      };
    })
    .filter((h) => Number.isFinite(h.temperature) && Number.isFinite(h.feelsLike));

  const daily = dailySeries
    .filter((d) => typeof d.time === "string")
    // DataHub daily series can include "yesterday" or earlier depending on model run/time boundary.
    // Filter to "today onward" in the requested timezone so the first card is always today.
    .filter((d) => ymdFromIso(d.time) >= todayYmdInTimezone(timezone))
    .slice(0, days)
    .map((d) => {
      // If day code is missing, fall back to night code (and vice versa) so we don't emit "Not available".
      const dayCode = d.daySignificantWeatherCode ?? d.nightSignificantWeatherCode ?? null;
      const nightCode = d.nightSignificantWeatherCode ?? d.daySignificantWeatherCode ?? null;

      const dayIcon = mapMetOfficeWeatherCodeToIcon(dayCode);
      const nightIcon = mapMetOfficeWeatherCodeToIcon(nightCode);

      const daySummary = metOfficeWeatherCodeToSummary(dayCode);
      const nightSummary = metOfficeWeatherCodeToSummary(nightCode);

      const dayPrecip = Math.round(
        isFiniteNumber(d.dayProbabilityOfPrecipitation) ? d.dayProbabilityOfPrecipitation : 0
      );
      const nightPrecip = Math.round(
        isFiniteNumber(d.nightProbabilityOfPrecipitation) ? d.nightProbabilityOfPrecipitation : 0
      );

      const precip = Math.max(dayPrecip, nightPrecip);

      return {
        date: ymdFromIso(d.time),
        summary: daySummary,
        nightSummary,
        icons: { day: dayIcon, night: nightIcon },
        temperature: {
          max: round1(isFiniteNumber(d.dayMaxScreenTemperature) ? d.dayMaxScreenTemperature : NaN),
          min: round1(isFiniteNumber(d.nightMinScreenTemperature) ? d.nightMinScreenTemperature : NaN),
          feelsLikeMax: round1(isFiniteNumber(d.dayMaxFeelsLikeTemp) ? d.dayMaxFeelsLikeTemp : NaN)
        },
        wind: {
          speed: round1(isFiniteNumber(d.midday10MWindSpeed) ? d.midday10MWindSpeed : NaN),
          gust: round1(isFiniteNumber(d.midday10MWindGust) ? d.midday10MWindGust : NaN),
          direction: degreesToCompass(d.midday10MWindDirection ?? null)
        },
        precipitation: { probability: precip, day: dayPrecip, night: nightPrecip },
        uvIndex: Math.round(isFiniteNumber(d.maxUvIndex) ? d.maxUvIndex : 0)
      };
    })
    .filter((d) => Number.isFinite(d.temperature.max) && Number.isFinite(d.temperature.min));

  if (hourly.length === 0 || daily.length === 0) {
    throw new Error(`NO_DATA_${requestId}`);
  }

  const nowIso = new Date().toISOString();
  return {
    location: {
      name: primaryLocationName,
      providerName,
      lat,
      lon
    },
    provider: {
      name: "Met Office",
      product: "Site Specific",
      modelRunDate
    },
    generatedAt: nowIso,
    timezone,
    forecast: { daily, hourly },
    meta: {
      units: "metric",
      licence: "Met Office Open Data"
    }
  };
}

async function serveStatic(pathname: string): Promise<Response | null> {
  // In Wrangler dev and in production with assets enabled, the runtime will serve /public automatically.
  // This handler is a fallback for environments where assets aren't wired.
  const assetUrl = new URL(pathname, "http://local-assets");
  const assets = (globalThis as any).ASSETS;
  if (assets && typeof assets.fetch === "function") {
    return assets.fetch(assetUrl);
  }
  return null;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const requestId = requestIdFrom(request);

    try {
      const url = new URL(request.url);

      // Widget iframe entrypoint
      if (url.pathname === "/widget" || url.pathname === "/widget/") {
        const r = await serveStatic("/widget/index.html");
        if (r) return r;
        return new Response("Widget assets not configured", { status: 500 });
      }

      // Widget static assets
      if (url.pathname.startsWith("/widget/") || url.pathname.startsWith("/icons/")) {
        const r = await serveStatic(url.pathname);
        if (r) return r;
        return new Response("Not Found", { status: 404 });
      }

      if (url.pathname === "/") {
        return new Response("location-weather worker is running", {
          headers: { "content-type": "text/plain; charset=utf-8" }
        });
      }

      if (url.pathname !== "/forecast" || request.method !== "GET") {
        return new Response("Not Found", { status: 404 });
      }

      const lat = parseNumber(url.searchParams.get("lat"));
      const lon = parseNumber(url.searchParams.get("lon"));
      const days = clampDays(parseNumber(url.searchParams.get("days")));
      const timezone = tzOrDefault(url.searchParams.get("tz"));
      const primaryLocationName = locationNameOrDefault(url.searchParams.get("location"));
      const cb = url.searchParams.get("cb");
      const bypassCache = cb != null && cb.trim() !== "";

      if (lat == null || lon == null || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        return withCacheHeaders(errorResponse("INVALID_REQUEST", requestId));
      }

      const key = cacheKey(lat, lon, days, timezone, primaryLocationName);

      // Serve cached if present (unless bypassing cache)
      if (!bypassCache) {
        const cached = await cacheGet(env.FORECAST_CACHE, key);
        if (cached) {
          return withCacheHeaders(json(cached, { status: 200 }));
        }
      }

      try {
        const built = await buildForecastFromUpstream(lat, lon, days, timezone, env, requestId, primaryLocationName);
        // Always update the normal cache key, even when bypassing cache reads.
        ctx.waitUntil(cachePut(env.FORECAST_CACHE, key, built));

        // For cb requests, avoid browser/proxy caching; this doesn't affect KV storage above.
        if (bypassCache) {
          return json(built, {
            status: 200,
            headers: { "Cache-Control": "no-store" }
          });
        }

        return withCacheHeaders(json(built, { status: 200 }));
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);

        // If upstream is unavailable, serve stale if we have it (contract rule).
        const stale = await cacheGet(env.FORECAST_CACHE, key);
        if (stale) {
          return withCacheHeaders(json(stale, { status: 200 }));
        }

        if (msg.includes("NO_DATA_")) {
          return withCacheHeaders(errorResponse("NO_DATA", requestId));
        }

        if (msg.includes("UPSTREAM_HTTP_") || msg.includes("AbortError")) {
          return withCacheHeaders(errorResponse("UPSTREAM_UNAVAILABLE", requestId));
        }

        return withCacheHeaders(errorResponse("INTERNAL_ERROR", requestId));
      }
    } catch {
      return withCacheHeaders(errorResponse("INTERNAL_ERROR", requestId));
    }
  }
};
