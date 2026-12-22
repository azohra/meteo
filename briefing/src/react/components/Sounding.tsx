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
  altitudeForY,
  buildSoundingScene,
  clientPointToScene,
  readingAtAltitude,
  resolveSoundingSelection,
  type SoundingOverlays,
  type SoundingReading,
} from "../../sounding/scene/index.js";
import {
  BRIEFING_STRINGS,
  briefingEmptyMessage,
  briefingEmptyRole,
  soundingStageAriaLabel,
} from "../../strings.js";
import {
  compassDirection,
  convertTemperatureDelta,
  formatAltitude,
  formatSpeed,
  formatTemperature,
  resolveDisplayUnits,
  temperatureUnitLabel,
  type DisplayUnits,
} from "../../units.js";
import { responsiveSoundingHeight } from "../../responsive.js";
import { useBriefingDataContext, useBriefingSelectionContext } from "../BriefingContext.js";
import { formatLocalTime } from "../lib/format.js";
import { SoundingSvg } from "../lib/svg-views.js";
import { useMeasuredWidth } from "../lib/use-measured-width.js";

export interface SoundingProps {
  profile?: SiteForecast | null;
  /** UTC validAt instant; defaults to BriefingProvider's `selectedValidAt`, then day-scoped peak-w* hour. */
  validAt?: string | null;
  /** Local day key (`YYYY-MM-DD`) used to scope the peak-w* fallback when `validAt` is omitted; defaults to `BriefingProvider`'s `selectedDay`. */
  dateKey?: string | null;
  timeZone?: string;
  launch?: { elevationM: number } | null;
  units?: DisplayUnits;
  overlays?: Partial<SoundingOverlays>;
  widthPx?: number;
  heightPx?: number;
  floorM?: number;
  topM?: number;
  showReadout?: boolean;
  includeStylesheet?: boolean;
  className?: string;
}

const INTERACTIVE_SOUNDING_DEFAULTS: Partial<SoundingOverlays> = {
  dryAdiabats: true,
  moistAdiabats: true,
  buoyancy: true,
  triggerTemperature: true,
};

