/**
 * The shared visual identity: the one home for the hex and font values
 * the four chart themes (Meteogram `meteo-gram-*`, sounding
 * `meteo-sounding-*`, hodograph `meteo-hodo-*`, compare board `meteo-board-*`)
 * speak in common. Each theme keeps its own token FAMILY — that per-chart
 * theming surface is deliberate public API — and chrome tokens fall back
 * through the platform's shared `--meteo-*` base tokens (matching
 * `@azohra/meteo.station/styles.css`) so one club theme styles every view.
 */
export const PALETTE = {
  fontSans: '"IBM Plex Sans", ui-sans-serif, system-ui, sans-serif',
  fontMono: '"IBM Plex Mono", ui-monospace, monospace',
  /** Paper — chart surface, and the halo behind text and markers. */
  surface: "#fffdf8",
  /** Recessed panel — the Meteogram's strip background, the board's lane. */
  panel: "#f2f4f1",
  /** Frame and gridline brown. */
  rule: "#776956",
  ink: "#152529",
  inkSoft: "#2f454a",
  inkMute: "#40565a",
  /** Temperature rust — also the Meteogram's accent and selection. */
  temp: "#913b0c",
  /** Dew-point forest green — shared by Meteogram isolines and sounding traces. */
  dewpoint: "#3a7d4f",
  /** Lifted-parcel violet — shared by sounding parcel trace and LCL marker. */
  parcel: "#7b5ea7",
  /** Usable-lift blue — also the board's thermal-window bar and hodograph climb band. */
  usable: "#2179ad",
  /** Boundary-layer-top ochre. */
  boundary: "#a46b10",
  /** Cloud-base slate — also barb halos, gust text, and the sounding's barbs. */
  cloudBase: "#355963",
  /** Rain teal. */
  rain: "#207a83",
  /** CAPE brown — the Meteogram's cape strip and the board's cap marks. */
  cap: "#8a4a08",
  /** Exceedance / trigger alert vermilion. */
  limit: "#b3402e",
  /** Positive parcel buoyancy (CAPE / thermal) warm coral tint. */
  buoyancyPos: "#d95f52",
  /** Negative parcel buoyancy (CIN / inversion) cool slate-blue tint. */
  buoyancyNeg: "#5670a6",
  /** Wind shear severity ramp — shared by Meteogram shear field and Hodograph segments. */
  shearLight: "#cfc3de",
  shearModerate: "#a58ec4",
  shearStrong: "#7b5ea7",
} as const;

/**
 * Shared semantic base tokens matching `@azohra/meteo.station/styles.css`:
 * chart-family chrome tokens (`--meteo-gram-*`, `--meteo-sounding-*`,
 * `--meteo-hodo-*`, `--meteo-board-*`) fall through to these before hitting
 * the standalone hex fallback, so one `--meteo-*` theme restyles every chart.
 */
export const SHARED_BASE_TOKENS = {
  font: "--meteo-font",
  surface: "--meteo-surface",
  panel: "--meteo-surface-raised",
  rule: "--meteo-border",
  ink: "--meteo-ink",
  inkSoft: "--meteo-ink",
  inkMute: "--meteo-muted",
  halo: "--meteo-surface",
  accent: "--meteo-accent",
  selection: "--meteo-cursor",
} as const;

/**
 * Builds a chart-family CSS custom property lookup with an optional shared
 * `--meteo-*` base token fallback and a standalone literal fallback.
 */
export function chartTokenVar(
  familyPrefix: string,
  name: string,
  fallback: string,
  baseToken?: string,
): string {
  if (baseToken !== undefined) {
    return `var(--${familyPrefix}-${name}, var(${baseToken}, ${fallback}))`;
  }
  return `var(--${familyPrefix}-${name}, ${fallback})`;
}
