import { chartTokenVar, PALETTE, SHARED_BASE_TOKENS } from "../../palette.js";

/**
 * Default values for every `--meteo-hodo-*` token the hodograph stylesheet
 * declares. Chrome tokens fall back through shared `--meteo-*` base tokens
 * so one club theme restyles station, Meteogram, sounding, hodograph, and
 * compare board together.
 */
export const HODOGRAPH_TOKEN_DEFAULTS = {
  font: PALETTE.fontSans,
  "font-mono": PALETTE.fontMono,
  "text-ring": "9px",
  "text-cardinal": "10.5px",
  "text-point": "9px",
  "text-note": "9.5px",
  surface: PALETTE.surface,
  rule: PALETTE.rule,
  ink: PALETTE.ink,
  "ink-soft": PALETTE.inkSoft,
  "ink-mute": PALETTE.inkMute,
  halo: PALETTE.surface,
  curve: PALETTE.cloudBase,
  climb: PALETTE.usable,
  shear: PALETTE.temp,
  "shear-light": PALETTE.shearLight,
  "shear-moderate": PALETTE.shearModerate,
  "shear-strong": PALETTE.shearStrong,
  selection: PALETTE.temp,
} as const;

export const HODOGRAPH_BASE_TOKENS: Readonly<
  Partial<Record<keyof typeof HODOGRAPH_TOKEN_DEFAULTS, string>>
> = {
  font: SHARED_BASE_TOKENS.font,
  surface: SHARED_BASE_TOKENS.surface,
  rule: SHARED_BASE_TOKENS.rule,
  ink: SHARED_BASE_TOKENS.ink,
  "ink-soft": SHARED_BASE_TOKENS.inkSoft,
  "ink-mute": SHARED_BASE_TOKENS.inkMute,
  halo: SHARED_BASE_TOKENS.halo,
  selection: SHARED_BASE_TOKENS.selection,
};

function v(name: keyof typeof HODOGRAPH_TOKEN_DEFAULTS): string {
  return chartTokenVar(
    "meteo-hodo",
    name,
    HODOGRAPH_TOKEN_DEFAULTS[name],
    HODOGRAPH_BASE_TOKENS[name],
  );
}

export const DEFAULT_HODOGRAPH_STYLESHEET = `
.meteo-hodo text { font-family: ${v("font")}; }
.meteo-hodo .meteo-hodo-mono { font-family: ${v("font-mono")}; }
.meteo-hodo-face { fill: ${v("surface")}; stroke: ${v("rule")}; }
.meteo-hodo-ring { fill: none; stroke: ${v("rule")}; }
.meteo-hodo-axis { stroke: ${v("rule")}; }
.meteo-hodo-ring-label { fill: ${v("ink-mute")}; font-size: ${v("text-ring")}; }
.meteo-hodo-cardinal { fill: ${v("ink-soft")}; font-size: ${v("text-cardinal")}; font-weight: 700; }
.meteo-hodo-curve { fill: none; stroke: ${v("curve")}; }
.meteo-hodo-climb { fill: none; stroke: ${v("climb")}; }
.meteo-hodo-shear-light { stroke: ${v("shear-light")}; }
.meteo-hodo-shear-moderate { stroke: ${v("shear-moderate")}; }
.meteo-hodo-shear-strong { stroke: ${v("shear-strong")}; }
.meteo-hodo-shear-vector { stroke: ${v("shear")}; fill: none; }
.meteo-hodo-shear-head { fill: ${v("shear")}; }
.meteo-hodo-point { fill: ${v("curve")}; stroke: ${v("halo")}; }
.meteo-hodo-point-climb { fill: ${v("climb")}; stroke: ${v("halo")}; }
.meteo-hodo-point-surface { fill: ${v("ink")}; stroke: ${v("halo")}; }
.meteo-hodo-point-label { fill: ${v("ink-soft")}; font-size: ${v("text-point")}; font-weight: 600; }
.meteo-hodo-haloed-text { stroke: ${v("halo")}; paint-order: stroke; }
.meteo-hodo-selection-ring { fill: none; stroke: ${v("selection")}; }
.meteo-hodo-note { fill: ${v("ink-mute")}; font-size: ${v("text-note")}; font-style: italic; }
`.trim();
