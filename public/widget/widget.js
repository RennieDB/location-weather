function $(id) {
  return document.getElementById(id);
}

function iconUrl(token) {
  // You will populate this folder with Weather Icons SVGs renamed to match tokens.
  return `/icons/app/${encodeURIComponent(token)}.svg`;
}

function fmtDate(isoDate) {
  // isoDate is YYYY-MM-DD
  try {
    const [y, m, d] = isoDate.split("-").map(Number);
    // Use local time at midday to avoid shifting to previous day in some timezones.
    const dt = new Date(y, m - 1, d, 12, 0, 0);
    return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "2-digit", month: "short" }).format(dt);
  } catch {
    return isoDate;
  }
}

function fmtTime(isoWithOffset) {
  try {
    const dt = new Date(isoWithOffset);
    return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(dt);
  } catch {
    return isoWithOffset;
  }
}

function round0(n) {
  const x = typeof n === "number" ? n : Number(n);
  return Number.isFinite(x) ? Math.round(x) : null;
}

function round1(n) {
  const x = typeof n === "number" ? n : Number(n);
  return Number.isFinite(x) ? Math.round(x * 10) / 10 : null;
}

function fmtDir(dir) {
  return dir == null || dir === "" ? "–" : String(dir);
}

function fmt(n, suffix = "") {
  return n == null ? "–" : `${n}${suffix}`;
}

