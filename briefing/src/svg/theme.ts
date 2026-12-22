import { chartTokenVar, lightDark, PALETTE, palettePair, SHARED_BASE_TOKENS } from "../palette.js";

/**
 * The default stability ramp — the one home for these eight light/dark pairs;
 * keys are the `meteo-gram-stab-*` class/token suffixes in threshold order
 * (most unstable first). Both light and dark arms stay recessive so series
 * lines, labels, and barbs drawn over the field keep clear figure-ground
 * contrast. Restyle via the `--meteo-gram-stab-*` tokens.
 */
export const STABILITY_TOKEN_DEFAULTS = {
  "very-unstable": lightDark("#d95f52", "#5c2520"),
  unstable: lightDark("#de8f3a", "#5c3b16"),
  "conditional-strong": lightDark("#c67eb6", "#4d2a47"),
  conditional: lightDark("#aeaad9", "#373554"),
  "near-neutral": lightDark("#d7b29b", "#4f3f35"),
  stable: lightDark("#768bb9", "#25344f"),
  inverted: lightDark("#9aa19d", "#2c3438"),
  "strong-inversion": lightDark("#b3b9b6", "#22292d"),
} as const;

const STABILITY_RULES = Object.entries(STABILITY_TOKEN_DEFAULTS)
  .map(
    ([name, val]) => `.meteo-gram-stab-${name} { fill: var(--meteo-gram-stab-${name}, ${val}); }`,
  )
  .join("\n");

/**
 * Default values for every non-stability `--meteo-gram-*` token
 * DEFAULT_STYLESHEET declares — the one home for which token wears which
 * value; values the charts share come from the palette module. Keys are
 * the token suffixes; `text-*` entries are the type scale; the halo
 * tokens are per-element, with `halo-series` defaulting transparent
 * (series lines are bare ink), `halo-barb` the dark rim behind white wind
 * barbs, and `station-halo` the surface-matched halo behind station marks.
 */
export const TOKEN_DEFAULTS = {
  font: PALETTE.fontSans,
  "font-mono": PALETTE.fontMono,
  "text-strip-name": "10px",
  "text-strip-unit": "9px",
  "text-strip-scale": "9px",
  "text-row-tag": "7px",
  "text-tick": "10.5px",
  "text-hour-tick": "11px",
  "text-gust": "9.5px",
  "text-series-label": "10.5px",
  "text-launch": "10.5px",
  "text-surface-temp": "9.5px",
  "text-station-wind": "9px",
  "text-key-title": "10px",
  "text-key-boundary": "9px",
  "text-key-group": "9px",
  "key-group-ink": "#ffffff",
  "key-group-halo": "#00000066",
  surface: palettePair("surface"),
  "strip-bg": palettePair("panel"),
  rule: palettePair("rule"),
  ink: palettePair("ink"),
  "ink-soft": palettePair("inkSoft"),
  "ink-mute": palettePair("inkMute"),
  halo: palettePair("surface"),
  "halo-series": "transparent",
  "halo-barb": lightDark("#355963", "#0d1114"),
  accent: palettePair("temp"),
  selection: palettePair("temp"),
  temp: palettePair("temp"),
  pressure: lightDark("#963f36", "#f28f85"),
  rain: palettePair("rain"),
  cloud: lightDark("#4f5e5e", "#9eb3b3"),
  lift: lightDark("#856400", "#e8c44a"),
  bs: lightDark("#634e70", "#c2a8d4"),
  cape: palettePair("cap"),
  "cape-calm": lightDark("#dde3d5", "#27332a"),
  "cape-watch": lightDark("#e7c46c", "#5e4c1d"),
  "cape-risk": lightDark("#d98243", "#69391b"),
  "cape-severe": lightDark("#c04f3a", "#6b231a"),
  gust: palettePair("cloudBase"),
  pbl: lightDark("#4b558c", "#aeb8f5"),
  smoke: lightDark("#7c4e32", "#d9a07b"),
  sun: lightDark("#8f600f", "#f0c259"),
  "sun-dim": lightDark("#43404a", "#a39db3"),
  "ti-weak": lightDark("#f4e3c0", "#4d422d"),
  "ti-fair": lightDark("#ecc57e", "#634c24"),
  "ti-good": lightDark("#de9b4e", "#73461a"),
  "ti-strong": lightDark("#c96a33", "#783118"),
  "shear-light": palettePair("shearLight"),
  "shear-moderate": palettePair("shearModerate"),
  "shear-strong": palettePair("shearStrong"),
  "rh-60": lightDark("#d3e0e3", "#263b42"),
  "rh-80": lightDark("#a9c7cf", "#2d535e"),
  "rh-95": lightDark("#7fadbb", "#366c7d"),
  "omega-lift": lightDark("#8dc2a0", "#294f39"),
  "omega-lift-strong": lightDark("#56a377", "#2d6b47"),
  "omega-sink": lightDark("#d3a68f", "#593b2e"),
  "omega-sink-strong": lightDark("#bd7d5c", "#703c26"),
  "wind-window-in": lightDark("#236b43", "#5cd48e"),
  "wind-window-out": lightDark("#9e3f30", "#ff8473"),
  boundary: palettePair("boundary"),
  "cloud-base": palettePair("cloudBase"),
  "cloud-marker": lightDark("#f8f3d8", "#2d3b45"),
  usable: palettePair("usable"),
  freezing: lightDark("#21657d", "#6dc8e8"),
  dewpoint: palettePair("dewpoint"),
  wind: lightDark("#ffffff", "#f2f7fb"),
  station: lightDark("#0f766e", "#4ee2d4"),
  "station-halo": lightDark("#ffffff", "#0d1114"),
} as const;

