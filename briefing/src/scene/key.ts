import { STABILITY_CLASSES } from "../derive/index.js";
import type { FieldLayer, MeteogramScene, SeriesElement } from "./types.js";

/** One series line in the key, carrying the real style facts. */
export interface KeySeriesEntry {
  /** Same identity as the scene.series entries it describes. */
  key: SeriesElement["key"];
  /** Label-override id: the entry's most specific class token ("meteo-gram-series-usable"). */
  id: string;
  /** Reference prose; override via KeySpecOptions.labels[id]. */
  label: string;
  /** The series' own class — tokens theme the key exactly as the chart. */
  className: string;
  /** The real dash, inherited from the scene, never restated. */
  dash: string | null;
  strokeWidth: number;
}

/** One field overlay's colour ramp; `classes` are the classes the scene actually drew, in weak-to-strong reading order. */
export interface KeyRampEntry {
  key: FieldLayer["key"];
  /** Label-override id ("ramp-thermalIndex"). */
  id: string;
  /** Reference prose, direction included ("Thermal index, weak → strong"). */
  label: string;
  classes: ReadonlyArray<string>;
}

export interface KeyStabilityClass {
  className: string;
  /** Upper bound of the class in °C per 1000 ft (from derive/'s table). */
  maxLapse: number;
  /** Plain words — each cell's tooltip / accessible name. */
  label: string;
}

/** A group word printed across `span` adjacent stability cells. */
export interface KeyStabilityGroup {
  id: string;
  label: string;
  /** Optional concise fallback used on narrow viewports before resorting to ellipsis truncation. */
  shortLabel?: string;
  span: number;
}

export interface KeySpec {
  /** Keyed lines in the reference reading order; lines that label themselves on the plot stay out of the key. */
  series: ReadonlyArray<KeySeriesEntry>;
  /** Field-overlay ramps for what this scene shaded, in the reference order. */
  ramps: ReadonlyArray<KeyRampEntry>;
  /** The condensation hatch chip; null when the clouds overlay drew none. */
  hatch: { id: string; label: string } | null;
  /** The eight-class lapse ramp; null when the stability field is absent. */
  stability: {
    title: string;
    classes: ReadonlyArray<KeyStabilityClass>;
    groups: ReadonlyArray<KeyStabilityGroup>;
  } | null;
  /** The p25-p75 envelope note; null unless some series carries a band. */
  band: { id: string; label: string } | null;
  /** The smoke-haze chip — one explanation covering the forecast smoke strip and the measured "AOT" strip, which tint with the same cell class on the same scale; null when no haze cells were drawn. */
  smokeHaze: { id: string; label: string } | null;
  /** The smoke-adjusted view's label, present exactly when the scene is the adjusted view — rendering it is how a reference-key consumer satisfies the must-label rule. */
  smokeAdjusted: { id: string; label: string } | null;
  /** The measured-dimming chip; null when no dimming cells were drawn. */
  measuredDimming: { id: string; label: string } | null;
  /** The wind-window marker pair — filled triangle in, open circle out; null when the scene drew no wind-window row. */
  windWindow: { id: string; label: string } | null;
  /** The overlaid surface-station mark — diamond anchor and observed wind; null when the scene drew no station overlay. */
  stationObservation: { id: string; label: string } | null;
}

export interface KeySpecOptions {
  /** Prose overrides keyed by entry id; the reference words are the defaults, and the style facts are not overridable — they are the scene's. */
  labels?: Readonly<Record<string, string>>;
  /** Opts a self-labeling line family into the key with its real style facts; families the scene did not draw stay out either way. */
  selfLabeled?: ReadonlyArray<"dewPointIsoline" | "isotherm">;
}

const KEY_SERIES_ORDER: ReadonlyArray<{ id: string; label: string }> = [
  { id: "meteo-gram-series-usable", label: "Usable lift" },
  { id: "meteo-gram-series-cloud-base", label: "Cloud base" },
  { id: "meteo-gram-series-boundary", label: "Boundary layer" },
  { id: "meteo-gram-series-pbl", label: "Model boundary layer" },
  { id: "meteo-gram-isotherm-freezing", label: "0 °C" },
];

const SELF_LABELED_ORDER: ReadonlyArray<{
  key: "dewPointIsoline" | "isotherm";
  id: string;
  label: string;
}> = [
  { key: "dewPointIsoline", id: "meteo-gram-dewpoint-isoline", label: "Dew point" },
  { key: "isotherm", id: "meteo-gram-isotherm", label: "Isotherms" },
];

