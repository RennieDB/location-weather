# location-weather (Cloudflare Worker)

## Endpoint

- `GET /forecast?lat=...&lon=...&days=1..5&tz=Europe/London`
- `days` default: `4`
- `tz` default: `Europe/London`

Responses include `Cache-Control: public, max-age=3600`.

## Widget (embeddable iframe)

The widget is served from `/widget/`.

### Theme / color inheritance

The widget supports host-driven theming via CSS variables. The embedding page can set these variables on the `<iframe>` element (inline `style=` or via a CSS rule), and the widget will pick them up:

- `--lw-bg`
- `--lw-panel`
- `--lw-text`
- `--lw-muted`
- `--lw-border`

Example (dark host):

```html
<iframe
  src="https://<your-domain>/widget/?lat=...&lon=..."
  style="
    --lw-bg:#0b1020;
    --lw-panel:rgba(255,255,255,.06);
    --lw-text:#eef2ff;
    --lw-muted:rgba(238,242,255,.7);
    --lw-border:rgba(238,242,255,.12);
  "
></iframe>
```

If the host does not provide overrides, the widget defaults to a light theme for icon contrast and will automatically switch to a dark theme when the user has `prefers-color-scheme: dark`.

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
