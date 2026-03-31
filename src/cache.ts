import type { ForecastResponse } from "./contract";

export interface CacheEntry {
  value: ForecastResponse;
  cachedAt: string; // ISO
}

export function cacheKey(
  lat: number,
  lon: number,
  days: number,
  timezone?: string,
  locationName?: string
): string {
  const tz = (timezone ?? "").trim() || "Europe/London";
  const loc = (locationName ?? "").trim();
  // Keep the key stable and reasonably short; location is for display only but affects response.
  return `forecast:${lat.toFixed(4)}:${lon.toFixed(4)}:${days}:tz=${encodeURIComponent(tz)}:loc=${encodeURIComponent(loc)}`;
}

export async function cacheGet(kv: KVNamespace, key: string): Promise<ForecastResponse | null> {
  const raw = await kv.get(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as CacheEntry;
    return parsed?.value ?? null;
  } catch {
    return null;
  }
}

export async function cachePut(kv: KVNamespace, key: string, value: ForecastResponse): Promise<void> {
  const entry: CacheEntry = { value, cachedAt: new Date().toISOString() };
  // 30 minutes
  await kv.put(key, JSON.stringify(entry), { expirationTtl: 1800 });
}
