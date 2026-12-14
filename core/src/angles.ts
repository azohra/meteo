export const DEGREES_TO_RADIANS = Math.PI / 180;

export function degreesToRadians(degrees: number): number {
  return degrees * DEGREES_TO_RADIANS;
}

// x/(π/180) and x*(180/π) can differ in the last ulp. Core pins the
// divide spelling; a consumer whose published output pins the multiply
// spelling keeps its own local form and says so at the site.
export function radiansToDegrees(radians: number): number {
  return radians / DEGREES_TO_RADIANS;
}

export const COMPASS_POINTS = [
  "N",
  "NNE",
  "NE",
  "ENE",
  "E",
  "ESE",
  "SE",
  "SSE",
  "S",
  "SSW",
  "SW",
  "WSW",
  "W",
  "WNW",
  "NW",
  "NNW",
] as const;

export type CompassPoint = (typeof COMPASS_POINTS)[number];

/* Wraps any degree value into [0, 360). */
export function normalizeDegrees(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

/** Maps a compass bearing in degrees to its nearest 16-point cardinal/intercardinal label. */
export function compassDirection(degrees: number): CompassPoint {
  const index = Math.round(normalizeDegrees(degrees) / 22.5) % 16;
  return COMPASS_POINTS[index]!;
}