async function load() {
  const params = new URLSearchParams(location.search);

  // ── Theme via query params ──────────────────────────────────────────────────
  // CSS custom properties on an <iframe> element do NOT cross the iframe
  // boundary, so colours must be passed as URL query parameters instead.
  //
  // ?theme=light|dark   — applies built-in colour defaults for that scheme and
  //                       sets data-theme on <html> to drive icon inversion.
  //                       Individual colour params (below) override the defaults.
  //
  // ?bg=    ?panel=    ?text=    ?muted=    ?border=
  //         — concrete CSS colour values (hex, rgb/rgba, named).
  //           May be used with or without ?theme.
  //           Without ?theme the prefers-color-scheme media query handles auto
  //           icon inversion; with ?theme it is always explicit.
  //
  // Built-in palette defaults (same values as widget.css :root / dark media query)
  const LIGHT_DEFAULTS = {
    "--lw-bg":     "#f6f8ff",
    "--lw-panel":  "rgba(255,255,255,0.92)",
    "--lw-text":   "#0b1020",
    "--lw-muted":  "rgba(11,16,32,0.70)",
    "--lw-border": "rgba(11,16,32,0.12)",
  };
  const DARK_DEFAULTS = {
    "--lw-bg":     "#0b1020",
    "--lw-panel":  "rgba(255,255,255,0.06)",
    "--lw-text":   "#eef2ff",
    "--lw-muted":  "rgba(238,242,255,0.70)",
    "--lw-border": "rgba(238,242,255,0.12)",
  };

  const theme = (params.get("theme") || "").toLowerCase();
  const root = document.documentElement;

  if (theme === "dark" || theme === "light") {
    // Apply the built-in palette first so individual params can override selectively
    const defaults = theme === "dark" ? DARK_DEFAULTS : LIGHT_DEFAULTS;
    for (const [cssVar, val] of Object.entries(defaults)) {
      root.style.setProperty(cssVar, val);
    }
    // Mark the theme explicitly so CSS can drive icon inversion without relying
    // on prefers-color-scheme (which reflects OS preference, not the param).
    root.dataset.theme = theme;
  }
  // No ?theme → leave :root CSS defaults + prefers-color-scheme media query in charge.

  // Individual colour overrides (applied after theme defaults so they win)
  const colourParams = {
    bg:     "--lw-bg",
    panel:  "--lw-panel",
    text:   "--lw-text",
    muted:  "--lw-muted",
    border: "--lw-border",
  };
  for (const [param, cssVar] of Object.entries(colourParams)) {
    const val = params.get(param);
    if (val) {
      root.style.setProperty(cssVar, val);
    }
  }
  // ───────────────────────────────────────────────────────────────────────────

  const lat = params.get("lat");
  const lon = params.get("lon");
  const daysRaw = Number(params.get("days") || "3");
  // Keep in sync with the worker: clamp to 1..7, and treat 0 as "1 day".
  const daysNum = Number.isFinite(daysRaw) ? Math.trunc(daysRaw) : 3;
  const daysClamped = Math.min(7, Math.max(1, daysNum <= 0 ? 1 : daysNum));
  const days = String(daysClamped);
  const tz = params.get("tz") || "Europe/London";
  const locationName = params.get("location") || "";

  // Hourly visibility: default to shown.
  const showHourlyParam = (params.get("hourly") || "show").toLowerCase();
  const showHourly = !(showHourlyParam === "0" || showHourlyParam === "false" || showHourlyParam === "hide");
  const hourlyDetails = document.getElementById("hourlyDetails");
  if (hourlyDetails) {
    hourlyDetails.hidden = !showHourly;
  }

  const title = $("locationTitle");
  const subtitle = $("locationSubtitle");

  if (locationName) title.textContent = locationName;

  const apiParams = new URLSearchParams({ lat, lon, days, tz });
  if (locationName) apiParams.set("location", locationName);

  // Optional cache-bust: forward cb to the API to avoid stale cached /forecast responses.
  const cb = params.get("cb");
  if (cb) apiParams.set("cb", cb);

  const res = await fetch(`/forecast?${apiParams.toString()}`);
  const data = await res.json();

  if (!res.ok) {
    const err = $("error");
    err.hidden = false;
    err.textContent = data?.error?.message || "Error";
    return;
  }

  const providerName = data.location?.providerName;
  subtitle.textContent = providerName ? `(${providerName})` : "";

  const updatedEl = $("updatedAt");
  updatedEl.innerHTML = `
    <div>Updated ${new Date(data.generatedAt).toLocaleString("en-GB")}</div>
    <a class="attribution" href="https://datahub.metoffice.gov.uk/" target="_blank" rel="noopener noreferrer">Powered by Met Office data</a>
  `;

/* From Here */
  // NOW: show current hour (at/after now) + next 24 hours (ROW-MAJOR GRID)
  const hourlyAll = Array.isArray(data.forecast.hourly) ? data.forecast.hourly : [];
  const nowLimit = 25;

  const nowMs = Date.now();
  // Round down to the start of the current hour to avoid flicker at HH:xx.
  const nowHourMs = nowMs - (nowMs % (60 * 60 * 1000));

  const firstIdx = hourlyAll.findIndex((h) => {
    const t = Date.parse(h?.time);
    return Number.isFinite(t) && t >= nowHourMs;
  });
  const startIdx = firstIdx >= 0 ? firstIdx : 0;

  const nowHours = hourlyAll.slice(startIdx, Math.min(startIdx + nowLimit, hourlyAll.length));

  // expose count to CSS
  $("now").style.setProperty("--now-hours", String(nowHours.length));

  // Row 1: Hour headers
  const hourHeadCells = nowHours
    .map(
      (h) => `
    <div class="nhead nheadHour cellTop" role="columnheader">
      <div class="nTime">${fmtTime(h.time)}</div>
    </div>
  `
    )
    .join("");

  // Row 2: Summary
  const nowSummaryCells = nowHours
    .map(
      (h) => `
    <div class="ncell ncellSummary" role="cell">
      <div class="nSummary">
        <img class="nIcon" src="${iconUrl(h.icon)}" alt="${h.summary ?? "–"}" title="${h.summary ?? ""}" />
        <div class="nSummaryText">${h.summary ?? "–"}</div>
      </div>
    </div>
  `
    )
    .join("");

  // Row 3: Temp
  const nowTempCells = nowHours
    .map((h) => {
      const t = round0(h.temperature);
      const f = round0(h.feelsLike);
      return `
      <div class="ncell" role="cell">
        <div class="nValue">${fmt(t, "°C")} (${fmt(f, "°C")})</div>
      </div>
    `;
    })
    .join("");

  // Row 4: Wind
  const nowWindCells = nowHours
    .map((h) => {
      const ws = round0(h.wind?.speed*2.237);
      const wg = round0(h.wind?.gust*2.237);
      const dir = fmtDir(h.wind?.direction);
      return `
      <div class="ncell" role="cell">
        <div class="nValue">${fmt(ws)} (${fmt(wg)}) ${dir}</div>
      </div>
    `;
    })
    .join("");

  // Row 5: Precip
  const nowPrecipCells = nowHours
    .map((h) => {
      const p = round0(h.precipitation?.probability);
      const rateOrAmount = h.precipitation?.rateMmPerHour ?? h.precipitation?.amountMm;
      const pr = round1(rateOrAmount);
      return `
      <div class="ncell cellBottom" role="cell">
        <div class="nValue">${fmt(p, "%")} (${fmt(pr)})</div>
      </div>
    `;
    })
    .join("");

  $("now").innerHTML = `
  <div class="nowGrid" role="table" aria-label="Now and next hours">

    <!-- Row 1: headers -->
    <div class="nhead cellTop" role="rowheader">
      <span class="nlegendTitle">Now</span>
    </div>
    ${hourHeadCells}

    <!-- Row 2: Summary -->
    <div class="nrowLabel nrowLabelSummary" role="rowheader">
      <div class="nSummary nSummaryLegend">
        <img class="nIcon" src="${iconUrl("unknown")}" alt="" aria-hidden="true" />
        <div class="nSummaryText">Summary</div>
      </div>
    </div>
    ${nowSummaryCells}

    <!-- Row 3: Temp -->
    <div class="nrowLabel" role="rowheader">Temp (Feels)</div>
    ${nowTempCells}

    <!-- Row 4: Wind -->
    <div class="nrowLabel" role="rowheader">Wind (Gusts) mph</div>
    ${nowWindCells}

    <!-- Row 5: Precip -->
    <div class="nrowLabel cellBottom" role="rowheader">Precip (rate mm/hr)</div>
    ${nowPrecipCells}

  </div>
`;
/* To Here */

  // DAILY (shared grid rows so row heights stay aligned)
  const daily = data.forecast.daily || [];
  const dailyCols = daily.length;

  $("daily").style.setProperty("--days", String(dailyCols));

  const dayHeadCells = daily.map((d) => `
  <div class="dhead dheadDay cellTop" role="columnheader">
    <div class="dheadTop">
      <strong class="dDay">${fmtDate(d.date)}</strong>
    </div>
  </div>
`).join("");

  const summaryCells = daily.map((d) => `
  <div class="dcell dcellSummary" role="cell">
    <div class="dSummary dSummaryStack">
      <img class="dIcon" src="${iconUrl(d.icons.day)}" alt="${d.summary}" title="${d.summary}" />
      <div class="dSummaryText">${d.summary ?? "–"}</div>
    </div>
  </div>
`).join("");

  const tempCells = daily.map((d) => {
    const feelsLikeMax =
      d.temperature?.feelsLikeMax ??
      d.temperature?.feelsLike ??
      d.temperature?.apparentMax ??
      d.dayMaxFeelsLikeTemp;

    const tMax = round0(d.temperature?.max);
    const tFeel = round0(feelsLikeMax);

    return `
    <div class="dcell" role="cell">
      <div class="dValue">${tMax ?? "–"}°C (${tFeel ?? "–"}°C)</div>
    </div>
  `;
  }).join("");

  const windCells = daily.map((d) => {
    const gust = d.wind?.gust ?? d.wind?.gustSpeed ?? d.midday10MWindGust;
    const wSpd = round0((d.wind?.speed)*2.237);
    const wGst = round0(gust*2.237);
    const dir = d.wind?.direction ?? "–";

    return `
    <div class="dcell" role="cell">
      <div class="dValue">${wSpd ?? "–"} (${wGst ?? "–"}) ${dir}</div>
    </div>
  `;
  }).join("");

  const precipCells = daily.map((d) => {
    const dayPrecipRaw = d.precipitation?.day;
    const nightPrecipRaw = d.precipitation?.night;
    const dayPrecip = dayPrecipRaw == null ? null : Number(dayPrecipRaw);
    const nightPrecip = nightPrecipRaw == null ? null : Number(nightPrecipRaw);

    return `
    <div class="dcell" role="cell">
      <div class="dValue">${dayPrecip ?? "–"}% / ${nightPrecip ?? "–"}%</div>
    </div>
  `;
  }).join("");

  const nightCells = daily.map((d) => `
  <div class="dcell cellBottom" role="cell">
    <div class="dNight">${d.nightSummary ?? "–"}</div>
  </div>
`).join("");

  // Build row-major grid: (legend cell + N day cells) per row
  $("daily").innerHTML = `
  <div class="dailyGrid" role="table" aria-label="Daily forecast">

    <!-- Row 1: headers -->
    <div class="dhead cellTop" role="rowheader">
      <span class="dlegendTitle">Daily</span>
    </div>
    ${dayHeadCells}

    <!-- Row 2: Summary -->
    <div class="drowLabel drowLabelSummary" role="rowheader">
      <div class="dSummary dSummaryStack dSummaryLegend">
        <img class="dIcon" src="${iconUrl("unknown")}" alt="" aria-hidden="true" />
        <div class="dSummaryText">Summary</div>
      </div>
    </div>
    ${summaryCells}

    <!-- Row 3: Temp -->
    <div class="drowLabel" role="rowheader">Temp °C (Feels)</div>
    ${tempCells}

    <!-- Row 4: Wind -->
    <div class="drowLabel" role="rowheader">Wind (Gusts) (mph)</div>
    ${windCells}

    <!-- Row 5: Precip -->
    <div class="drowLabel" role="rowheader">Precip % Day / Night</div>
    ${precipCells}

    <!-- Row 6: Night -->
    <div class="drowLabel cellBottom" role="rowheader">Night</div>
    ${nightCells}

  </div>
`;

  // HOURLY TABLE
  const hourlyAll2 = Array.isArray(data.forecast.hourly) ? data.forecast.hourly : [];

  // Start hourly after the last hour displayed in the Now strip.
  const lastNowTime = nowHours.length ? nowHours[nowHours.length - 1]?.time : null;
  const lastNowMs = lastNowTime ? Date.parse(lastNowTime) : NaN;
  const hourlyStartIdx = Number.isFinite(lastNowMs)
    ? hourlyAll2.findIndex((h) => Number.isFinite(Date.parse(h?.time)) && Date.parse(h.time) > lastNowMs)
    : 0;

  const startIdx2 = hourlyStartIdx >= 0 ? hourlyStartIdx : 0;
  const hourly = hourlyAll2.slice(startIdx2, Math.min(startIdx2 + 24, hourlyAll2.length));

  // Update Hourly heading to show the displayed period.
  const hourlySummary = document.querySelector("#hourlyDetails > summary");
  if (hourlySummary) {
    const startLabel = hourly.length ? fmtTime(hourly[0].time) : "–";
    const endLabel = hourly.length ? fmtTime(hourly[hourly.length - 1].time) : "–";
    hourlySummary.textContent = `Hourly Forecast ${startLabel}–${endLabel}`;
  }

  $("hourly").innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Time</th>
          <th>Icon</th>
          <th>Summary</th>
          <th>Temp</th>
          <th>Feels</th>
          <th>Wind (Gusts) mph</th>
          <th>Precip (rate mm/hr)</th>
        </tr>
      </thead>
      <tbody>
        ${hourly
          .map((h) => {
            const t = round0(h.temperature);
            const f = round0(h.feelsLike);
            const ws = round0(h.wind?.speed*2.237);
            const wg = round0(h.wind?.gust*2.237);
            const p = round0(h.precipitation?.probability);

            // Back/forward compat: accept either the new rate field or older amount field.
            const rateOrAmount = h.precipitation?.rateMmPerHour ?? h.precipitation?.amountMm;
            const rate1dp = round1(rateOrAmount);

            const fmt = (n, suffix = "") => (n == null ? "–" : `${n}${suffix}`);

            return `
          <tr>
            <td>${fmtTime(h.time)}</td>
            <td><img class="icon" src="${iconUrl(h.icon)}" alt="${h.summary}" title="${h.summary}" /></td>
            <td>${h.summary}</td>
            <td>${fmt(t, "°C")}</td>
            <td>${fmt(f, "°C")}</td>
            <td>${fmt(ws)} (${fmt(wg)}) ${h.wind.direction}</td>
            <td>${fmt(p, "%")} (${fmt(rate1dp)})</td>
          </tr>
        `;
          })
          .join("")}
      </tbody>
    </table>
  `;
}

load().catch((e) => {
  const err = document.getElementById("error");
  err.hidden = false;
  err.textContent = e instanceof Error ? e.message : String(e);
});