export function Sounding(props: SoundingProps) {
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
      resolveDisplayUnits(
        {
          speed: unitSpeed,
          altitude: unitAltitude,
          temperature: unitTemperature,
          pressure: unitPressure,
        },
        {
          speed: "kmh",
          altitude: "m",
          temperature: "C",
          pressure: "hPa",
        },
      ),
    [unitSpeed, unitAltitude, unitTemperature, unitPressure],
  );

  const validAt =
    props.validAt ??
    selectionCtx?.selectedValidAt ??
    (profile ? defaultValidAtFor(profile, dateKey, timeZone) : null);

  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const widthPx = useMeasuredWidth(wrapRef, {
    fallbackWidth: 420,
    fixedWidth: props.widthPx,
    enabled: Boolean(profile && validAt),
  });
  const heightPx = props.heightPx ?? responsiveSoundingHeight(widthPx);
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const idPrefix = `meteo-sounding-${reactId}`;

  const mergedOverlays = useMemo(
    () => ({ ...INTERACTIVE_SOUNDING_DEFAULTS, ...props.overlays }),
    [props.overlays],
  );

  const scene = useMemo(() => {
    if (!profile || !validAt) return null;
    return buildSoundingScene(profile, {
      validAt,
      launch,
      widthPx,
      heightPx,
      floorM: props.floorM,
      topM: props.topM,
      overlays: mergedOverlays,
      units,
      timeZone,
    });
  }, [
    profile,
    validAt,
    launch,
    widthPx,
    heightPx,
    props.floorM,
    props.topM,
    mergedOverlays,
    units,
    timeZone,
  ]);

  const [hoverAltM, setHoverAltM] = useState<number | null>(null);
  const [pinAltM, setPinAltM] = useState<number | null>(null);
  const activeAltM = hoverAltM ?? pinAltM;

  const selection = useMemo(() => {
    if (!scene || activeAltM === null) return null;
    return resolveSoundingSelection(scene, { altitudeM: activeAltM });
  }, [scene, activeAltM]);

  const reading = useMemo<SoundingReading | null>(() => {
    if (!scene || !selection) return null;
    return readingAtAltitude(scene, selection.y);
  }, [scene, selection]);

  const levelAltitudes = useMemo(() => {
    if (!scene) return [];
    const seen = new Set<number>();
    const alts: number[] = [];
    for (const node of scene.sampling.temperatureC) {
      if (!seen.has(node.altitudeM)) {
        seen.add(node.altitudeM);
        alts.push(node.altitudeM);
      }
    }
    alts.sort((a, b) => a - b);
    return alts;
  }, [scene]);

  const handlePointerMove = useCallback(
    (event: PointerEvent<SVGSVGElement>) => {
      if (!scene || !svgRef.current) return;
      const pt = clientPointToScene(
        scene,
        svgRef.current.getBoundingClientRect(),
        event.clientX,
        event.clientY,
      );
      if (
        !pt ||
        pt.y < scene.scales.plotTop ||
        pt.y > scene.scales.plotTop + scene.scales.plotHeight
      ) {
        setHoverAltM(null);
        return;
      }
      setHoverAltM(altitudeForY(scene, pt.y));
    },
    [scene],
  );

  const handlePointerLeave = useCallback(() => setHoverAltM(null), []);

  const handleClick = useCallback(
    (event: MouseEvent<SVGSVGElement>) => {
      if (!scene || !svgRef.current) return;
      const pt = clientPointToScene(
        scene,
        svgRef.current.getBoundingClientRect(),
        event.clientX,
        event.clientY,
      );
      if (
        !pt ||
        pt.y < scene.scales.plotTop ||
        pt.y > scene.scales.plotTop + scene.scales.plotHeight
      ) {
        setPinAltM(null);
        return;
      }
      const alt = altitudeForY(scene, pt.y);
      setPinAltM((prev) => (prev !== null && Math.abs(prev - alt) < 35 ? null : alt));
    },
    [scene],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (!scene) return;
      if (event.key === "Escape") {
        if (pinAltM !== null || hoverAltM !== null) {
          event.preventDefault();
          setPinAltM(null);
          setHoverAltM(null);
        }
        return;
      }
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      if (levelAltitudes.length === 0) return;
      event.preventDefault();
      const delta = event.key === "ArrowUp" ? 1 : -1;
      setHoverAltM(null);
      setPinAltM((prev) => {
        const current = prev ?? hoverAltM;
        if (current === null) {
          return delta > 0 ? levelAltitudes[0] : levelAltitudes[levelAltitudes.length - 1];
        }
        let closest = 0;
        let bestDiff = Math.abs(levelAltitudes[0] - current);
        for (let i = 1; i < levelAltitudes.length; i += 1) {
          const diff = Math.abs(levelAltitudes[i] - current);
          if (diff < bestDiff) {
            closest = i;
            bestDiff = diff;
          }
        }
        const nextIdx = Math.min(levelAltitudes.length - 1, Math.max(0, closest + delta));
        return levelAltitudes[nextIdx];
      });
    },
    [scene, levelAltitudes, hoverAltM, pinAltM],
  );

  if (!scene || !profile) {
    return (
      <div
        className={`meteo-briefing-empty ${props.className ?? ""}`.trim()}
        role={briefingEmptyRole(dataCtx)}
      >
        {briefingEmptyMessage(dataCtx, BRIEFING_STRINGS.emptySounding)}
      </div>
    );
  }

  const isPinned = pinAltM !== null && hoverAltM === null;

  return (
    <div className={`meteo-briefing-sounding meteo-briefing-card ${props.className ?? ""}`.trim()}>
      <div className="meteo-briefing-header">
        <span className="meteo-briefing-microlabel">{BRIEFING_STRINGS.soundingTitle}</span>
        <span className="meteo-briefing-subtitle">
          {formatLocalTime(scene.validAt, timeZone)}
          {scene.triggerTemperature ? ` · ${scene.triggerTemperature.label}` : ""}
        </span>
      </div>

      {props.showReadout !== false && (
        <output
          className="meteo-briefing-readout"
          aria-live={hoverAltM !== null ? "off" : "polite"}
          aria-label="Sounding cursor readout"
        >
          {reading ? (
            <>
              {isPinned && (
                <span className="meteo-briefing-readout-pin">{BRIEFING_STRINGS.pinned}</span>
              )}
              <span className="meteo-briefing-readout-item">
                <span className="meteo-briefing-readout-label">Alt</span>
                <span className="meteo-briefing-readout-value">
                  {formatAltitude(reading.altitudeM, units.altitude)}
                </span>
              </span>
              {reading.temperatureC !== null && (
                <span className="meteo-briefing-readout-item">
                  <span className="meteo-briefing-readout-label">T</span>
                  <span className="meteo-briefing-readout-value">
                    {formatTemperature(reading.temperatureC, units.temperature)}
                  </span>
                </span>
              )}
              {reading.dewPointC !== null && (
                <span className="meteo-briefing-readout-item">
                  <span className="meteo-briefing-readout-label">Td</span>
                  <span className="meteo-briefing-readout-value">
                    {formatTemperature(reading.dewPointC, units.temperature)}
                  </span>
                </span>
              )}
              {reading.buoyancyC !== null && (
                <span className="meteo-briefing-readout-item">
                  <span className="meteo-briefing-readout-label">ΔTv</span>
                  <span className="meteo-briefing-readout-value">
                    {(() => {
                      const delta = convertTemperatureDelta(reading.buoyancyC, units.temperature);
                      return `${delta >= 0 ? "+" : ""}${delta.toFixed(1)}${temperatureUnitLabel(units.temperature)}`;
                    })()}
                  </span>
                </span>
              )}
              {reading.windSpeedMps !== null && reading.windDirectionDeg !== null && (
                <span className="meteo-briefing-readout-item">
                  <span className="meteo-briefing-readout-label">Wind</span>
                  <span className="meteo-briefing-readout-value">
                    {`${compassDirection(reading.windDirectionDeg)} ${formatSpeed(reading.windSpeedMps, units.speed)}`}
                  </span>
                </span>
              )}
            </>
          ) : (
            (() => {
              const sfcT = scene.sampling.temperatureC[0]?.value ?? null;
              const sfcTd = scene.sampling.dewPointC[0]?.value ?? null;
              const usableMark = scene.marks.find((m) => m.key === "usableLiftTop") ?? null;
              const blMark = scene.marks.find((m) => m.key === "boundaryLayerTop") ?? null;
              const ceilingMark = usableMark ?? blMark;
              return (
                <>
                  {sfcT !== null && (
                    <span className="meteo-briefing-readout-item">
                      <span className="meteo-briefing-readout-label">Sfc</span>
                      <span className="meteo-briefing-readout-value">
                        {formatTemperature(sfcT, units.temperature)}
                      </span>
                    </span>
                  )}
                  {sfcTd !== null && (
                    <span className="meteo-briefing-readout-item">
                      <span className="meteo-briefing-readout-label">Td</span>
                      <span className="meteo-briefing-readout-value">
                        {formatTemperature(sfcTd, units.temperature)}
                      </span>
                    </span>
                  )}
                  {scene.lcl && (
                    <span className="meteo-briefing-readout-item">
                      <span className="meteo-briefing-readout-label">LCL</span>
                      <span className="meteo-briefing-readout-value">
                        {formatAltitude(scene.lcl.altitudeM, units.altitude)}
                      </span>
                    </span>
                  )}
                  {ceilingMark && (
                    <span className="meteo-briefing-readout-item">
                      <span className="meteo-briefing-readout-label">
                        {usableMark ? "Lift" : "BL"}
                      </span>
                      <span className="meteo-briefing-readout-value">
                        {formatAltitude(ceilingMark.altitudeM, units.altitude)}
                      </span>
                    </span>
                  )}
                  {sfcT === null && !scene.lcl && !ceilingMark && <span>{scene.capNote}</span>}
                </>
              );
            })()
          )}
        </output>
      )}

      <div
        ref={wrapRef}
        className="meteo-briefing-stage"
        tabIndex={0}
        role="application"
        aria-label={soundingStageAriaLabel(profile.site.name)}
        onKeyDown={handleKeyDown}
      >
        <SoundingSvg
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