/** Key-entry id -> the `--meteo-gram-*` token suffix that themes its stroke — the one home for that correspondence. */
export const SERIES_TOKENS = {
  "meteo-gram-series-usable": "usable",
  "meteo-gram-series-cloud-base": "cloud-base",
  "meteo-gram-series-boundary": "boundary",
  "meteo-gram-series-pbl": "pbl",
  "meteo-gram-isotherm": "ink",
  "meteo-gram-isotherm-freezing": "freezing",
  "meteo-gram-dewpoint-isoline": "dewpoint",
} as const satisfies Readonly<Record<string, keyof typeof TOKEN_DEFAULTS>>;

/** Fill token and opacity per field-overlay class — the one home for the facts a ramp chip needs. */
export const FIELD_STYLE_DEFAULTS = {
  "meteo-gram-cloud-medium": { token: "cloud", opacity: 0.22 },
  "meteo-gram-cloud-light": { token: "cloud", opacity: 0.1 },
  "meteo-gram-ti-weak": { token: "ti-weak", opacity: 0.55 },
  "meteo-gram-ti-fair": { token: "ti-fair", opacity: 0.55 },
  "meteo-gram-ti-good": { token: "ti-good", opacity: 0.55 },
  "meteo-gram-ti-strong": { token: "ti-strong", opacity: 0.55 },
  "meteo-gram-shear-light": { token: "shear-light", opacity: 0.5 },
  "meteo-gram-shear-moderate": { token: "shear-moderate", opacity: 0.5 },
  "meteo-gram-shear-strong": { token: "shear-strong", opacity: 0.5 },
  "meteo-gram-rh-60": { token: "rh-60", opacity: 0.5 },
  "meteo-gram-rh-80": { token: "rh-80", opacity: 0.5 },
  "meteo-gram-rh-95": { token: "rh-95", opacity: 0.5 },
  "meteo-gram-omega-lift": { token: "omega-lift", opacity: 0.4 },
  "meteo-gram-omega-lift-strong": { token: "omega-lift-strong", opacity: 0.5 },
  "meteo-gram-omega-sink": { token: "omega-sink", opacity: 0.4 },
  "meteo-gram-omega-sink-strong": { token: "omega-sink-strong", opacity: 0.5 },
} as const satisfies Readonly<
  Record<string, { token: keyof typeof TOKEN_DEFAULTS; opacity: number }>
>;

/** Shared `--meteo-*` base token fallback per Meteogram chrome token. */
export const GRAM_BASE_TOKENS: Readonly<Partial<Record<keyof typeof TOKEN_DEFAULTS, string>>> = {
  font: SHARED_BASE_TOKENS.font,
  surface: SHARED_BASE_TOKENS.surface,
  "strip-bg": SHARED_BASE_TOKENS.panel,
  rule: SHARED_BASE_TOKENS.rule,
  ink: SHARED_BASE_TOKENS.ink,
  "ink-soft": SHARED_BASE_TOKENS.inkSoft,
  "ink-mute": SHARED_BASE_TOKENS.inkMute,
  halo: SHARED_BASE_TOKENS.halo,
  accent: SHARED_BASE_TOKENS.accent,
  selection: SHARED_BASE_TOKENS.selection,
};

