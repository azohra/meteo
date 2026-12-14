"use client";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import type {
  ModelCapabilities,
  ObservationDocument,
  SiteForecast,
  SmokeDocument,
} from "../../contract.js";
import type { ObservedStationSeries } from "../../observations.js";
import {
  activeSelection,
  activeValidAt,
  clearPin,
  createMeteogramSelectionState,
  pointerLeave,
  pointerMove,
  pointerPin,
  reconcileSelection,
  selectValidAt as selectValidAtState,
  stepHour,
  stepLevel,
  type MeteogramSelectionState,
} from "../../client/selection.js";
import {
  DEFAULT_OVERLAYS,
  clientPointToScene,
  cursorReading,
  layoutMeteogramScene,
  prepareMeteogramData,
  resolveSelection,
  xForHour,
  yForAltitude,
  type CursorReading,
  type KeySpecOptions,
  type LaunchWindowArc,
  type MeteogramOptions,
  type OverlayName,
} from "../../scene/index.js";
import {
  formatAltitude,
  formatSpeed,
  formatTemperature,
  resolveDisplayUnits,
  speedUnitLabel,
  type DisplayUnits,
  type ResolvedDisplayUnits,
  type SpeedUnit,
} from "../../units.js";
import { useBriefingContext } from "../BriefingProvider.js";
import { compassDirection, formatLocalTime } from "../lib/format.js";
import { MeteogramSvg } from "../lib/svg-views.js";
import { useMeasuredWidth } from "../lib/use-measured-width.js";
import { MeteogramKey } from "./MeteogramKey.js";

export interface MeteogramSelectionEvent {
  validAt: string;
  hourIndex: number;
  altitudeM: number | null;
  pinned: boolean;
  reading: CursorReading | null;
}

export interface MeteogramProps {
  profile?: SiteForecast | null;
  timeZone?: string;
  dateKey?: string | null;
  /** When `dateKey` is used without explicit `hours`, include midnight–06:00 and late-evening hours instead of the daylight display window. Default false. */
  includeNightHours?: boolean;
  hours?: MeteogramOptions["hours"];
  hourIndices?: readonly number[];
  launch?: { name?: string; elevationM: number } | null;
  launchWindows?: ReadonlyArray<LaunchWindowArc>;
  smoke?: SmokeDocument | null;
  smokeAdjusted?: boolean;
  observations?: ObservationDocument | null;
  aotObservations?: ObservationDocument | null;
  stationObservations?: ObservedStationSeries | null;
  capabilities?: ModelCapabilities;
  overlays?: Partial<Record<OverlayName, boolean>>;
  units?: DisplayUnits;
  /** Called whenever display units are changed from the toolbar controls. */
  onUnitsChange?: (units: ResolvedDisplayUnits) => void;
  widthPx?: number;
  plotHeightPx?: number;
  /** Target total SVG height in px; solves plot height from strip and label chrome and wins over `plotHeightPx`. */
  svgHeightPx?: number;
  hourLabel?: MeteogramOptions["hourLabel"];
  /** Marker trains along the derived-height lines (e.g. `{ cloudBase: 2, usableLiftTop: 2 }`). */
  markerStride?: MeteogramOptions["markerStride"];
  /** Display-label overrides per strip key (e.g. `{ thermalStrength: "LIFT" }`). */
  stripLabels?: MeteogramOptions["stripLabels"];
  /** Show unit + overlay toggle toolbar above the chart. Default true. */
  showControls?: boolean;
  /** Show live readout inspector bar. Default true. */
  showReadout?: boolean;
  /** Show the matching `<MeteogramKey />` legend below the chart. Default false. */
  showKey?: boolean;
  /** Optional `buildKeySpec` options forwarded when `showKey` is true. */
  keyOptions?: KeySpecOptions;
  /** Include the embedded SVG `<style>` block (default true). */
  includeStylesheet?: boolean;
  onSelect?: (event: MeteogramSelectionEvent) => void;
  className?: string;
}

const SPEED_CYCLE: readonly SpeedUnit[] = ["kmh", "kt", "mph", "mps"];

