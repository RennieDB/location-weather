# location-weather (Cloudflare Worker)

## Endpoint

- `GET /forecast?lat=...&lon=...&days=1..5&tz=Europe/London`
- `days` default: `4`
- `tz` default: `Europe/London`

Responses include `Cache-Control: public, max-age=3600`.

## Widget (embeddable iframe)

The widget is served from `/widget/`.

### Theme / color inheritance

The widget supports host-driven theming via **URL query parameters** on the `src`. Pass resolved CSS colour values (hex, `rgb()`, `rgba()`, or named colours) for any of the following parameters:

| Parameter | Controls | CSS variable applied |
|-----------|----------|----------------------|
| `bg`      | Page / widget background | `--lw-bg` |
| `panel`   | Card / panel background  | `--lw-panel` |
| `text`    | Primary text colour      | `--lw-text` |
| `muted`   | Secondary / muted text   | `--lw-muted` |
| `border`  | Border / divider colour  | `--lw-border` |

> **Note:** CSS custom properties set on an `<iframe>` element do **not** cross the iframe boundary — they cannot be read inside the iframe's own document. Always pass colours as query parameters instead.

Values that contain `#` or special characters must be URL-encoded (`#` → `%23`, `,` → `%2C`).

Example (light host):

```html
<iframe
  src="https://<your-domain>/widget/?lat=...&lon=...&bg=%23f5f7fa&panel=rgba(0%2C0%2C0%2C.05)&text=%231a2a4a&muted=rgba(26%2C42%2C74%2C.6)&border=rgba(26%2C42%2C74%2C.15)"
  width="100%" style="border:none; display:block; height:900px;" loading="lazy"
></iframe>
```

Example (dark host):

```html
<iframe
  src="https://<your-domain>/widget/?lat=...&lon=...&bg=%230b1020&panel=rgba(255%2C255%2C255%2C.06)&text=%23eef2ff&muted=rgba(238%2C242%2C255%2C.7)&border=rgba(238%2C242%2C255%2C.12)"
  width="100%" style="border:none; display:block; height:900px;" loading="lazy"
></iframe>
```

If no theme params are provided, the widget defaults to a **light** theme and will automatically switch to a **dark** theme when the user has `prefers-color-scheme: dark`.

## Setup

```powershell
npm install
```

Generate Cloudflare-recommended runtime/env typings:

```powershell
npm run types
```

This creates/updates `worker-configuration.d.ts`.

## KV cache setup (required)

This Worker caches forecast responses for up to 1 hour in KV (`FORECAST_CACHE`).

If you haven’t created the KV namespaces yet:

```powershell
npx wrangler kv namespace create FORECAST_CACHE
npx wrangler kv namespace create FORECAST_CACHE --preview
```

Then ensure `wrangler.toml` contains the `id` and `preview_id` values output by Wrangler.

## Configure Met Office DataHub API key

### Local dev

Create `.dev.vars`:

```text
METOFFICE_API_KEY=your_key_here
```

### Production

Store as a Workers secret:

```powershell
npx wrangler secret put METOFFICE_API_KEY
```

## Local development (Wrangler)

```powershell
npm run dev
# runs: npx wrangler dev
```

## Test

```powershell
npm test
```

## Deploy

```powershell
npm run deploy
# runs: npx wrangler deploy
```

## Notes

- Upstream: Met Office DataHub Site Specific (`/sitespecific/v0/point/hourly` and `/sitespecific/v0/point/daily`).
- Caching: responses may be cached for up to 1 hour; stale may be served if upstream is unavailable.
- Timezone/DST: when `tz=Europe/London`, hourly timestamps are formatted with the correct UK offset (`+00:00` or `+01:00`) using Temporal.
