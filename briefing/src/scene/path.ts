export interface PlotPoint {
  x: number;
  y: number;
}

/** Rounds to two decimals without float noise, `-0`, or string-formatting overhead. */
export function short(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Fritsch-Carlson (1980) / Fritsch-Butland monotone cubic Hermite tangents
 * (`dy/dx` at each knot). Works for strictly increasing or strictly decreasing
 * `x` (so reversed lower band edges trace the exact mirror curve), reproduces
 * straight lines identically, keeps flat segments flat, and guarantees zero
 * overshoot between knots on both uniform and irregular cadences.
 */
function monotoneTangents(points: readonly PlotPoint[]): number[] {
  const n = points.length;
  const tangents = Array.from<number>({ length: n }).fill(0);
  if (n < 2) return tangents;

  const h: number[] = [];
  const d: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    const dx = points[i + 1].x - points[i].x;
    h.push(dx);
    d.push(dx === 0 ? 0 : (points[i + 1].y - points[i].y) / dx);
  }

  if (n === 2) {
    tangents[0] = d[0];
    tangents[1] = d[0];
    return tangents;
  }

  // Interior knots: weighted harmonic mean (Brodlie / Fritsch-Butland) handles
  // non-uniform spacing (3-hourly tails, native observation cadences) cleanly.
  for (let i = 1; i < n - 1; i += 1) {
    if (d[i - 1] * d[i] <= 0) {
      tangents[i] = 0;
    } else {
      const w1 = 2 * Math.abs(h[i]) + Math.abs(h[i - 1]);
      const w2 = Math.abs(h[i]) + 2 * Math.abs(h[i - 1]);
      tangents[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }

  // Endpoints: non-centered three-point formula clamped to preserve monotonicity.
  const h0 = Math.abs(h[0]);
  const h1 = Math.abs(h[1]);
  let m0 = h0 + h1 === 0 ? 0 : ((2 * h0 + h1) * d[0] - h0 * d[1]) / (h0 + h1);
  if (m0 * d[0] <= 0) m0 = 0;
  else if (Math.abs(m0) > 3 * Math.abs(d[0])) m0 = 3 * d[0];
  tangents[0] = m0;

  const hn1 = Math.abs(h[n - 2]);
  const hn2 = Math.abs(h[n - 3]);
  let mn = hn1 + hn2 === 0 ? 0 : ((2 * hn1 + hn2) * d[n - 2] - hn1 * d[n - 3]) / (hn1 + hn2);
  if (mn * d[n - 2] <= 0) mn = 0;
  else if (Math.abs(mn) > 3 * Math.abs(d[n - 2])) mn = 3 * d[n - 2];
  tangents[n - 1] = mn;

  // Fritsch-Carlson monotonicity constraint on every interval.
  for (let i = 0; i < n - 1; i += 1) {
    if (d[i] === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
      continue;
    }
    const alpha = tangents[i] / d[i];
    const beta = tangents[i + 1] / d[i];
    if (alpha < 0) tangents[i] = 0;
    if (beta < 0) tangents[i + 1] = 0;
    const clampedAlpha = Math.max(0, alpha);
    const clampedBeta = Math.max(0, beta);
    const radiusSq = clampedAlpha * clampedAlpha + clampedBeta * clampedBeta;
    if (radiusSq > 9) {
      const scale = 3 / Math.sqrt(radiusSq);
      tangents[i] = scale * clampedAlpha * d[i];
      tangents[i + 1] = scale * clampedBeta * d[i];
    }
  }

  return tangents;
}

/* Cubic Bézier control points for one Fritsch-Carlson Hermite segment — shared
   by the serializer and pathYAtX so queries can never drift from the stroke.
   Because x controls sit at x_i + h/3 and x_{i+1} - h/3, x(t) is strictly
   linear in t for any knot spacing. */
function segmentControls(
  points: readonly PlotPoint[],
  tangents: readonly number[],
  index: number,
): { firstX: number; firstY: number; secondX: number; secondY: number } {
  const current = points[index];
  const next = points[index + 1];
  const dx = next.x - current.x;
  return {
    firstX: current.x + dx / 3,
    firstY: current.y + (tangents[index] * dx) / 3,
    secondX: next.x - dx / 3,
    secondY: next.y - (tangents[index + 1] * dx) / 3,
  };
}

function curvedSegments(points: readonly PlotPoint[]): string {
  if (points.length < 2) return "";
  if (points.length === 2) return ` L${short(points[1].x)},${short(points[1].y)}`;
  const tangents = monotoneTangents(points);
  let result = "";
  for (let index = 0; index < points.length - 1; index += 1) {
    const next = points[index + 1];
    const { firstX, firstY, secondX, secondY } = segmentControls(points, tangents, index);
    result += ` C${short(firstX)},${short(firstY)} ${short(secondX)},${short(secondY)} ${short(next.x)},${short(next.y)}`;
  }
  return result;
}

/** Fritsch-Carlson monotone cubic spline through every point (zero overshoot). */
export function curvedPath(points: readonly PlotPoint[]): string {
  if (points.length === 0) return "";
  return `M${short(points[0].x)},${short(points[0].y)}${curvedSegments(points)}`;
}

/** Curved path over the non-null points; nulls break the line into segments. */
export function pointPath(points: ReadonlyArray<PlotPoint | null>): string {
  const paths: string[] = [];
  let segment: PlotPoint[] = [];
  for (const point of [...points, null]) {
    if (point) {
      segment.push(point);
      continue;
    }
    if (segment.length > 0) paths.push(curvedPath(segment));
    segment = [];
  }
  return paths.join(" ");
}

/** Curved path plus the lone points a stroke cannot show: nulls split runs, runs of two or more become path segments, and a run of one — which `pointPath` would emit as an invisible bare moveto — surfaces as a dot for the renderer to draw. */
export function sampledPath(points: ReadonlyArray<PlotPoint | null>): {
  path: string;
  dots: PlotPoint[];
} {
  const paths: string[] = [];
  const dots: PlotPoint[] = [];
  let segment: PlotPoint[] = [];
  for (const point of [...points, null]) {
    if (point) {
      segment.push(point);
      continue;
    }
    if (segment.length === 1) dots.push(segment[0]);
    else if (segment.length > 1) paths.push(curvedPath(segment));
    segment = [];
  }
  return { path: paths.join(" "), dots };
}

function cubicAt(a: number, b: number, c: number, d: number, t: number): number {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
}

/**
 * y of the drawn series line at an arbitrary x, or null where the line is
 * broken or x falls outside every run. Nulls split the points into runs
 * exactly as `pointPath` does, a two-point run is the straight segment the
 * serializer draws, and longer runs evaluate the same Fritsch-Carlson cubic
 * `segmentControls` feeds the stroke (where `x(t)` is strictly linear in `t`).
 */
export function pathYAtX(points: ReadonlyArray<PlotPoint | null>, x: number): number | null {
  let run: PlotPoint[] = [];
  for (const point of [...points, null]) {
    if (point) {
      run.push(point);
      continue;
    }
    const y = runYAtX(run, x);
    if (y !== null) return y;
    run = [];
  }
  return null;
}

function runYAtX(run: readonly PlotPoint[], x: number): number | null {
  if (run.length < 2 || x < run[0].x || x > run[run.length - 1].x) return null;
  const index = run.findIndex(
    (point, at) => at < run.length - 1 && x >= point.x && x <= run[at + 1].x,
  );
  if (index === -1) return null;
  const current = run[index];
  const next = run[index + 1];
  const dx = next.x - current.x;
  if (dx === 0) return current.y;
  const t = (x - current.x) / dx;
  if (run.length === 2) {
    return current.y + t * (next.y - current.y);
  }
  const tangents = monotoneTangents(run);
  const { firstY, secondY } = segmentControls(run, tangents, index);
  return cubicAt(current.y, firstY, secondY, next.y, t);
}

/** Translucent envelope between two edges (ensemble p25-p75 bands), using the same monotone cubic segments as the median line so bands cannot overshoot or self-intersect; nulls split the band into runs. */
export function bandPath(
  points: ReadonlyArray<{ x: number; yLow: number; yHigh: number } | null>,
): string {
  const paths: string[] = [];
  let run: Array<{ x: number; yLow: number; yHigh: number }> = [];
  const flush = () => {
    if (run.length >= 2) {
      const upper = run.map((p) => ({ x: p.x, y: p.yHigh }));
      const lower = [...run].reverse().map((p) => ({ x: p.x, y: p.yLow }));
      paths.push(
        `M${short(upper[0].x)},${short(upper[0].y)}${curvedSegments(upper)}` +
          ` L${short(lower[0].x)},${short(lower[0].y)}${curvedSegments(lower)} Z`,
      );
    }
    run = [];
  };
  for (const point of [...points, null]) {
    if (point) run.push(point);
    else flush();
  }
  return paths.join(" ");
}
