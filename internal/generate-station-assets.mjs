import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { importDist } from "./lib/import-dist.mjs";
import { escapeXml } from "./lib/xml.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const core = await importDist(root, "station");
const { EXHIBIT_THRESHOLDS, LAUNCH_RIDGE_META, mulberry32, smooth } = await importDist(
  root,
  "station/fixtures",
);
const words = core.defaultStrings;

const stylesCss = await readFile(join(root, "station/styles.css"), "utf8");

function splitTopLevel(value) {
  const parts = [];
  let depth = 0;
  let piece = "";
  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(piece.trim());
      piece = "";
    } else {
      piece += char;
    }
  }
  parts.push(piece.trim());
  return parts;
}

function resolveLightDark(value, arm) {
  let resolved = value;
  for (;;) {
    const start = resolved.indexOf("light-dark(");
    if (start === -1) return resolved;
    let depth = 0;
    let end = start + "light-dark".length;
    for (; end < resolved.length; end += 1) {
      if (resolved[end] === "(") depth += 1;
      if (resolved[end] === ")") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    const inner = resolved.slice(start + "light-dark(".length, end);
    const [light, dark] = splitTopLevel(inner);
    resolved = resolved.slice(0, start) + (arm === "dark" ? dark : light) + resolved.slice(end + 1);
  }
}

/* Every declaration in styles.css's token block, one arm of each
   light-dark() resolved: [{ name: "--meteo-…", value }]. */
function parseTokenBlock(arm) {
  const marker = ":where(.meteo-root) {";
  const start = stylesCss.indexOf(marker);
  if (start === -1) throw new Error(`styles.css: token block not found: ${marker}`);
  const block = stylesCss.slice(start, stylesCss.indexOf("\n}", start));
  const tokens = [];
  for (const match of block.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)) {
    tokens.push({
      name: match[1],
      value: resolveLightDark(match[2].replace(/\s+/g, " ").trim(), arm),
    });
  }
  return tokens;
}

function tokenMap(arm) {
  return new Map(parseTokenBlock(arm).map(({ name, value }) => [name, value]));
}

function resolveCssVars(value, tokens) {
  let resolved = value;
  for (;;) {
    const start = resolved.indexOf("var(");
    if (start === -1) return resolved;
    let depth = 0;
    let end = start + "var".length;
    for (; end < resolved.length; end += 1) {
      if (resolved[end] === "(") depth += 1;
      if (resolved[end] === ")") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    const inner = resolved.slice(start + "var(".length, end);
    const [name, fallback = ""] = splitTopLevel(inner);
    const replacement = tokens.get(name) ?? fallback;
    resolved = resolved.slice(0, start) + replacement + resolved.slice(end + 1);
  }
}

function collectClasses(markup) {
  const classes = new Set();
  for (const match of markup.matchAll(/\bclass="([^"]+)"/g)) {
    for (const name of match[1].split(/\s+/)) {
      if (name) classes.add(name);
    }
  }
  return classes;
}

function parseStylesheetRules(css) {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const layerMatch = /@layer\s+meteo\s*\{([\s\S]*)\}\s*$/.exec(stripped);
  const body = layerMatch ? layerMatch[1] : stripped;
  const rules = [];
  let cursor = 0;
  while (cursor < body.length) {
    const open = body.indexOf("{", cursor);
    if (open === -1) break;
    const selectorText = body.slice(cursor, open).trim();
    let depth = 1;
    let close = open + 1;
    while (close < body.length && depth > 0) {
      if (body[close] === "{") depth += 1;
      else if (body[close] === "}") depth -= 1;
      close += 1;
    }
    const block = body.slice(open + 1, close - 1).trim();
    cursor = close;
    if (
      !selectorText ||
      selectorText.startsWith("@") ||
      selectorText.includes(":where(.meteo-root")
    ) {
      continue;
    }
    rules.push({
      selectors: splitTopLevel(selectorText).map((s) => s.replace(/\s+/g, " ").trim()),
      declarations: block.replace(/\s+/g, " ").trim(),
    });
  }
  return rules;
}