const KEY_RAMP_ORDER: ReadonlyArray<{
  key: KeyRampEntry["key"];
  label: string;
  classOrder: ReadonlyArray<string>;
}> = [
  {
    key: "thermalIndex",
    label: "Thermal index, weak → strong",
    classOrder: [
      "meteo-gram-ti-weak",
      "meteo-gram-ti-fair",
      "meteo-gram-ti-good",
      "meteo-gram-ti-strong",
    ],
  },
  {
    key: "windShear",
    label: "Wind shear, light → strong",
    classOrder: ["meteo-gram-shear-light", "meteo-gram-shear-moderate", "meteo-gram-shear-strong"],
  },
  {
    key: "relativeHumidity",
    label: "Humidity, 60 → 95%",
    classOrder: ["meteo-gram-rh-60", "meteo-gram-rh-80", "meteo-gram-rh-95"],
  },
  {
    key: "verticalVelocity",
    label: "Vertical motion, sink → lift",
    classOrder: [
      "meteo-gram-omega-sink-strong",
      "meteo-gram-omega-sink",
      "meteo-gram-omega-lift",
      "meteo-gram-omega-lift-strong",
    ],
  },
];

const STABILITY_GROUPS: ReadonlyArray<KeyStabilityGroup> = [
  { id: "stab-group-unstable", label: "Unstable", span: 2 },
  {
    id: "stab-group-conditional",
    label: "Conditional instability",
    shortLabel: "Conditional",
    span: 3,
  },
  { id: "stab-group-stable", label: "Stable", span: 1 },
  { id: "stab-group-inverted", label: "Inverted", span: 2 },
];

function lastClassToken(className: string): string {
  const tokens = className.trim().split(/\s+/);
  return tokens[tokens.length - 1];
}