const TOGGLEABLE_OVERLAYS: ReadonlyArray<{ key: OverlayName; label: string }> = [
  { key: "thermalIndex", label: "Thermal index" },
  { key: "windShear", label: "Wind shear" },
  { key: "relativeHumidity", label: "Humidity" },
  { key: "dewPoint", label: "Dew point" },
];

export function Meteogram(props: MeteogramProps) {
  const ctx = useBriefingContext();
  const profile = props.profile !== undefined ? props.profile : (ctx?.profile ?? null);
  const timeZone = props.timeZone ?? ctx?.timeZone ?? profile?.site.timeZone ?? "UTC";
  const dateKey = props.dateKey !== undefined ? props.dateKey : (ctx?.selectedDay ?? null);
  const launch = props.launch !== undefined ? props.launch : (ctx?.launch ?? null);
  const launchWindows = props.launchWindows ?? ctx?.launchWindows;
  const smoke = props.smoke !== undefined ? props.smoke : (ctx?.smoke ?? null);
  const observations =
    props.observations !== undefined ? props.observations : (ctx?.observations ?? null);
  const aotObservations =
    props.aotObservations !== undefined ? props.aotObservations : (ctx?.aotObservations ?? null);
  const stationObservations =
    props.stationObservations !== undefined
      ? props.stationObservations
      : (ctx?.stationObservations ?? null);

  const [localUnits, setLocalUnits] = useState<ResolvedDisplayUnits>(() =>
    resolveDisplayUnits(props.units),
  );
  const resolvedUnits: ResolvedDisplayUnits = useMemo(() => {
    if (props.units) return resolveDisplayUnits(props.units, ctx?.units);
    if (ctx) return ctx.units;
    return localUnits;
  }, [props.units, ctx, localUnits]);

  const updateUnits = useCallback(
    (patch: DisplayUnits) => {
      const updated = resolveDisplayUnits(patch, resolvedUnits);
      if (ctx && !props.units) {
        ctx.setUnits(updated);
      } else {
        setLocalUnits(updated);
      }
      props.onUnitsChange?.(updated);
    },
    [ctx, props.units, props.onUnitsChange, resolvedUnits],
  );

  const [overlayToggles, setOverlayToggles] = useState<Partial<Record<OverlayName, boolean>>>({});
  const mergedOverlays = useMemo<Partial<Record<OverlayName, boolean>>>(
    () => ({ ...props.overlays, ...overlayToggles }),
    [props.overlays, overlayToggles],
  );

  const toggleOverlay = useCallback(
    (key: OverlayName) => {
      setOverlayToggles((prev) => {
        const current = prev[key] ?? props.overlays?.[key] ?? DEFAULT_OVERLAYS[key];
        return { ...prev, [key]: !current };
      });
    },
    [props.overlays],
  );

  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const widthPx = useMeasuredWidth(wrapRef, {
    fallbackWidth: 720,
    fixedWidth: props.widthPx,
    enabled: profile !== null,
  });
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const idPrefix = `meteo-gram-${reactId}`;

  const hoursOption = useMemo(() => {
    if (props.hours !== undefined) return props.hours;
    if (dateKey !== null) {
      return { timeZone, dateKey, includeNightHours: props.includeNightHours };
    }
    return undefined;
  }, [props.hours, dateKey, timeZone, props.includeNightHours]);

  const dataModel = useMemo(() => {
    if (!profile) return null;
    return prepareMeteogramData(profile, {
      timeZone,
      hourIndices: props.hourIndices,
      hours: hoursOption,
      overlays: mergedOverlays,
      launch,
      launchWindows,
      smoke,
      smokeAdjusted: props.smokeAdjusted,
      observations,
      aotObservations,
      stationObservations,
      capabilities: props.capabilities,
      units: resolvedUnits,
    });
  }, [
    profile,
    timeZone,
    props.hourIndices,
    hoursOption,
    mergedOverlays,
    launch,
    launchWindows,
    smoke,
    props.smokeAdjusted,
    observations,
    aotObservations,
    stationObservations,
    props.capabilities,
    resolvedUnits,
  ]);

  const baseScene = useMemo(() => {
    if (!dataModel) return null;
    return layoutMeteogramScene(dataModel, {
      widthPx,
      minColumnWidthPx: 28,
      maxColumnWidthPx: 68,
      plotHeightPx: props.plotHeightPx,
      svgHeightPx: props.svgHeightPx,
      hourLabel: props.hourLabel,
      markerStride: props.markerStride,
      stripLabels: props.stripLabels,
    });
  }, [
    dataModel,
    widthPx,
    props.plotHeightPx,
    props.svgHeightPx,
    props.hourLabel,
    props.markerStride,
    props.stripLabels,
  ]);

  const [selState, setSelState] = useState<MeteogramSelectionState>(() =>
    createMeteogramSelectionState({ validAt: ctx?.selectedValidAt ?? null }),
  );
  const selStateRef = useRef<MeteogramSelectionState>(selState);
  const prevDateKeyRef = useRef<string | null>(dateKey);

  // Reset local selection when switching days so stale pins do not carry onto another day.
  useEffect(() => {
    if (prevDateKeyRef.current !== null && dateKey !== prevDateKeyRef.current) {
      const reset = createMeteogramSelectionState({ validAt: ctx?.selectedValidAt ?? null });
      selStateRef.current = reset;
      setSelState(reset);
    }
    prevDateKeyRef.current = dateKey;
  }, [dateKey, ctx?.selectedValidAt]);

  // Sync inbound validAt changes from provider (e.g. external control)
  useEffect(() => {
    if (!baseScene || !ctx?.selectedValidAt) return;
    const prev = selStateRef.current;
    if (prev.validAt === ctx.selectedValidAt) return;
    const next = selectValidAtState(prev, baseScene, ctx.selectedValidAt);
    if (next !== prev) {
      selStateRef.current = next;
      setSelState(next);
    }
  }, [baseScene, ctx?.selectedValidAt]);

  // Reconcile pin across day/model changes
  useEffect(() => {
    if (!baseScene) return;
    const prev = selStateRef.current;
    const next = reconcileSelection(prev, baseScene);
    if (next !== prev) {
      selStateRef.current = next;
      setSelState(next);
    }
  }, [baseScene]);

  const activeSel = activeSelection(selState);
  const resolvedSel = useMemo(() => {
    if (!baseScene || !activeSel) return null;
    return resolveSelection(baseScene, activeSel);
  }, [baseScene, activeSel]);

  const currentReading = useMemo<CursorReading | null>(() => {
    if (!baseScene || !resolvedSel) return null;
    const altM = resolvedSel.barb?.altitudeM ?? activeSel?.altitudeM ?? baseScene.scales.floorM;
    return cursorReading(
      baseScene,
      xForHour(baseScene, resolvedSel.hourIndex),
      yForAltitude(baseScene, altM),
    );
  }, [baseScene, resolvedSel, activeSel]);

  const notifySelection = useCallback(
    (next: MeteogramSelectionState, pinned: boolean) => {
      if (!baseScene) return;
      const sel = activeSelection(next);
      const validAt = activeValidAt(next, baseScene);
      if (validAt && ctx && ctx.selectedValidAt !== validAt) {
        ctx.selectValidAt(validAt);
      }
      if (validAt && props.onSelect && sel) {
        const altM = sel.altitudeM ?? baseScene.scales.floorM;
        const reading = cursorReading(
          baseScene,
          xForHour(baseScene, sel.hourIndex),
          yForAltitude(baseScene, altM),
        );
        props.onSelect({
          validAt,
          hourIndex: sel.hourIndex,
          altitudeM: sel.altitudeM,
          pinned,
          reading,
        });
      }
    },
    [baseScene, ctx, props.onSelect],
  );

  const handlePointerMove = useCallback(
    (event: PointerEvent<SVGSVGElement>) => {
      if (!baseScene || !svgRef.current) return;
      const pt = clientPointToScene(
        baseScene,
        svgRef.current.getBoundingClientRect(),
        event.clientX,
        event.clientY,
      );
      if (!pt) return;
      const prev = selStateRef.current;
      const next = pointerMove(prev, baseScene, pt.x, pt.y);
      if (next !== prev) {
        selStateRef.current = next;
        setSelState(next);
        notifySelection(next, prev.pin !== null);
      }
    },
    [baseScene, notifySelection],
  );

  const handlePointerLeave = useCallback(() => {
    const prev = selStateRef.current;
    const next = pointerLeave(prev);
    if (next !== prev) {
      selStateRef.current = next;
      setSelState(next);
    }
  }, []);

  const handleClick = useCallback(
    (event: MouseEvent<SVGSVGElement>) => {
      if (!baseScene || !svgRef.current) return;
      const pt = clientPointToScene(
        baseScene,
        svgRef.current.getBoundingClientRect(),
        event.clientX,
        event.clientY,
      );
      if (!pt) return;
      const prev = selStateRef.current;
      const next = pointerPin(prev, baseScene, pt.x, pt.y);
      selStateRef.current = next;
      setSelState(next);
      notifySelection(next, next.pin !== null);
    },
    [baseScene, notifySelection],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (!baseScene) return;
      const prev = selStateRef.current;
      let next: MeteogramSelectionState | null = null;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        next = stepHour(prev, baseScene, -1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        next = stepHour(prev, baseScene, 1);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        next = stepLevel(prev, baseScene, 1);
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        next = stepLevel(prev, baseScene, -1);
      } else if (event.key === "Escape") {
        event.preventDefault();
        const cleared = clearPin(prev);
        if (cleared !== prev) {
          selStateRef.current = cleared;
          setSelState(cleared);
        }
        return;
      }
      if (next !== null) {
        selStateRef.current = next;
        setSelState(next);
        notifySelection(next, true);
      }
    },
    [baseScene, notifySelection],
  );

  if (!profile || !dataModel || !baseScene) {
    return (
      <div className={`meteo-briefing-empty ${props.className ?? ""}`.trim()} role="note">
        No forecast profile loaded for Meteogram.
      </div>
    );
  }

  const showControls = props.showControls !== false;
  const showReadout = props.showReadout !== false;
  const stationAvailable = dataModel.hasStationObservationsInWindow;
  const stationEnabled = mergedOverlays.stationObservations ?? DEFAULT_OVERLAYS.stationObservations;
  const isPinned = selState.pin !== null && selState.hover === null;

  return (
    <div className={`meteo-briefing-meteogram meteo-briefing-card ${props.className ?? ""}`.trim()}>
      {showControls && (
        <div className="meteo-briefing-toolbar" role="toolbar" aria-label="Meteogram controls">
          <div className="meteo-briefing-group" role="group" aria-label="Overlays">
            {TOGGLEABLE_OVERLAYS.map(({ key, label }) => {
              const active = Boolean(mergedOverlays[key]);
              return (
                <button
                  key={key}
                  type="button"
                  className="meteo-briefing-pill"
                  aria-pressed={active}
                  onClick={() => toggleOverlay(key)}
                >
                  {label}
                </button>
              );
            })}
            {stationAvailable && (
              <button
                type="button"
                className="meteo-briefing-pill"
                aria-pressed={stationEnabled}
                onClick={() => toggleOverlay("stationObservations")}
              >
                Live station
              </button>
            )}
          </div>
          <div className="meteo-briefing-group" role="group" aria-label="Display units">
            <button
              type="button"
              className="meteo-briefing-pill"
              aria-label={`Speed unit: ${speedUnitLabel(resolvedUnits.speed)}`}
              onClick={() => {
                const nextIdx = (SPEED_CYCLE.indexOf(resolvedUnits.speed) + 1) % SPEED_CYCLE.length;
                updateUnits({ speed: SPEED_CYCLE[nextIdx] });
              }}
            >
              {speedUnitLabel(resolvedUnits.speed)}
            </button>
            <button
              type="button"
              className="meteo-briefing-pill"
              aria-label={`Altitude unit: ${resolvedUnits.altitude}`}
              onClick={() => updateUnits({ altitude: resolvedUnits.altitude === "m" ? "ft" : "m" })}
            >
              {resolvedUnits.altitude}
            </button>
            <button
              type="button"
              className="meteo-briefing-pill"
              aria-label={`Temperature unit: °${resolvedUnits.temperature}`}
              onClick={() =>
                updateUnits({ temperature: resolvedUnits.temperature === "C" ? "F" : "C" })
              }
            >
              {`°${resolvedUnits.temperature}`}
            </button>
          </div>
        </div>
      )}

      {showReadout && (
        <output
          className="meteo-briefing-readout"
          aria-live={selState.hover !== null ? "off" : "polite"}
          aria-label="Meteogram cursor readout"
        >
          {currentReading ? (
            <>
              {isPinned && <span className="meteo-briefing-readout-pin">Pinned</span>}
              <strong>{formatLocalTime(currentReading.validAt, timeZone)}</strong>
              <span className="meteo-briefing-readout-item">
                <span className="meteo-briefing-readout-label">Alt</span>
                <span className="meteo-briefing-readout-value">
                  {formatAltitude(currentReading.altitudeM, resolvedUnits.altitude)}
                </span>
              </span>
              {currentReading.windSpeedMps !== null && currentReading.windDirectionDeg !== null && (
                <span className="meteo-briefing-readout-item">
                  <span className="meteo-briefing-readout-label">Wind</span>
                  <span className="meteo-briefing-readout-value">
                    {`${compassDirection(currentReading.windDirectionDeg)} ${Math.round(currentReading.windDirectionDeg)}° · ${formatSpeed(currentReading.windSpeedMps, resolvedUnits.speed)}`}
                  </span>
                </span>
              )}
              {currentReading.temperatureC !== null && (
                <span className="meteo-briefing-readout-item">
                  <span className="meteo-briefing-readout-label">T</span>
                  <span className="meteo-briefing-readout-value">
                    {formatTemperature(currentReading.temperatureC, resolvedUnits.temperature)}
                  </span>
                </span>
              )}
              {currentReading.dewPointC !== null && (
                <span className="meteo-briefing-readout-item">
                  <span className="meteo-briefing-readout-label">Td</span>
                  <span className="meteo-briefing-readout-value">
                    {formatTemperature(currentReading.dewPointC, resolvedUnits.temperature)}
                  </span>
                </span>
              )}
              {currentReading.stabilityClassName !== null && (
                <span className="meteo-briefing-readout-item">
                  <span className="meteo-briefing-readout-label">Air</span>
                  <span className="meteo-briefing-readout-value">
                    {currentReading.stabilityClassName.replaceAll("-", " ")}
                  </span>
                </span>
              )}
              {currentReading.observedWindSpeedMps !== null && (
                <span className="meteo-briefing-readout-item">
                  <span className="meteo-briefing-readout-label">Obs</span>
                  <span className="meteo-briefing-readout-value">
                    {formatSpeed(currentReading.observedWindSpeedMps, resolvedUnits.speed)}
                  </span>
                </span>
              )}
            </>
          ) : (
            <span>
              Move pointer or use arrow keys to inspect hours and altitudes; click to pin.
            </span>
          )}
        </output>
      )}

      <div
        ref={wrapRef}
        className="meteo-briefing-stage"
        tabIndex={0}
        role="application"
        aria-label={`Interactive Meteogram for ${profile.site.name}. Use Left and Right arrows to change hour, Up and Down arrows to step wind levels, Escape to unpin.`}
        onKeyDown={handleKeyDown}
      >
        <MeteogramSvg
          scene={baseScene}
          selection={resolvedSel}
          idPrefix={idPrefix}
          includeStylesheet={props.includeStylesheet}
          svgRef={svgRef}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          onClick={handleClick}
        />
      </div>

      {props.showKey && (
        <MeteogramKey
          scene={baseScene}
          keyOptions={props.keyOptions}
          maxWidthPx={widthPx}
          includeStylesheet={props.includeStylesheet}
        />
      )}
    </div>
  );
}