/** `var(--meteo-gram-<name>, [var(--meteo-<base>,] <default>))` with fallback from TOKEN_DEFAULTS. */
function v(name: keyof typeof TOKEN_DEFAULTS): string {
  return chartTokenVar("meteo-gram", name, TOKEN_DEFAULTS[name], GRAM_BASE_TOKENS[name]);
}

/** One field class's stylesheet rule, derived from FIELD_STYLE_DEFAULTS. */
function fieldRule(className: keyof typeof FIELD_STYLE_DEFAULTS): string {
  const style = FIELD_STYLE_DEFAULTS[className];
  return `.${className} { fill: ${v(style.token)}; opacity: ${style.opacity}; }`;
}

/** One series class's stroke value, derived from SERIES_TOKENS. */
function seriesStroke(id: keyof typeof SERIES_TOKENS): string {
  return v(SERIES_TOKENS[id]);
}

function haloVar(element: "marker" | "text"): string {
  return `var(--meteo-gram-halo-${element}, ${v("halo")})`;
}

export const DEFAULT_STYLESHEET = `
.meteo-gram text { font-family: ${v("font")}; }
.meteo-gram .meteo-gram-mono { font-family: ${v("font-mono")}; }
.meteo-gram-frame { fill: ${v("surface")}; stroke: ${v("rule")}; }
.meteo-gram-strip-frame { fill: ${v("strip-bg")}; stroke: ${v("rule")}; }
.meteo-gram-gridline { stroke: ${v("rule")}; }
.meteo-gram-hourline { stroke: ${v("ink")}; }
.meteo-gram-text { fill: ${v("ink")}; }
.meteo-gram-text-soft { fill: ${v("ink-soft")}; }
.meteo-gram-text-mute { fill: ${v("ink-mute")}; }
.meteo-gram-strip-name { fill: ${v("ink")}; font-size: ${v("text-strip-name")}; font-weight: 700; }
.meteo-gram-strip-unit { fill: ${v("ink-mute")}; font-size: ${v("text-strip-unit")}; }
.meteo-gram-strip-scale { fill: ${v("ink-mute")}; font-size: ${v("text-strip-scale")}; }
.meteo-gram-tick { fill: ${v("ink-mute")}; font-size: ${v("text-tick")}; }
.meteo-gram-hour-tick { fill: ${v("ink-mute")}; font-size: ${v("text-hour-tick")}; }
.meteo-gram-series-label { font-size: ${v("text-series-label")}; font-weight: 700; }
.meteo-gram-launch-label { fill: ${v("ink")}; font-size: ${v("text-launch")}; font-weight: 600; }
.meteo-gram-surface-temp { fill: ${v("temp")}; font-size: ${v("text-surface-temp")}; font-weight: 700; }
.meteo-gram-haloed-text { stroke: ${haloVar("text")}; paint-order: stroke; }
.meteo-gram-halo { stroke: ${v("halo-series")}; }
.meteo-gram-selected-column { fill: ${v("accent")}; opacity: 0.05; }
.meteo-gram-selected-line { stroke: ${v("accent")}; }
.meteo-gram-selection-column { fill: ${v("selection")}; opacity: 0.07; }
.meteo-gram-selection-line { stroke: ${v("selection")}; }
.meteo-gram-selection-ring { stroke: ${v("selection")}; }
.meteo-gram-launch-line { stroke: ${v("ink")}; }
.meteo-gram-strip-pressure { stroke: ${v("pressure")}; }
.meteo-gram-strip-pressure-area, .meteo-gram-strip-pressure-band { fill: ${v("pressure")}; }
.meteo-gram-strip-precipitation { stroke: ${v("rain")}; }
.meteo-gram-strip-precipitation-area, .meteo-gram-strip-precipitation-band { fill: ${v("rain")}; }
.meteo-gram-strip-cloudCover { stroke: ${v("cloud")}; }
.meteo-gram-strip-cloudCover-area, .meteo-gram-strip-cloudCover-band { fill: ${v("cloud")}; }
.meteo-gram-strip-thermalStrength { stroke: ${v("lift")}; }
.meteo-gram-strip-thermalStrength-area, .meteo-gram-strip-thermalStrength-band { fill: ${v("lift")}; }
.meteo-gram-strip-buoyancyShear { stroke: ${v("bs")}; }
.meteo-gram-strip-buoyancyShear-area, .meteo-gram-strip-buoyancyShear-band { fill: ${v("bs")}; }
.meteo-gram-strip-smoke { stroke: ${v("smoke")}; }
.meteo-gram-strip-smoke-area, .meteo-gram-strip-smoke-band { fill: ${v("smoke")}; }
.meteo-gram-smoke-cell { fill: ${v("smoke")}; }
.meteo-gram-strip-observedIrradiance { stroke: ${v("sun")}; }
.meteo-gram-strip-observedIrradiance-area, .meteo-gram-strip-observedIrradiance-band { fill: ${v("sun")}; }
.meteo-gram-strip-observedIrradiance-dot { fill: ${v("sun")}; }
.meteo-gram-strip-observedIrradiance-degraded-dot { fill: ${v("sun")}; opacity: 0.45; }
.meteo-gram-dim-cell { fill: ${v("sun-dim")}; }
.meteo-gram-strip-observedAot { stroke: ${v("smoke")}; }
.meteo-gram-strip-observedAot-area, .meteo-gram-strip-observedAot-band { fill: ${v("smoke")}; }
.meteo-gram-strip-observedAot-dot { fill: ${v("smoke")}; }
.meteo-gram-strip-observedAot-degraded-dot { fill: ${v("smoke")}; opacity: 0.45; }
.meteo-gram-strip-pending { fill: ${v("ink-mute")}; opacity: 0.07; }
.meteo-gram-strip-source { fill: ${v("ink-mute")}; font-size: 9px; font-style: italic; }
.meteo-gram-strip-divider { stroke: ${v("rule")}; stroke-dasharray: 2 3; stroke-width: 0.8; }
.meteo-gram-strip-divider-label { fill: ${v("ink-mute")}; font-size: 9px; font-style: italic; letter-spacing: 0.04em; }
.meteo-gram-strip-cape { stroke: ${v("cape")}; }
.meteo-gram-strip-cape-area, .meteo-gram-strip-cape-band { fill: ${v("cape")}; }
.meteo-gram-cape-calm { fill: ${v("cape-calm")}; opacity: 0.6; }
.meteo-gram-cape-watch { fill: ${v("cape-watch")}; opacity: 0.6; }
.meteo-gram-cape-risk { fill: ${v("cape-risk")}; opacity: 0.6; }
.meteo-gram-cape-severe { fill: ${v("cape-severe")}; opacity: 0.6; }
.meteo-gram-cape-capped { opacity: 0.28; }
.meteo-gram-bs-unopposed { fill: ${v("bs")}; opacity: 0.18; }
.meteo-gram-cloud-cell { fill: ${v("cloud")}; }
.meteo-gram-strip-row-label { fill: ${v("ink-mute")}; font-size: ${v("text-row-tag")}; }
.meteo-gram-gust { fill: ${v("gust")}; font-size: ${v("text-gust")}; font-weight: 700; }
.meteo-gram-wind-window-in { fill: ${v("wind-window-in")}; }
.meteo-gram-wind-window-out { stroke: ${v("wind-window-out")}; }
.meteo-gram-series-pbl { stroke: ${seriesStroke("meteo-gram-series-pbl")}; }
.meteo-gram-series-pbl-band { fill: ${v("pbl")}; opacity: 0.16; }
${STABILITY_RULES}
.meteo-gram-cloud-hatch-line { stroke: ${v("ink-soft")}; }
${fieldRule("meteo-gram-cloud-medium")}
${fieldRule("meteo-gram-cloud-light")}
${fieldRule("meteo-gram-ti-weak")}
${fieldRule("meteo-gram-ti-fair")}
${fieldRule("meteo-gram-ti-good")}
${fieldRule("meteo-gram-ti-strong")}
${fieldRule("meteo-gram-shear-light")}
${fieldRule("meteo-gram-shear-moderate")}
${fieldRule("meteo-gram-shear-strong")}
${fieldRule("meteo-gram-rh-60")}
${fieldRule("meteo-gram-rh-80")}
${fieldRule("meteo-gram-rh-95")}
${fieldRule("meteo-gram-omega-lift")}
${fieldRule("meteo-gram-omega-lift-strong")}
${fieldRule("meteo-gram-omega-sink")}
${fieldRule("meteo-gram-omega-sink-strong")}
.meteo-gram-series-boundary { stroke: ${seriesStroke("meteo-gram-series-boundary")}; }
.meteo-gram-series-boundary-band { fill: ${v("boundary")}; opacity: 0.16; }
.meteo-gram-series-cloud-base { stroke: ${seriesStroke("meteo-gram-series-cloud-base")}; }
.meteo-gram-series-cloud-base-band { fill: ${v("cloud-base")}; opacity: 0.16; }
.meteo-gram-series-usable { stroke: ${seriesStroke("meteo-gram-series-usable")}; }
.meteo-gram-series-usable-band { fill: ${v("usable")}; opacity: 0.16; }
.meteo-gram-isotherm { stroke: ${seriesStroke("meteo-gram-isotherm")}; }
.meteo-gram-isotherm-freezing { stroke: ${seriesStroke("meteo-gram-isotherm-freezing")}; }
.meteo-gram-isotherm-label { fill: ${v("ink")}; }
.meteo-gram-isotherm-label-freezing { fill: ${v("freezing")}; }
.meteo-gram-dewpoint-isoline { stroke: ${seriesStroke("meteo-gram-dewpoint-isoline")}; }
.meteo-gram-dewpoint-label { fill: ${v("dewpoint")}; }
.meteo-gram-barb { stroke: ${v("wind")}; }
.meteo-gram-barb-fill { fill: ${v("wind")}; stroke: ${v("wind")}; }
.meteo-gram-barb-halo { stroke: ${v("halo-barb")}; }
.meteo-gram-barb-fill-halo { fill: ${v("halo-barb")}; stroke: ${v("halo-barb")}; }
.meteo-gram-station-lane { fill: ${v("strip-bg")}; stroke: ${v("rule")}; }
.meteo-gram-station-anchor { fill: ${v("station")}; stroke: ${v("station-halo")}; }
.meteo-gram-station-barb { stroke: ${v("station")}; }
.meteo-gram-station-barb-fill { fill: ${v("station")}; stroke: ${v("station")}; }
.meteo-gram-station-barb-halo { stroke: ${v("station-halo")}; }
.meteo-gram-station-barb-fill-halo { fill: ${v("station-halo")}; stroke: ${v("station-halo")}; }
.meteo-gram-station-wind { fill: ${v("station")}; font-size: ${v("text-station-wind")}; font-weight: 600; }
.meteo-gram-station-temp { fill: ${v("station")}; font-size: ${v("text-surface-temp")}; font-weight: 700; }
.meteo-gram-station-provenance { fill: ${v("station")}; font-size: 8.5px; font-weight: 600; }
.meteo-gram-marker-wing { fill: ${v("usable")}; stroke: ${v("usable")}; }
.meteo-gram-marker-cloud { fill: ${v("cloud-marker")}; stroke: ${v("cloud-base")}; }
.meteo-gram-marker-halo { fill: ${haloVar("marker")}; stroke: ${haloVar("marker")}; }
.meteo-gram-key-label { fill: ${v("ink-mute")}; font-size: ${v("text-tick")}; }
.meteo-gram-key-title { fill: ${v("ink")}; font-size: ${v("text-key-title")}; font-weight: 700; letter-spacing: 0.08em; }
.meteo-gram-key-boundary { fill: ${v("ink-mute")}; font-size: ${v("text-key-boundary")}; }
.meteo-gram-key-group { fill: ${v("key-group-ink")}; stroke: ${v("key-group-halo")}; paint-order: stroke; font-size: ${v("text-key-group")}; font-weight: 700; }
.meteo-gram-key-band { fill: ${v("ink-mute")}; opacity: 0.16; }
.meteo-gram-key-frame { fill: none; stroke: ${v("rule")}; }
.meteo-gram.meteo-gram-compact .meteo-gram-tick { font-size: 9.5px; }
.meteo-gram.meteo-gram-compact .meteo-gram-strip-name { font-size: 9px; }
.meteo-gram.meteo-gram-compact .meteo-gram-strip-unit { font-size: 8px; }
.meteo-gram.meteo-gram-compact .meteo-gram-strip-scale { font-size: 8.5px; }
.meteo-gram.meteo-gram-compact .meteo-gram-hour-tick { font-size: 10px; }
.meteo-gram.meteo-gram-compact .meteo-gram-surface-temp { font-size: 8.5px; }
`.trim();