const SHEET_RULES = parseStylesheetRules(stylesCss);

function selectorUsesClasses(selector, usedClasses) {
  const withoutWhere = selector.replace(/:where\(([^)]+)\)/g, "$1");
  if (withoutWhere.includes(":")) return false;
  if (selector.includes(":where(")) {
    const referenced = [...selector.matchAll(/\.(meteo-[a-z0-9-]+)/g)].map((m) => m[1]);
    return referenced.some((name) => usedClasses.has(name));
  }
  const referenced = [...selector.matchAll(/\.(meteo-[a-z0-9-]+)/g)].map((m) => m[1]);
  return referenced.length > 0 && referenced.every((name) => usedClasses.has(name));
}

function compiledStationRules(arm, usedClasses) {
  const tokens = tokenMap(arm);
  const lines = [];
  for (const rule of SHEET_RULES) {
    const kept = rule.selectors.filter((selector) => selectorUsesClasses(selector, usedClasses));
    if (kept.length === 0) continue;
    const resolved = resolveCssVars(rule.declarations, tokens).replace(/;\s*$/, "");
    lines.push(`${kept.join(",")}{${resolved}}`);
  }
  return lines.join("\n");
}

function heroChromeStyles(arm) {
  const tokens = tokenMap(arm);
  const get = (name) => tokens.get(`--meteo-${name}`);
  return [
    `text{font-family:${get("font")};font-size:10.5px;fill:${get("muted")}}`,
    `.hw-card{fill:${get("surface")};stroke:${get("border")};stroke-width:1}`,
    `.hw-raised{fill:${get("surface-raised")}}`,
    `.hw-border{stroke:${get("border")};stroke-width:1}`,
    `.hw-name{font-size:20px;font-weight:700;fill:${get("ink")};letter-spacing:-0.2px}`,
    `.hw-meta{font-size:12px;fill:${get("muted")}}`,
    `.hw-micro{font-size:10px;font-weight:600;letter-spacing:0.08em;fill:${get("muted")}}`,
    `.hw-big{font-size:22px;font-weight:700;fill:${get("ink")}}`,
    `.hw-strong{font-size:14px;font-weight:650;fill:${get("ink")}}`,
    `.hw-dim{font-size:13px;fill:${get("muted")}}`,
    `.hw-accent-strong{font-size:12px;font-weight:700;fill:${get("accent")}}`,
    `.hw-pill{fill:${get("freshness-live")};fill-opacity:0.13}`,
    `.hw-pill-dot{fill:${get("freshness-live")}}`,
    `.hw-pill-text{font-size:12px;font-weight:600;fill:${get("freshness-live")}}`,
    `.hw-vane-accent{fill:none;stroke:${get("accent")};stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}`,
  ].join("\n");
}

function styleBlock(arm, body) {
  const usedClasses = collectClasses(body);
  return `<style>\n${heroChromeStyles(arm)}\n${compiledStationRules(arm, usedClasses)}\n</style>`;
}

const NOW_MS = Date.parse("2025-06-21T20:00:00Z");
const TZ_OFFSET_MS = -7 * 3_600_000;
const PERIOD_MINUTES = 5;

const iso = (ms) => new Date(ms).toISOString();
const mps = (kmh) => Math.round((kmh / 3.6) * 100) / 100;
const shownKmh = (valueMps) => Math.round(core.convertSpeed(valueMps, "kmh"));
const fmtTime = (ms) => {
  const local = new Date(ms + TZ_OFFSET_MS);
  return `${String(local.getUTCHours()).padStart(2, "0")}:${String(local.getUTCMinutes()).padStart(2, "0")}`;
};
const round1 = (value) => Math.round(value * 10) / 10;

