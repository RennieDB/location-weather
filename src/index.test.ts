import { describe, expect, it, beforeEach, afterEach } from "vitest";
import worker from "./index";
import { fixtures } from "./test-fixtures";
import { ICON_TOKENS } from "./contract";
import { mapMetOfficeWeatherCodeToIcon } from "./metoffice";
import fs from "fs";
import path from "path";

describe("worker", () => {
  it("returns 200 on /", async () => {
    const res = await worker.fetch(new Request("http://localhost/"), {} as any, {} as any);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("location-weather");
  });

  it("returns INVALID_REQUEST for missing lat/lon", async () => {
    const res = await worker.fetch(new Request("http://localhost/forecast"), { FORECAST_CACHE: fakeKv(), METOFFICE_API_KEY: "x" } as any, {} as any);
    expect(res.status).toBe(400);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=1800");

    const bodyUnknown = await res.json();
    const body = bodyUnknown as {
      error: { code: string; message: string; requestId: string };
    };

    expect(body.error.code).toBe("INVALID_REQUEST");
    expect(typeof body.error.requestId).toBe("string");
    expect(body.error.message).toBeTruthy();
  });
});

describe("/forecast mapping regression", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    // Mock upstream fetch based on path.
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? new URL(input) : input instanceof URL ? input : new URL((input as Request).url);

      if (url.pathname.endsWith("/sitespecific/v0/point/hourly")) {
        return new Response(JSON.stringify(fixtures.hourly), {
          status: 200,
          headers: { "content-type": "application/json" }
        });
      }

      if (url.pathname.endsWith("/sitespecific/v0/point/daily")) {
        return new Response(JSON.stringify(fixtures.daily), {
          status: 200,
          headers: { "content-type": "application/json" }
        });
      }

      return new Response("not found", { status: 404 });
    }) as any;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("maps hourly + daily samples into the widget contract", async () => {
    const env = {
      FORECAST_CACHE: fakeKv(),
      METOFFICE_API_KEY: "test-key",
      METOFFICE_BASE_URL: "https://data.hub.api.metoffice.gov.uk"
    } as any;

    const res = await worker.fetch(
      new Request("http://localhost/forecast?lat=52.939394&lon=-1.135708&days=3&tz=Europe/London"),
      env,
      {} as any
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=1800");

    const body = (await res.json()) as any;

    // Provider metadata
    expect(body.provider.name).toBe("Met Office");
    expect(body.provider.modelRunDate).toMatch(/Z$/);

    // Daily mapping
    expect(Array.isArray(body.forecast.daily)).toBe(true);
    expect(body.forecast.daily.length).toBeGreaterThan(0);
    const d0 = body.forecast.daily[0];
    expect(d0).toHaveProperty("date");
    expect(d0).toHaveProperty("summary");
    expect(d0).toHaveProperty("nightSummary");
    expect(typeof d0.summary).toBe("string");
    expect(typeof d0.nightSummary).toBe("string");
    expect(d0).toHaveProperty("icons.day");
    expect(d0).toHaveProperty("icons.night");
    expect(d0).toHaveProperty("temperature.max");
    expect(d0).toHaveProperty("temperature.min");
    expect(d0).toHaveProperty("uvIndex");

    // Hourly mapping
    expect(Array.isArray(body.forecast.hourly)).toBe(true);
    expect(body.forecast.hourly.length).toBeGreaterThan(0);
    const h0 = body.forecast.hourly[0];
    expect(h0.time).toMatch(/[+-]\d\d:\d\d$/); // offset format
    expect(h0).toHaveProperty("summary");
    expect(typeof h0.summary).toBe("string");
    expect(h0).toHaveProperty("icon");
    expect(typeof h0.temperature).toBe("number");
    expect(typeof h0.feelsLike).toBe("number");
    expect(typeof h0.wind.speed).toBe("number");
    expect(typeof h0.wind.direction).toBe("string");
    expect(typeof h0.precipitation.probability).toBe("number");

    // Known field mapping from fixture: first hourly record has windDirectionFrom10m=243 => WSW
    expect(h0.wind.direction).toBe("WSW");
  });

  it("caches forecast by lat/lon/days and serves cached on subsequent request", async () => {
    const kv = fakeKv();
    const env = {
      FORECAST_CACHE: kv,
      METOFFICE_API_KEY: "test-key",
      METOFFICE_BASE_URL: "https://data.hub.api.metoffice.gov.uk"
    } as any;

    const req = new Request("http://localhost/forecast?lat=52.939394&lon=-1.135708&days=3");

    const res1 = await worker.fetch(req, env, { waitUntil: (p: Promise<any>) => p } as any);
    expect(res1.status).toBe(200);

    // Make upstream unavailable; cache should serve.
    globalThis.fetch = (async () => new Response("upstream down", { status: 503 })) as any;

    const res2 = await worker.fetch(req, env, {} as any);
    expect(res2.status).toBe(200);
    expect(res2.headers.get("Cache-Control")).toBe("public, max-age=1800");
  });
});

