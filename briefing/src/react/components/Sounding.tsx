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
  altitudeForY,
  buildSoundingScene,
  clientPointToScene,
  readingAtAltitude,
  resolveSoundingSelection,
  type SoundingOverlays,
  type SoundingReading,
} from "../../sounding/scene/index.js";
import {
  formatAltitude,
  formatSpeed,
  formatTemperature,
  resolveDisplayUnits,
  type DisplayUnits,
} from "../../units.js";
import { useBriefingContext } from "../BriefingProvider.js";
import { compassDirection, formatLocalTime } from "../lib/format.js";
import { SoundingSvg } from "../lib/svg-views.js";
import { useMeasuredWidth } from "../lib/use-measured-width.js";

export interface SoundingProps {
  profile?: SiteForecast | null;
  /** UTC validAt instant; defaults to BriefingProvider's `selectedValidAt`, then peak-w* hour. */
  validAt?: string | null;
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

export function Sounding(props: SoundingProps) {
  const ctx = useBriefingContext();
  const profile = props.profile !== undefined ? props.profile : (ctx?.profile ?? null);
  const timeZone = props.timeZone ?? ctx?.timeZone ?? profile?.site.timeZone ?? "UTC";
  const launch = props.launch !== undefined ? props.launch : (ctx?.launch ?? null);
  const units = useMemo(
    () =>
      resolveDisplayUnits(props.units ?? ctx?.units, {
        speed: "kmh",
        altitude: "m",
        temperature: "C",
        pressure: "hPa",
      }),
    [props.units, ctx?.units],
  );

  const validAt =
    props.validAt ?? ctx?.selectedValidAt ?? (profile ? defaultValidAtFor(profile) : null);

  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const widthPx = useMeasuredWidth(wrapRef, {
    fallbackWidth: 420,
    fixedWidth: props.widthPx,
    enabled: profile !== null,
  });
  const heightPx = props.heightPx ?? Math.round(Math.min(560, Math.max(380, widthPx * 1.15)));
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

  if (!scene) {
    return (
      <div className={`meteo-briefing-empty ${props.className ?? ""}`.trim()} role="note">
        No sounding hour available.
      </div>
    );
  }

  return (
    <div className={`meteo-briefing-sounding meteo-briefing-card ${props.className ?? ""}`.trim()}>
      <div className="meteo-briefing-header">
        <span className="meteo-briefing-microlabel">Sounding</span>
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
                    {`${reading.buoyancyC >= 0 ? "+" : ""}${reading.buoyancyC.toFixed(1)}°`}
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
            <span>
              {scene.triggerTemperature
                ? `Trigger ${scene.triggerTemperature.label} — hover column to read level data.`
                : "Hover sounding column to inspect temperature, buoyancy, and winds."}
            </span>
          )}
        </output>
      )}

      <div ref={wrapRef} className="meteo-briefing-stage">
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