function buildHistory() {
  const rand = mulberry32(0x57a71c);
  const points = [];
  for (let index = 0; index <= 72; index += 1) {
    const t = index / 72;
    const build = smooth((t - 0.15) / 0.7);
    const gustiness = 1 + 4 * build;
    const average = Math.max(0.2, 1.2 + 17.6 * build + (rand() - 0.5) * (1 + 3 * build));
    const gust = average + gustiness * (0.9 + 0.7 * rand()) + 1;
    const lull = Math.max(0, average - gustiness * (0.7 + 0.5 * rand()) - 0.5);
    const bearing = 110 + 205 * smooth((t - 0.08) / 0.8) + (rand() - 0.5) * 24;
    points.push({
      observedAt: iso(NOW_MS - (72 - index) * PERIOD_MINUTES * 60_000),
      windAvgMps: mps(average),
      windGustMps: mps(gust),
      windLullMps: mps(lull),
      windDirectionDeg: core.isCalm(mps(average)) ? null : round1(core.normalizeDegrees(bearing)),
      temperatureC: null,
    });
  }
  return { periodMinutes: PERIOD_MINUTES, points };
}

const HISTORY = buildHistory();

const READING = {
  observedAt: iso(NOW_MS - 30_000),
  windAvgMps: mps(17.3),
  windDirectionDeg: 313,
  windGustMps: mps(24.1),
  windLullMps: mps(11.2),
  temperatureC: null,
  windChillC: null,
  conditions: null,
};

const STATION = {
  ...LAUNCH_RIDGE_META,
  /* Wind-only on purpose: the hero figure shows the dial-and-history face,
     so temperature stays off here even though the live exhibit reports it. */
  capabilities: { ...LAUNCH_RIDGE_META.capabilities, temperature: false },
  status: "ok",
  reading: READING,
  history: HISTORY,
};

core.stationSchema.parse(STATION);

const esc = escapeXml;
const n = (value) => String(Math.round(value * 10) / 10);
const text = (x, y, cls, content, anchor) =>
  `<text class="${cls}" x="${n(x)}" y="${n(y)}"${anchor ? ` text-anchor="${anchor}"` : ""}>${esc(content)}</text>`;

const svgDocument = (width, height, theme, label, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(label)}">${styleBlock(theme, body)}${body}</svg>`;

function cardChrome(width, height, headerBottom, radius = 14) {
  const inner = radius - 1;
  return (
    `<rect class="hw-card" x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="${radius}"/>` +
    `<path class="hw-raised" d="M1,${headerBottom} v-${headerBottom - 1 - inner} a${inner},${inner} 0 0 1 ${inner},-${inner} h${width - 2 - 2 * inner} a${inner},${inner} 0 0 1 ${inner},${inner} v${headerBottom - 1 - inner} z"/>` +
    `<line class="hw-border" x1="1" y1="${headerBottom}" x2="${width - 1}" y2="${headerBottom}"/>`
  );
}

function directionRow(cx, y, bearingDeg) {
  const compass = core.compassDirection(bearingDeg);
  return (
    text(cx - 23, y, "hw-dim", words.fromLabel, "end") +
    `<path class="hw-vane-accent" d="${core.vanePath(cx - 9, y - 5, bearingDeg, { reach: 6.5, spread: 3 })}"/>` +
    `<text x="${n(cx + 5)}" y="${n(y)}"><tspan class="hw-strong">${esc(compass)}</tspan><tspan class="hw-dim"> ${Math.round(bearingDeg)}°</tspan></text>`
  );
}

function flank(cx, cy, label, valueKmh) {
  return (
    text(cx, cy, "hw-micro", label.toUpperCase(), "middle") +
    text(cx, cy + 26, "hw-big", Math.round(valueKmh), "middle")
  );
}

