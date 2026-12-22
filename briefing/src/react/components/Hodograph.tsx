"use client";
import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import type { SiteForecast } from "../../contract.js";
import { defaultValidAtFor } from "../../client/selection.js";
import {
  buildHodographScene,
  hodographClientPointToScene,
  hodographHitTest,
  resolveHodographSelection,
} from "../../hodograph/scene/index.js";
import {
  BRIEFING_STRINGS,
  briefingEmptyMessage,
  briefingEmptyRole,
  hodographStageAriaLabel,
} from "../../strings.js";
import {
  compassDirection,
  formatAltitude,
  formatPressure,
  formatSpeed,
  resolveDisplayUnits,
  type DisplayUnits,
} from "../../units.js";
import { responsiveHodographDimensions } from "../../responsive.js";
import { useBriefingDataContext, useBriefingSelectionContext } from "../BriefingContext.js";
import { formatLocalTime } from "../lib/format.js";
import { HodographSvg } from "../lib/svg-views.js";
import { useMeasuredWidth } from "../lib/use-measured-width.js";

export interface HodographProps {
  profile?: SiteForecast | null;
  /** UTC validAt instant; defaults to BriefingProvider's `selectedValidAt`, then day-scoped peak-w* hour. */
  validAt?: string | null;
  /** Local day key (`YYYY-MM-DD`) used to scope the peak-w* fallback when `validAt` is omitted; defaults to `BriefingProvider`'s `selectedDay`. */
  dateKey?: string | null;
  timeZone?: string;
  launch?: { elevationM: number } | null;
  units?: DisplayUnits;
  sizePx?: number;
  floorM?: number;
  topM?: number;
  showReadout?: boolean;
  includeStylesheet?: boolean;
  className?: string;
}