function plainWords(className: string): string {
  const words = className.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Derives the key facts for exactly what `scene` drew. */
export function buildKeySpec(scene: MeteogramScene, options: KeySpecOptions = {}): KeySpec {
  const labels = options.labels ?? {};
  const drawn = new Map<string, SeriesElement>();
  for (const entry of scene.series) {
    const id = lastClassToken(entry.className);
    if (!drawn.has(id)) drawn.set(id, entry);
  }
  const series: KeySeriesEntry[] = [];
  for (const { id, label } of KEY_SERIES_ORDER) {
    const entry = drawn.get(id);
    if (!entry) continue;
    const defaultLabel =
      id === "meteo-gram-isotherm-freezing" && scene.units?.temperature === "F" ? "32 °F" : label;
    series.push({
      key: entry.key,
      id,
      label: labels[id] ?? defaultLabel,
      className: entry.className,
      dash: entry.dash,
      strokeWidth: entry.strokeWidth,
    });
  }
  for (const { key, id, label } of SELF_LABELED_ORDER) {
    if (!options.selfLabeled?.includes(key)) continue;
    const entry = drawn.get(id);
    if (!entry) continue;
    series.push({
      key: entry.key,
      id,
      label: labels[id] ?? label,
      className: entry.className,
      dash: entry.dash,
      strokeWidth: entry.strokeWidth,
    });
  }

  const ramps: KeyRampEntry[] = [];
  for (const { key, label, classOrder } of KEY_RAMP_ORDER) {
    const drawnClasses = new Set(
      scene.fields
        .filter((field) => field.key === key)
        .flatMap((field) => field.paths.map((path) => path.className)),
    );
    const classes = classOrder.filter((className) => drawnClasses.has(className));
    if (classes.length === 0) continue;
    const id = `ramp-${key}`;
    ramps.push({ key, id, label: labels[id] ?? label, classes });
  }

  const hasDenseCloud = scene.fields.some(
    (field) =>
      field.key === "clouds" &&
      field.paths.some((path) => path.className === "meteo-gram-cloud-dense"),
  );
  const hasStability = scene.fields.some((field) => field.key === "stability");
  const hasBand = scene.series.some((entry) => entry.bandPath !== null);
  const hasSmokeHaze = scene.strips.some(
    (strip) =>
      (strip.key === "smoke" || strip.key === "observedAot") &&
      (strip.cells ?? []).some((cell) => cell !== null),
  );
  const hasMeasuredDimming = scene.strips.some(
    (strip) =>
      strip.key === "observedIrradiance" && (strip.cells ?? []).some((cell) => cell !== null),
  );

  return {
    series,
    ramps,
    hatch: hasDenseCloud
      ? { id: "meteo-gram-cloud-dense", label: labels["meteo-gram-cloud-dense"] ?? "Condensation" }
      : null,
    stability: hasStability
      ? {
          title: labels["stability-title"] ?? "Lapse rate",
          classes: STABILITY_CLASSES.map((entry) => ({
            className: entry.className,
            maxLapse: entry.maxLapse,
            label: labels[`meteo-gram-stab-${entry.className}`] ?? plainWords(entry.className),
          })),
          groups: STABILITY_GROUPS.map((group) => ({
            ...group,
            label: labels[group.id] ?? group.label,
            ...(labels[group.id] !== undefined ? { shortLabel: undefined } : {}),
          })),
        }
      : null,
    band: hasBand ? { id: "band", label: labels["band"] ?? "p25–p75 ensemble spread" } : null,
    smokeHaze: hasSmokeHaze
      ? {
          id: "meteo-gram-smoke-cell",
          label: labels["meteo-gram-smoke-cell"] ?? "Smoke haze (darker with higher optical depth)",
        }
      : null,
    smokeAdjusted: scene.smokeAdjustment
      ? {
          id: "smoke-adjusted",
          label:
            labels["smoke-adjusted"] ??
            `Smoke-adjusted w* and lift — ${scene.smokeAdjustment.smokeModel} ${scene.smokeAdjustment.smokeRun}`,
        }
      : null,
    measuredDimming: hasMeasuredDimming
      ? {
          id: "meteo-gram-dim-cell",
          label:
            labels["meteo-gram-dim-cell"] ??
            "Measured dimming (darker where observed sunlight falls below clear-sky)",
        }
      : null,
    windWindow:
      scene.windWindow && scene.windWindow.marks.length > 0
        ? {
            id: "meteo-gram-wind-window",
            label:
              labels["meteo-gram-wind-window"] ?? "Surface wind in (filled) / out of launch window",
          }
        : null,
    stationObservation:
      scene.stationOverlay && scene.stationOverlay.marks.length > 0
        ? {
            id: "meteo-gram-station",
            label: labels["meteo-gram-station"] ?? "Station observation",
          }
        : null,
  };
}

export type KeyLayoutItem =
  | { kind: "series"; label: string; className: string; dash: string | null }
  | { kind: "hatch"; label: string }
  | { kind: "band"; label: string }
  | { kind: "smokeHaze"; label: string }
  | { kind: "measuredDimming"; label: string }
  | { kind: "windWindow"; label: string }
  | { kind: "stationObservation"; label: string }
  | { kind: "note"; label: string }
  | { kind: "ramp"; label: string; classes: ReadonlyArray<string> };

export interface KeyLayoutRow {
  startX: number;
  swatchY: number;
  items: ReadonlyArray<{
    item: KeyLayoutItem;
    x: number;
    swatchWidth: number;
    labelX: number;
  }>;
}

export interface KeyLayoutStability {
  title: string;
  titleX: number;
  titleY: number;
  barX: number;
  barTop: number;
  barHeight: number;
  cellW: number;
  classes: ReadonlyArray<{ className: string; label: string; maxLapse: number; x: number }>;
  boundaries: ReadonlyArray<{ x: number; label: string }>;
  groups: ReadonlyArray<{ x: number; label: string }>;
}

export interface KeyLayout {
  width: number;
  height: number;
  ariaLabel: string;
  hasHatch: boolean;
  swatchStroke: number;
  chipWidth: number;
  chipHeight: number;
  rampCellWidth: number;
  rows: ReadonlyArray<KeyLayoutRow>;
  stability: KeyLayoutStability | null;
}

const KEY_PAD = 12;
const KEY_LABEL_CHAR_PX = 5.8;
const KEY_TITLE_CHAR_PX = 6.8;
const KEY_GROUP_CHAR_PX = 5.5;
const KEY_SWATCH_W = 26;
const KEY_CHIP_W = 24;
const KEY_CHIP_H = 9;
const KEY_RAMP_CELL_W = 9;
const KEY_SWATCH_STROKE = 2;
const KEY_LABEL_GAP = 6;
const KEY_ENTRY_GAP = 18;
const KEY_ROW_H = 26;
const KEY_TITLE_GAP = 10;
const KEY_MIN_CELL_W = 40;
const KEY_BAR_H = 22;

/**
 * Pure geometry layout for a `KeySpec`, shared across the string SVG
 * serializer, React `<MeteogramKey />`, and custom-element key DOM builder.
 */
export function layoutKeySpec(spec: KeySpec, options: { maxWidthPx?: number } = {}): KeyLayout {
  const items: KeyLayoutItem[] = [
    ...spec.series.map((entry) => ({
      kind: "series" as const,
      label: entry.label,
      className: entry.className,
      dash: entry.dash,
    })),
    ...(spec.hatch ? [{ kind: "hatch" as const, label: spec.hatch.label }] : []),
    ...(spec.band ? [{ kind: "band" as const, label: spec.band.label }] : []),
    ...(spec.smokeHaze ? [{ kind: "smokeHaze" as const, label: spec.smokeHaze.label }] : []),
    ...(spec.measuredDimming
      ? [{ kind: "measuredDimming" as const, label: spec.measuredDimming.label }]
      : []),
    ...(spec.windWindow ? [{ kind: "windWindow" as const, label: spec.windWindow.label }] : []),
    ...(spec.stationObservation
      ? [{ kind: "stationObservation" as const, label: spec.stationObservation.label }]
      : []),
    ...spec.ramps.map((entry) => ({
      kind: "ramp" as const,
      label: entry.label,
      classes: entry.classes,
    })),
    ...(spec.smokeAdjusted ? [{ kind: "note" as const, label: spec.smokeAdjusted.label }] : []),
  ];

  const itemSwatchWidth = (item: KeyLayoutItem) =>
    item.kind === "series"
      ? KEY_SWATCH_W
      : item.kind === "ramp"
        ? item.classes.length * KEY_RAMP_CELL_W
        : item.kind === "note"
          ? 0
          : KEY_CHIP_W;
  const itemGap = (item: KeyLayoutItem) => (itemSwatchWidth(item) > 0 ? KEY_LABEL_GAP : 0);
  const itemWidth = (item: KeyLayoutItem) =>
    itemSwatchWidth(item) + itemGap(item) + Math.ceil(item.label.length * KEY_LABEL_CHAR_PX);
  const measureRow = (row: ReadonlyArray<KeyLayoutItem>) =>
    row.reduce((sum, item) => sum + itemWidth(item), 0) +
    KEY_ENTRY_GAP * Math.max(row.length - 1, 0);

  const fitItemToBudget = (item: KeyLayoutItem, budget: number): KeyLayoutItem => {
    const prefixW = itemSwatchWidth(item) + itemGap(item);
    const availPx = Math.max(KEY_LABEL_CHAR_PX * 2, budget - prefixW);
    const maxChars = Math.max(2, Math.floor(availPx / KEY_LABEL_CHAR_PX));
    if (item.label.length <= maxChars) return item;
    return { ...item, label: `${item.label.slice(0, maxChars - 1).trimEnd()}…` };
  };

  const wrappedRows: KeyLayoutItem[][] = [];
  if (options.maxWidthPx !== undefined && options.maxWidthPx > 0 && items.length > 0) {
    const innerBudget = Math.max(1, options.maxWidthPx - 2 * KEY_PAD);
    let current: KeyLayoutItem[] = [];
    let currentWidth = 0;
    for (const rawItem of items) {
      const item = fitItemToBudget(rawItem, innerBudget);
      const w = itemWidth(item);
      if (current.length > 0 && currentWidth + KEY_ENTRY_GAP + w > innerBudget) {
        wrappedRows.push(current);
        current = [item];
        currentWidth = w;
      } else {
        currentWidth = current.length === 0 ? w : currentWidth + KEY_ENTRY_GAP + w;
        current.push(item);
      }
    }
    if (current.length > 0) wrappedRows.push(current);
  } else if (items.length > 0) {
    wrappedRows.push(items);
  }

  const maxRowWidth = wrappedRows.reduce((max, row) => Math.max(max, measureRow(row)), 0);
  const title = spec.stability?.title ?? "";
  const titleWidth = spec.stability
    ? Math.ceil(title.length * KEY_TITLE_CHAR_PX) + KEY_TITLE_GAP
    : 0;
  const minStabilityWidth = spec.stability
    ? options.maxWidthPx !== undefined && options.maxWidthPx > 0
      ? Math.min(
          Math.max(1, options.maxWidthPx - 2 * KEY_PAD),
          titleWidth + KEY_MIN_CELL_W * spec.stability.classes.length,
        )
      : titleWidth + KEY_MIN_CELL_W * spec.stability.classes.length
    : 0;
  const width =
    options.maxWidthPx !== undefined && options.maxWidthPx > 0
      ? Math.max(options.maxWidthPx, maxRowWidth + 2 * KEY_PAD)
      : Math.max(maxRowWidth, minStabilityWidth) + 2 * KEY_PAD;
  const rowBottom = wrappedRows.length > 0 ? 6 + wrappedRows.length * KEY_ROW_H : 6;
  const stackStabilityTitle = Boolean(
    spec.stability &&
    options.maxWidthPx !== undefined &&
    options.maxWidthPx > 0 &&
    (width - 2 * KEY_PAD - titleWidth) / spec.stability.classes.length < KEY_MIN_CELL_W,
  );
  const barTop = stackStabilityTitle ? rowBottom + 28 : rowBottom + 14;
  const height = spec.stability ? barTop + KEY_BAR_H + 10 : rowBottom + 6;

  const rows: KeyLayoutRow[] = wrappedRows.map((row, rowIndex) => {
    const thisRowWidth = measureRow(row);
    const startX = options.maxWidthPx !== undefined ? KEY_PAD : (width - thisRowWidth) / 2;
    const swatchY = 6 + rowIndex * KEY_ROW_H + KEY_ROW_H / 2;
    let cursor = startX;
    const placed = row.map((item) => {
      const swatchW = itemSwatchWidth(item);
      const gap = swatchW > 0 ? KEY_LABEL_GAP : 0;
      const x = cursor;
      const labelX = x + swatchW + gap;
      cursor = labelX + Math.ceil(item.label.length * KEY_LABEL_CHAR_PX) + KEY_ENTRY_GAP;
      return { item, x, swatchWidth: swatchW, labelX };
    });
    return { startX, swatchY, items: placed };
  });

  let stability: KeyLayoutStability | null = null;
  if (spec.stability) {
    const barX = stackStabilityTitle ? KEY_PAD : KEY_PAD + titleWidth;
    const titleY = stackStabilityTitle ? rowBottom + 10 : barTop + KEY_BAR_H / 2 + 3;
    const cellW =
      (width - 2 * KEY_PAD - (stackStabilityTitle ? 0 : titleWidth)) /
      spec.stability.classes.length;
    const classes = spec.stability.classes.map((entry, index) => ({
      className: entry.className,
      label: entry.label,
      maxLapse: entry.maxLapse,
      x: barX + index * cellW,
    }));
    const boundaries = spec.stability.classes.slice(0, -1).map((entry, index) => ({
      x: barX + (index + 1) * cellW,
      label: String(entry.maxLapse),
    }));
    let offset = 0;
    const groups = spec.stability.groups.map((group) => {
      const maxPx = group.span * cellW - 4;
      const candidate =
        group.label.length * KEY_GROUP_CHAR_PX <= maxPx
          ? group.label
          : group.shortLabel && group.shortLabel.length * KEY_GROUP_CHAR_PX <= maxPx
            ? group.shortLabel
            : (group.shortLabel ?? group.label);
      const label =
        candidate.length * KEY_GROUP_CHAR_PX <= maxPx
          ? candidate
          : `${candidate.slice(0, Math.max(1, Math.floor(maxPx / KEY_GROUP_CHAR_PX) - 1))}…`;
      const x = barX + (offset + group.span / 2) * cellW;
      offset += group.span;
      return { x, label };
    });
    stability = {
      title,
      titleX: KEY_PAD,
      titleY,
      barX,
      barTop,
      barHeight: KEY_BAR_H,
      cellW,
      classes,
      boundaries,
      groups,
    };
  }

  const lineItems = items.filter((item) => item.kind !== "ramp");
  const ariaParts = [
    lineItems.length > 0
      ? `line styles for ${lineItems.map((item) => item.label).join(", ")}`
      : null,
    spec.ramps.length > 0
      ? `shading ramps for ${spec.ramps.map((ramp) => ramp.label).join("; ")}`
      : null,
    spec.stability ? "lapse-rate stability ramp" : null,
  ].filter((part): part is string => part !== null);

  return {
    width,
    height,
    ariaLabel: `Meteogram key: ${ariaParts.join("; ") || "empty"}.`,
    hasHatch: spec.hatch !== null,
    swatchStroke: KEY_SWATCH_STROKE,
    chipWidth: KEY_CHIP_W,
    chipHeight: KEY_CHIP_H,
    rampCellWidth: KEY_RAMP_CELL_W,
    rows,
    stability,
  };
}