function renderDialSvg(x, y) {
  return core.renderSceneToSvgString(
    core.dialScene({
      bezelId: "hero-bezel",
      calmWord: false,
      size: core.DIAL_SIZE,
      station: STATION,
      thresholds: EXHIBIT_THRESHOLDS,
      unit: "kmh",
      words,
    }),
    { attrs: { x, y } },
  );
}

function renderChartSvg(x, y, width) {
  const scene = core.windChartScene({
    compareOffsetDays: undefined,
    formatTime: (date) => fmtTime(date.getTime()),
    hatchId: "hero-hatch",
    history: HISTORY,
    plotHeight: core.chartFrame(width).plotBottom - core.chartFrame(width).plotTop,
    stationName: STATION.name,
    thresholds: EXHIBIT_THRESHOLDS,
    unit: "kmh",
    width,
    windowHours: undefined,
    words,
  });
  return core.renderSceneToSvgString(scene.draw([], {}), { attrs: { x, y } });
}

function heroSvg(theme) {
  const status = core.freshness({
    observedAt: READING.observedAt,
    servedAt: iso(NOW_MS),
    receivedAtMs: NOW_MS,
    nowMs: NOW_MS,
  });
  const startMs = Date.parse(HISTORY.points[0].observedAt);
  const body =
    `<g transform="translate(10,10)">` +
    cardChrome(880, 340, 56) +
    text(24, 30, "hw-name", STATION.name) +
    text(
      24,
      47,
      "hw-meta",
      `${STATION.sourceLabel} · ${words.elevation(STATION.elevationM)} · updated ${fmtTime(NOW_MS)}`,
    ) +
    `<rect class="hw-pill" x="790" y="15" width="66" height="26" rx="13"/>` +
    `<circle class="hw-pill-dot" cx="806" cy="28" r="4"/>` +
    text(818, 32, "hw-pill-text", words.freshness[status]) +
    `<line class="meteo-grid-line" x1="326" y1="82" x2="326" y2="322"/>` +
    flank(43, 174, words.lullLabel, shownKmh(READING.windLullMps)) +
    renderDialSvg(71, 102) +
    flank(259, 174, words.gustLabel, shownKmh(READING.windGustMps)) +
    directionRow(151, 294, READING.windDirectionDeg) +
    `<text x="386" y="104"><tspan class="hw-accent-strong">${fmtTime(startMs)} – ${fmtTime(NOW_MS)}</tspan><tspan class="hw-meta"> · lull–gust band · vanes point downwind</tspan></text>` +
    renderChartSvg(340, 116, 524) +
    `</g>`;
  return svgDocument(
    900,
    360,
    theme,
    `Live wind at ${STATION.name}: instrument dial and six-hour graded history`,
    body,
  );
}

