/**
 * Shared responsive chart dimensions for interactive React components and
 * custom elements in `@azohra/meteo.briefing`.
 *
 * Every chart measures its container first and computes 1:1 SVG geometry so
 * charts fill their cards edge-to-edge without CSS stretching or squishing.
 */

/**
 * Scales the default Meteogram plot height with container width when neither
 * `plotHeightPx` nor `svgHeightPx` is supplied explicitly. Stays compact
 * (`290px`) on narrow and fallback widths and opens up to `410px` on wide
 * desktop cards so altitude strata and wind barbs keep balanced proportions.
 */
export function responsiveMeteogramPlotHeight(widthPx: number): number {
  return Math.round(Math.min(410, Math.max(290, widthPx * 0.34)));
}

/**
 * Computes a stable total SVG height for interactive Meteograms from the
 * measured container width so switching days, models, or optional strips
 * (Observed lane, CAPE, cloud layers, smoke) never causes vertical layout shift.
 */
export function responsiveMeteogramSvgHeight(widthPx: number): number {
  return Math.round(Math.min(640, Math.max(540, widthPx * 0.2 + 420)));
}

/**
 * Computes the interactive Sounding SVG height from its measured stage width
 * when `heightPx` is not supplied explicitly. Keeps compact proportions on
 * narrow cards (`320px`) and opens up to `480px` on wide companion panels.
 */
export function responsiveSoundingHeight(widthPx: number): number {
  return Math.round(Math.min(480, Math.max(320, widthPx * 0.76)));
}

/**
 * Computes responsive Hodograph viewport dimensions from its measured stage
 * width when `sizePx` is not supplied explicitly. Fills the full stage width
 * while keeping polar-dial height aligned with the companion Sounding (`<= 480px`).
 */
export function responsiveHodographDimensions(widthPx: number): {
  widthPx: number;
  heightPx: number;
} {
  const w = Math.max(240, Math.floor(widthPx));
  const h = Math.round(Math.min(480, Math.max(260, w)));
  return { widthPx: w, heightPx: h };
}