describe("/forecast error + timezone regression", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("returns UPSTREAM_UNAVAILABLE when upstream fails and there is no cached data", async () => {
    globalThis.fetch = (async () => new Response("upstream down", { status: 503 })) as any;

    const env = {
      FORECAST_CACHE: fakeKv(),
      METOFFICE_API_KEY: "test-key",
      METOFFICE_BASE_URL: "https://data.hub.api.metoffice.gov.uk"
    } as any;

    const res = await worker.fetch(
      new Request("http://localhost/forecast?lat=52.939394&lon=-1.135708&days=3"),
      env,
      {} as any
    );

    expect(res.status).toBe(503);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=1800");

    const body = (await res.json()) as any;
    expect(body.error.code).toBe("UPSTREAM_UNAVAILABLE");
    expect(body.error.message).toBe("Weather data is temporarily unavailable");
    expect(typeof body.error.requestId).toBe("string");
  });

  it("formats Europe/London times with correct DST offset", async () => {
    // Two sample instants: winter (UTC) and summer (BST)
    const winter = "2026-01-15T12:00Z";
    const summer = "2026-06-15T12:00Z";

    const hourly = structuredClone(fixtures.hourly) as any;
    const daily = structuredClone(fixtures.daily) as any;
    hourly.features[0].properties.timeSeries = [
      { time: winter, screenTemperature: 1, feelsLikeTemperature: 1, windSpeed10m: 1, windDirectionFrom10m: 0, probOfPrecipitation: 0, significantWeatherCode: 0 },
      { time: summer, screenTemperature: 1, feelsLikeTemperature: 1, windSpeed10m: 1, windDirectionFrom10m: 0, probOfPrecipitation: 0, significantWeatherCode: 0 }
    ];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? new URL(input) : input instanceof URL ? input : new URL((input as Request).url);
      if (url.pathname.endsWith("/sitespecific/v0/point/hourly")) return new Response(JSON.stringify(hourly), { status: 200 });
      if (url.pathname.endsWith("/sitespecific/v0/point/daily")) return new Response(JSON.stringify(daily), { status: 200 });
      return new Response("nope", { status: 404 });
    }) as any;

    const env = {
      FORECAST_CACHE: fakeKv(),
      METOFFICE_API_KEY: "test-key",
      METOFFICE_BASE_URL: "https://data.hub.api.metoffice.gov.uk"
    } as any;

    const res = await worker.fetch(
      new Request("http://localhost/forecast?lat=52.939394&lon=-1.135708&days=1&tz=Europe/London"),
      env,
      {} as any
    );

    const body = (await res.json()) as any;
    const times = body.forecast.hourly.map((h: any) => h.time);

    expect(times[0]).toMatch(/\+00:00$/);
    expect(times[1]).toMatch(/\+01:00$/);
  });
});

describe("location param", () => {
  it("uses the provided location parameter as location.name", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? new URL(input) : input instanceof URL ? input : new URL((input as Request).url);
      if (url.pathname.endsWith("/sitespecific/v0/point/hourly")) return new Response(JSON.stringify(fixtures.hourly), { status: 200 });
      if (url.pathname.endsWith("/sitespecific/v0/point/daily")) return new Response(JSON.stringify(fixtures.daily), { status: 200 });
      return new Response("no", { status: 404 });
    }) as any;

    const env = {
      FORECAST_CACHE: fakeKv(),
      METOFFICE_API_KEY: "test-key",
      METOFFICE_BASE_URL: "https://data.hub.api.metoffice.gov.uk"
    } as any;

    const res = await worker.fetch(
      new Request(
        "http://localhost/forecast?location=Union%20Rowing%20Club,%20Nottingham&lat=52.939394&lon=-1.135708&days=1&tz=Europe/London"
      ),
      env,
      {} as any
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.location.name).toBe("Union Rowing Club, Nottingham");

    globalThis.fetch = originalFetch;
  });
});

describe("significantWeatherCode mapping", () => {
  it("maps codes 0..30 to allowed semantic tokens", () => {
    for (let code = 0; code <= 30; code++) {
      const icon = mapMetOfficeWeatherCodeToIcon(code);
      expect(ICON_TOKENS.includes(icon)).toBe(true);
    }
  });
});

describe("icon assets", () => {
  it("has an SVG file for every ICON_TOKENS entry", () => {
    const publicIconsDir = path.resolve(process.cwd(), "public", "icons", "app");
    expect(fs.existsSync(publicIconsDir)).toBe(true);

    const missing: string[] = [];
    for (const token of ICON_TOKENS) {
      const p = path.join(publicIconsDir, `${token}.svg`);
      if (!fs.existsSync(p)) missing.push(token);
    }

    expect(missing).toEqual([]);
  });
});

function fakeKv() {
  const map = new Map<string, string>();
  return {
    get: async (key: string) => map.get(key) ?? null,
    put: async (key: string, value: string) => {
      map.set(key, value);
    }
  } as unknown as KVNamespace;
}