function assertWellFormed(name, xml) {
  const stack = [];
  const scanner =
    /<!--[\s\S]*?-->|<(\/?)([A-Za-z_][A-Za-z0-9_.:-]*)((?:"[^"]*"|'[^']*'|[^<>"'])*?)(\/?)>|[<>]/g;
  let match;
  while ((match = scanner.exec(xml)) !== null) {
    if (match[0] === "<" || match[0] === ">") {
      throw new Error(`${name}: stray ${JSON.stringify(match[0])} at offset ${match.index}`);
    }
    if (match[0].startsWith("<!--")) continue;
    const [, closing, tag, , selfClosing] = match;
    if (closing) {
      const expected = stack.pop();
      if (expected !== tag) throw new Error(`${name}: </${tag}> closes <${expected}>`);
    } else if (!selfClosing) {
      stack.push(tag);
    }
  }
  if (stack.length > 0) throw new Error(`${name}: unclosed <${stack.join("<")}>`);
  const badEntity = /&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/.exec(xml);
  if (badEntity) throw new Error(`${name}: unescaped & at offset ${badEntity.index}`);
}

function assertSelfContained(name, svg) {
  if (/<foreignObject/i.test(svg)) throw new Error(`${name}: foreignObject`);
  if (/url\((?!#)/.test(svg)) throw new Error(`${name}: non-fragment url() reference`);
  if (/https?:\/\//.test(svg.replaceAll('xmlns="http://www.w3.org/2000/svg"', ""))) {
    throw new Error(`${name}: external http reference`);
  }
  if (/@import|<image|<script/i.test(svg)) throw new Error(`${name}: external content`);
  const bytes = Buffer.byteLength(svg);
  if (bytes > 200 * 1024) throw new Error(`${name}: ${bytes} bytes exceeds 200 KB`);
  assertWellFormed(name, svg);
  return bytes;
}

/* The token map draws every documented token from styles.css itself, both
   arms of each light-dark() declaration, so the theming page can show its
   palette without copying a value into prose. Fixed literal colors on
   purpose: the figure depicts station's own palette, which never follows
   the website theme. */
function tokenMapSvg() {
  const light = parseTokenBlock("light");
  const dark = new Map(parseTokenBlock("dark").map((token) => [token.name, token.value]));
  const isColor = (value) => /^#[0-9a-f]{3,8}$/i.test(value) || /^rgba?\(/.test(value);

  const groupOf = (name) => {
    if (name.startsWith("--meteo-band-")) return "Band ramp";
    if (name.startsWith("--meteo-freshness-")) return "Freshness states";
    if (name.startsWith("--meteo-wind-") || name === "--meteo-cursor") {
      return "Chart and wind encoding";
    }
    return "Chrome and identity";
  };
  const groupOrder = [
    "Chrome and identity",
    "Freshness states",
    "Chart and wind encoding",
    "Band ramp",
  ];

  const colorTokens = light.filter((token) => isColor(token.value));
  const otherTokens = light.filter((token) => !isColor(token.value));

  const width = 880;
  const nameX = 24;
  const panels = [
    { label: "light arm", x: 396, bg: "#ffffff", border: "#dbe2e9", ink: "#17232e" },
    { label: "dark arm", x: 636, bg: "#10161d", border: "#2b3844", ink: "#e7edf3" },
  ];
  const panelW = 220;
  const rowH = 24;
  const mono = 'font-family="ui-monospace, SFMono-Regular, Menlo, monospace"';
  const sans = 'font-family="ui-sans-serif, system-ui, sans-serif"';

  const rows = [];
  let y = 88;
  const groupSpans = [];
  for (const group of groupOrder) {
    const members = colorTokens.filter((token) => groupOf(token.name) === group);
    if (members.length === 0) continue;
    rows.push(
      `<text ${sans} font-size="11" font-weight="650" letter-spacing="0.08em" fill="#62717f" x="${nameX}" y="${y}">${esc(group.toUpperCase())}</text>`,
    );
    y += 14;
    const groupTop = y;
    for (const token of members) {
      const rowMid = y + rowH / 2;
      rows.push(
        `<text ${mono} font-size="12.5" fill="#17232e" x="${nameX}" y="${n(rowMid + 4)}">${esc(token.name)}</text>`,
      );
      for (const panel of panels) {
        const value = panel.label === "light arm" ? token.value : dark.get(token.name);
        rows.push(
          `<rect x="${panel.x + 14}" y="${n(rowMid - 8)}" width="16" height="16" rx="3" fill="${esc(value)}" stroke="${panel.border}"/>`,
          `<text ${mono} font-size="10.5" fill="${panel.ink}" x="${panel.x + 38}" y="${n(rowMid + 4)}">${esc(value)}</text>`,
        );
      }
      y += rowH;
    }
    groupSpans.push({ top: groupTop, bottom: y });
    y += 12;
  }

  const footerTop = y + 6;
  let fy = footerTop + 16;
  const footer = [
    `<text ${sans} font-size="11" font-weight="650" letter-spacing="0.08em" fill="#62717f" x="${nameX}" y="${fy}">NON-COLOUR TOKENS (LIGHT ARM WHERE TWO EXIST)</text>`,
  ];
  fy += 8;
  for (const token of otherTokens) {
    fy += 20;
    const shown = token.value.length > 76 ? `${token.value.slice(0, 73)}…` : token.value;
    footer.push(
      `<text ${mono} font-size="12" fill="#17232e" x="${nameX}" y="${fy}">${esc(token.name)}</text>`,
      `<text ${mono} font-size="10.5" fill="#62717f" x="248" y="${fy}">${esc(shown)}</text>`,
    );
  }
  const height = fy + 26;

  const panelRects = panels
    .map((panel) =>
      groupSpans
        .map(
          (span) =>
            `<rect x="${panel.x}" y="${n(span.top - 2)}" width="${panelW}" height="${n(span.bottom - span.top + 4)}" rx="6" fill="${panel.bg}" stroke="${panel.border}"/>`,
        )
        .join(""),
    )
    .join("");

  const header =
    `<text ${sans} font-size="19" font-weight="700" fill="#17232e" x="${nameX}" y="38">Station theme tokens</text>` +
    `<text ${sans} font-size="12.5" fill="#62717f" x="${nameX}" y="58">Each token is one light-dark() declaration in styles.css; both arms shown, resolved from the stylesheet.</text>` +
    panels
      .map(
        (panel) =>
          `<text ${mono} font-size="11.5" font-weight="650" fill="#62717f" x="${panel.x + 14}" y="80">${esc(panel.label)}</text>`,
      )
      .join("");

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${n(height)}" viewBox="0 0 ${width} ${n(height)}" role="img" aria-label="Every station theme token from styles.css with its light and dark values shown as labelled colour swatches, grouped into chrome, freshness states, chart and wind encoding, and the five-step band ramp; font, radius, and shadow listed as text.">` +
    `<rect width="${width}" height="${n(height)}" rx="14" fill="#f4f6f9"/>` +
    `<rect x="1" y="1" width="${width - 2}" height="${n(height - 2)}" rx="13" fill="none" stroke="#dbe2e9" stroke-width="2"/>` +
    header +
    panelRects +
    rows.join("") +
    footer.join("") +
    `</svg>`
  );
}

const ASSETS = {
  "hero-light.svg": heroSvg("light"),
  "hero-dark.svg": heroSvg("dark"),
  "token-map.svg": tokenMapSvg(),
};

const check = process.argv.includes("--check");

if (check) {
  const drift = [];
  for (const [name, svg] of Object.entries(ASSETS)) {
    assertSelfContained(name, `${svg}\n`);
    const committed = await readFile(join(root, "station", "docs", "figures", name), "utf8").catch(
      () => null,
    );
    if (committed === `${svg}\n`) {
      console.log(`ok    station/docs/figures/${name}`);
    } else {
      drift.push(`station/docs/figures/${name}`);
      console.log(`DRIFT station/docs/figures/${name}${committed === null ? " (missing)" : ""}`);
      if (committed !== null) {
        let at = 0;
        while (at < committed.length && committed[at] === svg[at]) at += 1;
        const window = (value) => JSON.stringify(value.slice(Math.max(0, at - 80), at + 120));
        console.log(`      first difference at offset ${at}`);
        console.log(`      committed   ${window(committed)}`);
        console.log(`      regenerated ${window(svg)}`);
      }
    }
  }
  if (drift.length > 0) {
    console.error(`\nStation assets drifted from the renderer: ${drift.join(", ")}`);
    console.error("Regenerate with: mise run station-assets");
    process.exit(1);
  }
} else {
  await mkdir(join(root, "station", "docs", "figures"), { recursive: true });
  for (const [name, svg] of Object.entries(ASSETS)) {
    const bytes = assertSelfContained(name, `${svg}\n`);
    await writeFile(join(root, "station", "docs", "figures", name), `${svg}\n`);
    console.log(`station/docs/figures/${name}  ${(bytes / 1024).toFixed(1)} KB`);
  }
}
