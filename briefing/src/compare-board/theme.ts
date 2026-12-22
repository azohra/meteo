import { chartTokenVar, PALETTE, palettePair, SHARED_BASE_TOKENS } from "../palette.js";

/**
 * Default values for every `--meteo-board-*` token the board stylesheet
 * declares — the one home for which token wears which value, following
 * the platform's `meteo-<family>-*` token convention (the Meteogram's
 * `meteo-gram-*` is the sibling); values the charts share come from the
 * palette module with WCAG AA light/dark pairs.
 */
export const BOARD_TOKEN_DEFAULTS = {
  font: PALETTE.fontSans,
  "font-mono": PALETTE.fontMono,
  "text-head": "9.5px",
  "text-model": "11px",
  "text-cell": "10.5px",
  "text-note": "9.5px",
  "text-hour": "9.5px",
  surface: palettePair("surface"),
  lane: palettePair("panel"),
  rule: palettePair("rule"),
  ink: palettePair("ink"),
  "ink-soft": palettePair("inkSoft"),
  "ink-mute": palettePair("inkMute"),
  window: palettePair("usable"),
  limit: palettePair("limit"),
  cap: palettePair("cap"),
  rain: palettePair("rain"),
  selection: palettePair("temp"),
} as const;

/** Shared `--meteo-*` base token fallback per compare-board chrome token. */
export const BOARD_BASE_TOKENS: Readonly<
  Partial<Record<keyof typeof BOARD_TOKEN_DEFAULTS, string>>
> = {
  font: SHARED_BASE_TOKENS.font,
  surface: SHARED_BASE_TOKENS.surface,
  lane: SHARED_BASE_TOKENS.panel,
  rule: SHARED_BASE_TOKENS.rule,
  ink: SHARED_BASE_TOKENS.ink,
  "ink-soft": SHARED_BASE_TOKENS.inkSoft,
  "ink-mute": SHARED_BASE_TOKENS.inkMute,
  selection: SHARED_BASE_TOKENS.selection,
};

/** `var(--meteo-board-<name>, [var(--meteo-<base>,] <default>))` with fallback from BOARD_TOKEN_DEFAULTS. */
function v(name: keyof typeof BOARD_TOKEN_DEFAULTS): string {
  return chartTokenVar("meteo-board", name, BOARD_TOKEN_DEFAULTS[name], BOARD_BASE_TOKENS[name]);
}

export const DEFAULT_BOARD_STYLESHEET = `
.meteo-board text { font-family: ${v("font")}; }
.meteo-board .meteo-board-mono { font-family: ${v("font-mono")}; }
.meteo-board-frame { fill: ${v("surface")}; stroke: ${v("rule")}; }
.meteo-board-lane { fill: ${v("lane")}; stroke: ${v("rule")}; }
.meteo-board-tick { stroke: ${v("rule")}; stroke-width: 0.6; }
.meteo-board-head { fill: ${v("ink-mute")}; font-size: ${v("text-head")}; font-weight: 700; letter-spacing: 0.06em; }
.meteo-board-hour { fill: ${v("ink-mute")}; font-size: ${v("text-hour")}; }
.meteo-board-model { fill: ${v("ink")}; font-size: ${v("text-model")}; font-weight: 700; }
.meteo-board-kind { fill: ${v("ink-mute")}; font-size: ${v("text-note")}; letter-spacing: 0.08em; }
.meteo-board-note { fill: ${v("ink-mute")}; font-size: ${v("text-note")}; font-style: italic; }
.meteo-board-cell { fill: ${v("ink-soft")}; font-size: ${v("text-cell")}; }
.meteo-board-cell-blank { fill: ${v("ink-mute")}; font-size: ${v("text-cell")}; }
.meteo-board-cell-over { fill: ${v("limit")}; font-size: ${v("text-cell")}; font-weight: 700; }
.meteo-board-window { fill: ${v("window")}; }
.meteo-board-window-clip { stroke: ${v("window")}; fill: none; stroke-width: 1.2; }
.meteo-board-limit { fill: ${v("limit")}; }
.meteo-board-cap { fill: ${v("cap")}; }
.meteo-board-cap-span { fill: ${v("cap")}; opacity: 0.3; }
.meteo-board-rain { fill: ${v("rain")}; stroke: ${v("rain")}; }
.meteo-board-row-selected { fill: ${v("selection")}; opacity: 0.08; }
`.trim();