export function Hodograph(props: HodographProps) {
  const dataCtx = useBriefingDataContext();
  const selectionCtx = useBriefingSelectionContext();
  const profile = props.profile !== undefined ? props.profile : (dataCtx?.profile ?? null);
  const timeZone = props.timeZone ?? dataCtx?.timeZone ?? profile?.site.timeZone ?? "UTC";
  const dateKey = props.dateKey !== undefined ? props.dateKey : (dataCtx?.selectedDay ?? null);
  const launch = props.launch !== undefined ? props.launch : (dataCtx?.launch ?? null);

  const unitSpeed = props.units?.speed ?? dataCtx?.units.speed;
  const unitAltitude = props.units?.altitude ?? dataCtx?.units.altitude;
  const unitTemperature = props.units?.temperature ?? dataCtx?.units.temperature;
  const unitPressure = props.units?.pressure ?? dataCtx?.units.pressure;

  const units = useMemo(
    () =>
      resolveDisplayUnits({
        speed: unitSpeed,
        altitude: unitAltitude,
        temperature: unitTemperature,
        pressure: unitPressure,
      }),
    [unitSpeed, unitAltitude, unitTemperature, unitPressure],
  );

  const validAt =
    props.validAt ??
    selectionCtx?.selectedValidAt ??
    (profile ? defaultValidAtFor(profile, dateKey, timeZone) : null);

  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const measuredW = useMeasuredWidth(wrapRef, {
    fallbackWidth: 320,
    fixedWidth: props.sizePx,
    enabled: Boolean(profile && validAt),
  });
  const dims =
    props.sizePx !== undefined
      ? { widthPx: props.sizePx, heightPx: props.sizePx }
      : responsiveHodographDimensions(measuredW);
  const showReadout = props.showReadout !== false;
  const showCaption = !showReadout;
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const idPrefix = `meteo-hodo-${reactId}`;

  const scene = useMemo(() => {
    if (!profile || !validAt) return null;
    return buildHodographScene(profile, {
      validAt,
      launch,
      widthPx: dims.widthPx,
      heightPx: dims.heightPx,
      floorM: props.floorM,
      topM: props.topM,
      units,
      showCaption,
    });
  }, [
    profile,
    validAt,
    launch,
    dims.widthPx,
    dims.heightPx,
    props.floorM,
    props.topM,
    units,
    showCaption,
  ]);

  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [pinIdx, setPinIdx] = useState<number | null>(null);
  const activeIdx = hoverIdx ?? pinIdx;

  const selection = useMemo(() => {
    if (!scene || activeIdx === null) return null;
    return resolveHodographSelection(scene, { pointIndex: activeIdx });
  }, [scene, activeIdx]);

  const handlePointerMove = useCallback(
    (event: PointerEvent<SVGSVGElement>) => {
      if (!scene || !svgRef.current) return;
      const pt = hodographClientPointToScene(
        scene,
        svgRef.current.getBoundingClientRect(),
        event.clientX,
        event.clientY,
      );
      if (!pt) return;
      const hit = hodographHitTest(scene, pt.x, pt.y);
      setHoverIdx(hit ? hit.pointIndex : null);
    },
    [scene],
  );

  const handlePointerLeave = useCallback(() => setHoverIdx(null), []);

  const handleClick = useCallback(
    (event: MouseEvent<SVGSVGElement>) => {
      if (!scene || !svgRef.current) return;
      const pt = hodographClientPointToScene(
        scene,
        svgRef.current.getBoundingClientRect(),
        event.clientX,
        event.clientY,
      );
      if (!pt) return;
      const hit = hodographHitTest(scene, pt.x, pt.y);
      if (!hit) {
        setPinIdx(null);
      } else {
        setPinIdx((prev) => (prev === hit.pointIndex ? null : hit.pointIndex));
      }
    },
    [scene],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (!scene) return;
      if (event.key === "Escape") {
        if (pinIdx !== null || hoverIdx !== null) {
          event.preventDefault();
          setPinIdx(null);
          setHoverIdx(null);
        }
        return;
      }
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      const count = scene.points.length;
      if (count === 0) return;
      event.preventDefault();
      const delta = event.key === "ArrowUp" ? 1 : -1;
      setHoverIdx(null);
      setPinIdx((prev) => {
        const current = prev ?? hoverIdx;
        if (current === null) return delta > 0 ? 0 : count - 1;
        return Math.min(count - 1, Math.max(0, current + delta));
      });
    },
    [scene, hoverIdx, pinIdx],
  );

  if (!scene || !profile) {
    return (
      <div
        className={`meteo-briefing-empty ${props.className ?? ""}`.trim()}
        role={briefingEmptyRole(dataCtx)}
      >
        {briefingEmptyMessage(dataCtx, BRIEFING_STRINGS.emptyHodograph)}
      </div>
    );
  }

  const activePoint = selection?.point ?? null;
  const isPinned = pinIdx !== null && hoverIdx === null;

  return (
    <div className={`meteo-briefing-hodograph meteo-briefing-card ${props.className ?? ""}`.trim()}>
      <div className="meteo-briefing-header">
        <span className="meteo-briefing-microlabel">{BRIEFING_STRINGS.hodographTitle}</span>
        <span className="meteo-briefing-subtitle">{formatLocalTime(scene.validAt, timeZone)}</span>
      </div>

      {showReadout && (
        <output
          className="meteo-briefing-readout"
          aria-live={hoverIdx !== null ? "off" : "polite"}
          aria-label="Hodograph level readout"
        >
          {activePoint ? (
            <>
              {isPinned && (
                <span className="meteo-briefing-readout-pin">{BRIEFING_STRINGS.pinned}</span>
              )}
              <span className="meteo-briefing-readout-item">
                <span className="meteo-briefing-readout-label">Level</span>
                <span className="meteo-briefing-readout-value">
                  {activePoint.surface
                    ? `Surface (${formatAltitude(activePoint.altitudeM, units.altitude)})`
                    : formatAltitude(activePoint.altitudeM, units.altitude)}
                </span>
              </span>
              <span className="meteo-briefing-readout-item">
                <span className="meteo-briefing-readout-label">Wind</span>
                <span className="meteo-briefing-readout-value">
                  {`${compassDirection(activePoint.directionDeg)} ${Math.round(activePoint.directionDeg)}° · ${formatSpeed(activePoint.speedMps, units.speed)}`}
                </span>
              </span>
              {activePoint.pressureHpa !== null && (
                <span className="meteo-briefing-readout-item">
                  <span className="meteo-briefing-readout-label">Isobar</span>
                  <span className="meteo-briefing-readout-value">
                    {formatPressure(activePoint.pressureHpa, units.pressure)}
                  </span>
                </span>
              )}
            </>
          ) : scene.climbBand?.shearVector ? (
            <span>{`${scene.climbBand.label} · ${scene.climbBand.shearVector.label}`}</span>
          ) : scene.points.length > 0 ? (
            (() => {
              const sfc = scene.points[0];
              const peak = scene.points.reduce(
                (best, pt) => (pt.speedMps > best.speedMps ? pt : best),
                sfc,
              );
              return (
                <>
                  <span className="meteo-briefing-readout-item">
                    <span className="meteo-briefing-readout-label">Sfc</span>
                    <span className="meteo-briefing-readout-value">
                      {`${compassDirection(sfc.directionDeg)} ${formatSpeed(sfc.speedMps, units.speed)}`}
                    </span>
                  </span>
                  {peak !== sfc && (
                    <span className="meteo-briefing-readout-item">
                      <span className="meteo-briefing-readout-label">Peak</span>
                      <span className="meteo-briefing-readout-value">
                        {`${compassDirection(peak.directionDeg)} ${formatSpeed(peak.speedMps, units.speed)} @ ${peak.label}`}
                      </span>
                    </span>
                  )}
                </>
              );
            })()
          ) : (
            <span>{scene.capNote}</span>
          )}
        </output>
      )}

      <div
        ref={wrapRef}
        className="meteo-briefing-stage"
        tabIndex={0}
        role="application"
        aria-label={hodographStageAriaLabel(profile.site.name)}
        onKeyDown={handleKeyDown}
      >
        <HodographSvg
          scene={scene}
          selection={selection}
          idPrefix={idPrefix}
          includeStylesheet={props.includeStylesheet}
          showCaption={showCaption}
          svgRef={svgRef}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          onClick={handleClick}
        />
      </div>
    </div>
  );
}
