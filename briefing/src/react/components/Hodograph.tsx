"use client";
import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from "react";
import type { SiteForecast } from "../../contract.js";
import { p50 } from "../../derive/ensemble.js";
import {
  buildHodographScene,
  hodographClientPointToScene,
  hodographHitTest,
  resolveHodographSelection,
} from "../../hodograph/scene/index.js";
import {
  formatAltitude,
  formatSpeed,
  resolveDisplayUnits,
  type DisplayUnits,
} from "../../units.js";
import { useBriefingContext } from "../BriefingProvider.js";
import { compassDirection, formatLocalTime } from "../lib/format.js";
import { HodographSvg } from "../lib/svg-views.js";
import { useMeasuredWidth } from "../lib/use-measured-width.js";

export interface HodographProps {
  profile?: SiteForecast | null;
  /** UTC validAt instant; defaults to BriefingProvider's `selectedValidAt`, then peak-w* hour. */
  validAt?: string | null;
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

function defaultValidAtFor(profile: SiteForecast): string | null {
  if (profile.hours.length === 0) return null;
  let bestIndex = 0;
  let bestW = p50(profile.hours[0].derived.thermalVelocityMps) ?? 0;
  for (let i = 1; i < profile.hours.length; i += 1) {
    const w = p50(profile.hours[i].derived.thermalVelocityMps) ?? 0;
    if (w > bestW) {
      bestW = w;
      bestIndex = i;
    }
  }
  return profile.hours[bestIndex].validAt;
}

export function Hodograph(props: HodographProps) {
  const ctx = useBriefingContext();
  const profile = props.profile !== undefined ? props.profile : (ctx?.profile ?? null);
  const timeZone = props.timeZone ?? ctx?.timeZone ?? profile?.site.timeZone ?? "UTC";
  const launch = props.launch !== undefined ? props.launch : (ctx?.launch ?? null);
  const units = useMemo(
    () => resolveDisplayUnits(props.units ?? ctx?.units),
    [props.units, ctx?.units],
  );
  const validAt =
    props.validAt ?? ctx?.selectedValidAt ?? (profile ? defaultValidAtFor(profile) : null);

  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const measuredW = useMeasuredWidth(wrapRef, {
    fallbackWidth: 320,
    fixedWidth: props.sizePx,
    enabled: profile !== null,
  });
  const sizePx = props.sizePx ?? Math.min(420, Math.max(240, measuredW));
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const idPrefix = `meteo-hodo-${reactId}`;

  const scene = useMemo(() => {
    if (!profile || !validAt) return null;
    return buildHodographScene(profile, {
      validAt,
      launch,
      sizePx,
      floorM: props.floorM,
      topM: props.topM,
      units,
    });
  }, [profile, validAt, launch, sizePx, props.floorM, props.topM, units]);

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

  if (!scene) {
    return (
      <div className={`meteo-briefing-empty ${props.className ?? ""}`.trim()} role="note">
        No hodograph hour available.
      </div>
    );
  }

  const activePoint = selection?.point ?? null;

  return (
    <div className={`meteo-briefing-hodograph meteo-briefing-card ${props.className ?? ""}`.trim()}>
      <div className="meteo-briefing-header">
        <span className="meteo-briefing-microlabel">Hodograph</span>
        <span className="meteo-briefing-subtitle">{formatLocalTime(scene.validAt, timeZone)}</span>
      </div>

      {props.showReadout !== false && (
        <output
          className="meteo-briefing-readout"
          aria-live={hoverIdx !== null ? "off" : "polite"}
          aria-label="Hodograph level readout"
        >
          {activePoint ? (
            <>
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
                  <span className="meteo-briefing-readout-value">{`${activePoint.pressureHpa} hPa`}</span>
                </span>
              )}
            </>
          ) : (
            <span>
              {scene.climbBand?.shearVector
                ? `${scene.climbBand.label} · ${scene.climbBand.shearVector.label}`
                : "Hover wind points to inspect speed, bearing, and shear."}
            </span>
          )}
        </output>
      )}

      <div ref={wrapRef} className="meteo-briefing-stage">
        <HodographSvg
          scene={scene}
          selection={selection}
          idPrefix={idPrefix}
          includeStylesheet={props.includeStylesheet}
          svgRef={svgRef}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          onClick={handleClick}
        />
      </div>
    </div>
  );
}
