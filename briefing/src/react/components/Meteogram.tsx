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
  BRIEFING_STRINGS,
  briefingEmptyMessage,
  briefingEmptyRole,
  meteogramStageAriaLabel,
} from "../../strings.js";
import {
  compassDirection,
  formatAltitude,
  formatSpeed,
  formatTemperature,
  resolveDisplayUnits,
  speedUnitLabel,
  type DisplayUnits,
  type ResolvedDisplayUnits,
  type SpeedUnit,
} from "../../units.js";
import { responsiveMeteogramPlotHeight } from "../../responsive.js";
import { useBriefingDataContext, useBriefingSelectionContext } from "../BriefingContext.js";
import { formatLocalTime } from "../lib/format.js";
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
  const dataCtx = useBriefingDataContext();
  const selectionCtx = useBriefingSelectionContext();
  const profile = props.profile !== undefined ? props.profile : (dataCtx?.profile ?? null);
  const timeZone = props.timeZone ?? dataCtx?.timeZone ?? profile?.site.timeZone ?? "UTC";
  const dateKey = props.dateKey !== undefined ? props.dateKey : (dataCtx?.selectedDay ?? null);
  const launch = props.launch !== undefined ? props.launch : (dataCtx?.launch ?? null);
  const launchWindows = props.launchWindows ?? dataCtx?.launchWindows;
  const smoke = props.smoke !== undefined ? props.smoke : (dataCtx?.smoke ?? null);
  const observations =
    props.observations !== undefined ? props.observations : (dataCtx?.observations ?? null);
  const aotObservations =
    props.aotObservations !== undefined
      ? props.aotObservations
      : (dataCtx?.aotObservations ?? null);
  const stationObservations =
    props.stationObservations !== undefined
      ? props.stationObservations
      : (dataCtx?.stationObservations ?? null);

  const hasUnitsProp = props.units !== undefined;
  const isControlledUnits = hasUnitsProp && props.onUnitsChange !== undefined;
  const propSpeed = props.units?.speed;
  const propAltitude = props.units?.altitude;
  const propTemperature = props.units?.temperature;
  const propPressure = props.units?.pressure;
  const propUnitsKey = `${propSpeed ?? ""}|${propAltitude ?? ""}|${propTemperature ?? ""}|${propPressure ?? ""}`;

  const [localUnits, setLocalUnits] = useState<DisplayUnits>({});
  const [trackedPropUnitsKey, setTrackedPropUnitsKey] = useState(propUnitsKey);
  if (propUnitsKey !== trackedPropUnitsKey) {
    setTrackedPropUnitsKey(propUnitsKey);
    if (Object.keys(localUnits).length > 0) {
      setLocalUnits({});
    }
  }

  const ctxUnits = dataCtx?.units;
  const resolvedUnits: ResolvedDisplayUnits = useMemo(() => {
    if (isControlledUnits) {
      return resolveDisplayUnits(
        {
          speed: propSpeed,
          altitude: propAltitude,
          temperature: propTemperature,
          pressure: propPressure,
        },
        ctxUnits,
      );
    }
    if (hasUnitsProp) {
      return resolveDisplayUnits(
        {
          speed: localUnits.speed ?? propSpeed,
          altitude: localUnits.altitude ?? propAltitude,
          temperature: localUnits.temperature ?? propTemperature,
          pressure: localUnits.pressure ?? propPressure,
        },
        ctxUnits,
      );
    }
    if (ctxUnits) return ctxUnits;
    return resolveDisplayUnits(localUnits);
  }, [
    isControlledUnits,
    hasUnitsProp,
    propSpeed,
    propAltitude,
    propTemperature,
    propPressure,
    ctxUnits,
    localUnits,
  ]);

  const updateUnits = useCallback(
    (patch: DisplayUnits) => {
      const updated = resolveDisplayUnits(patch, resolvedUnits);
      if (isControlledUnits) {
        props.onUnitsChange?.(updated);
        return;
      }
      if (dataCtx && !hasUnitsProp) {
        dataCtx.setUnits(updated);
      } else {
        setLocalUnits((prev) => ({ ...prev, ...patch }));
      }
      props.onUnitsChange?.(updated);
    },
    [dataCtx, hasUnitsProp, isControlledUnits, props.onUnitsChange, resolvedUnits],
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

  const effectivePlotHeightPx =
    props.plotHeightPx ??
    (props.svgHeightPx === undefined ? responsiveMeteogramPlotHeight(widthPx) : undefined);

  const baseScene = useMemo(() => {
    if (!dataModel) return null;
    return layoutMeteogramScene(dataModel, {
      widthPx,
      minColumnWidthPx: 28,
      plotHeightPx: effectivePlotHeightPx,
      svgHeightPx: props.svgHeightPx,
      hourLabel: props.hourLabel,
      markerStride: props.markerStride,
      stripLabels: props.stripLabels,
    });
  }, [
    dataModel,
    widthPx,
    effectivePlotHeightPx,
    props.svgHeightPx,
    props.hourLabel,
    props.markerStride,
    props.stripLabels,
  ]);

  const inboundValidAt = selectionCtx?.selectedValidAt ?? null;
  const [selState, setSelState] = useState<MeteogramSelectionState>(() =>
    createMeteogramSelectionState({ validAt: inboundValidAt }),
  );
  const selStateRef = useRef<MeteogramSelectionState>(selState);
  const prevDateKeyRef = useRef<string | null>(dateKey);
  const prevInboundValidAtRef = useRef<string | null | undefined>(selectionCtx?.selectedValidAt);

  // Reset local selection when switching days so stale pins do not carry onto another day.
  useEffect(() => {
    if (prevDateKeyRef.current !== null && dateKey !== prevDateKeyRef.current) {
      const reset = createMeteogramSelectionState({ validAt: inboundValidAt });
      selStateRef.current = reset;
      setSelState(reset);
    }
    prevDateKeyRef.current = dateKey;
  }, [dateKey, inboundValidAt]);

  // Sync inbound validAt changes from provider (including explicit clears to null).
  useEffect(() => {
    const prevInbound = prevInboundValidAtRef.current;
    prevInboundValidAtRef.current = selectionCtx?.selectedValidAt;
    if (!baseScene || !selectionCtx) return;
    const prev = selStateRef.current;
    if (inboundValidAt === null) {
      if (prevInbound != null && (prev.pin !== null || prev.validAt !== null)) {
        const cleared: MeteogramSelectionState = { hover: prev.hover, pin: null, validAt: null };
        selStateRef.current = cleared;
        setSelState(cleared);
      }
      return;
    }
    if (prev.validAt === inboundValidAt) return;
    const next = selectValidAtState(prev, baseScene, inboundValidAt);
    if (next !== prev) {
      selStateRef.current = next;
      setSelState(next);
    }
  }, [baseScene, selectionCtx, inboundValidAt]);

  // Reconcile pin across day/model changes.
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

  const syncContextValidAt = useCallback(
    (next: MeteogramSelectionState) => {
      if (!baseScene || !selectionCtx) return;
      const sel = activeSelection(next);
      const nextValidAt = sel ? (baseScene.hourValidAts[sel.hourIndex] ?? null) : null;
      if (selectionCtx.selectedValidAt !== nextValidAt) {
        selectionCtx.selectValidAt(nextValidAt);
      }
    },
    [baseScene, selectionCtx],
  );

  const notifySelection = useCallback(
    (next: MeteogramSelectionState, pinned: boolean) => {
      if (!baseScene) return;
      syncContextValidAt(next);
      const sel = activeSelection(next);
      const validAt = sel ? (baseScene.hourValidAts[sel.hourIndex] ?? null) : null;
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
    [baseScene, syncContextValidAt, props.onSelect],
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
    const next = pointerLeave(prev, baseScene ?? undefined);
    if (next !== prev) {
      selStateRef.current = next;
      setSelState(next);
      syncContextValidAt(next);
    }
  }, [baseScene, syncContextValidAt]);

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
          syncContextValidAt(cleared);
        }
        return;
      }
      if (next !== null) {
        selStateRef.current = next;
        setSelState(next);
        notifySelection(next, true);
      }
    },
    [baseScene, notifySelection, syncContextValidAt],
  );

  if (!profile || !dataModel || !baseScene) {
    return (
      <div
        className={`meteo-briefing-empty ${props.className ?? ""}`.trim()}
        role={briefingEmptyRole(dataCtx)}
      >
        {briefingEmptyMessage(dataCtx, BRIEFING_STRINGS.emptyMeteogram)}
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
              const active = Boolean(mergedOverlays[key] ?? DEFAULT_OVERLAYS[key]);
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
                {BRIEFING_STRINGS.liveStation}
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
              {isPinned && (
                <span className="meteo-briefing-readout-pin">{BRIEFING_STRINGS.pinned}</span>
              )}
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
            <span>{BRIEFING_STRINGS.meteogramHint}</span>
          )}
        </output>
      )}

      <div
        ref={wrapRef}
        className="meteo-briefing-stage"
        tabIndex={0}
        role="application"
        aria-label={meteogramStageAriaLabel(profile.site.name)}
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
