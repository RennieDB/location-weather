# location-weather (Cloudflare Worker)

## Endpoint

- `GET /forecast?lat=...&lon=...&days=1..5&tz=Europe/London`
- `days` default: `4`
- `tz` default: `Europe/London`

Responses include `Cache-Control: public, max-age=3600`.

## Widget (embeddable iframe)

The widget is served from `/widget/`.

### Theme / color inheritance

The widget is themed via **URL query parameters** on the `src`.

> **Note:** CSS custom properties set on an `<iframe>` element do **not** cross the iframe boundary. Always pass colours as query parameters.

#### `?theme=light|dark` — quick preset

Applies a complete built-in colour palette and controls icon inversion. Individual colour params (below) can override specific values on top.

| Value | Effect |
|-------|--------|
| `light` | Light background, dark text, black icons |
| `dark` | Dark background, light text, white (inverted) icons |
| *(omitted)* | Widget defaults to light; auto-switches to dark if user's OS is set to dark (`prefers-color-scheme`) |

#### Individual colour overrides

Values must be concrete CSS colour values (hex, `rgb()`, `rgba()`, named). Values containing `#` or `,` must be URL-encoded (`#` → `%23`, `,` → `%2C`).

| Parameter | Controls |
|-----------|----------|
| `bg`      | Page / widget background |
| `panel`   | Card / panel background  |
| `text`    | Primary text colour      |
| `muted`   | Secondary / muted text   |
| `border`  | Border / divider colour  |

#### Examples

Simplest — just use a preset (icons will be correct automatically):

```html
<!-- Light -->
<iframe src="https://<your-domain>/widget/?lat=...&lon=...&theme=light" ...></iframe>

<!-- Dark -->
<iframe src="https://<your-domain>/widget/?lat=...&lon=...&theme=dark" ...></iframe>
```

Custom colours matching a light host page:

```html
<iframe
  src="https://<your-domain>/widget/?lat=...&lon=...&theme=light&bg=%23ffffff&panel=rgba(0%2C0%2C0%2C.05)&text=%231a2a4a&muted=rgba(26%2C42%2C74%2C.6)&border=rgba(26%2C42%2C74%2C.15)"
  width="100%" style="border:none; display:block; height:900px;" loading="lazy"
></iframe>
```

Custom colours matching a dark host page:

```html
<iframe
  src="https://<your-domain>/widget/?lat=...&lon=...&theme=dark&bg=%230b1020&panel=rgba(255%2C255%2C255%2C.06)&text=%23eef2ff&muted=rgba(238%2C242%2C255%2C.7)&border=rgba(238%2C242%2C255%2C.12)"
  width="100%" style="border:none; display:block; height:900px;" loading="lazy"
></iframe>
```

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
