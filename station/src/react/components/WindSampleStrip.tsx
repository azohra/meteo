"use client";
import { useMemo, useRef } from "react";
import { resolveDisplay } from "../../display.js";
import {
  SAMPLE_STRIP_CLASS,
  readoutAriaLive,
  sampleStripGate,
  sampleStripScene,
} from "../../scene/index.js";
import type { FavorableDirection } from "../../instruments.js";
import type { LiveSamples, Station } from "../../contract.js";
import type { SpeedUnit } from "../../derive.js";
import type { FormatTime, StationStringOverrides, StationStrings } from "../../strings.js";
import { useMeasuredChartWidth } from "../hooks/useMeasuredChartWidth.js";
import { InteractivePlotSvg } from "../lib/interactive-plot.js";
import { usePinnedCursor } from "../lib/use-pinned-cursor.js";
import { Readout } from "./Readout.js";
import { resolveStation, useStationFeedContext } from "./StationFeedProvider.js";

/* The history chart's live sibling, samples-only by design: the rolling
 * sample window in, the same frame and rows out. Accepts an explicit
 * samples block or reads the station's samples from StationFeedProvider;
 * instants stay ungraded — thresholds grade sustained wind, never one sample. */
export function WindSampleStrip({
  samples: samplesProp,
  station: stationProp,
  stationId,
  stationName: stationNameProp,
  unit: unitProp,
  favorableDirections: favorableDirectionsProp,
  plotHeight,
  strings: stringsProp,
  formatTime: formatTimeProp,
}: {
  samples?: LiveSamples | null;
  station?: Station;
  stationId?: string;
  stationName?: string;
  unit?: SpeedUnit;
  favorableDirections?: FavorableDirection[] | null;
  plotHeight?: number;
  strings?: StationStringOverrides;
  formatTime?: FormatTime;
}) {
  const context = useStationFeedContext();
  const station =
    stationProp ??
    (samplesProp === undefined ? (resolveStation(context, stationId) ?? undefined) : undefined);
  const samples =
    samplesProp !== undefined
      ? samplesProp
      : station?.status === "ok"
        ? (station.samples ?? null)
        : null;
  const stationName = stationNameProp ?? station?.name ?? "";
  const { favorableDirections, formatTime, unit, words } = resolveDisplay(context, {
    formatTime: formatTimeProp,
    strings: stringsProp,
    favorableDirections: favorableDirectionsProp,
    unit: unitProp,
  });
  const wrapRef = useRef<HTMLDivElement>(null);
  const gate = sampleStripGate(samples, words);
  const width = useMeasuredChartWidth(wrapRef, { enabled: gate.kind === "draw" });

  if (gate.kind === "note") {
    return (
      <div className={gate.className} role="note">
        {gate.text}
      </div>
    );
  }

  return (
    <div className={SAMPLE_STRIP_CLASS} ref={wrapRef}>
      {width != null && (
        <MeasuredStrip
          favorableDirections={favorableDirections}
          formatTime={formatTime}
          plotHeight={plotHeight}
          samples={gate.samples}
          stationName={stationName}
          unit={unit}
          width={width}
          words={words}
        />
      )}
    </div>
  );
}

function MeasuredStrip({
  favorableDirections,
  formatTime,
  plotHeight,
  samples,
  stationName,
  unit,
  width,
  words,
}: {
  favorableDirections: FavorableDirection[] | undefined;
  formatTime: FormatTime;
  plotHeight: number | undefined;
  samples: LiveSamples;
  stationName: string;
  unit: SpeedUnit;
  width: number;
  words: StationStrings;
}) {
  const scene = useMemo(
    () =>
      sampleStripScene({
        favorableDirections,
        formatTime,
        plotHeight,
        samples,
        stationName,
        unit,
        width,
        words,
      }),
    [favorableDirections, formatTime, plotHeight, samples, stationName, unit, width, words],
  );
  const pinned = usePinnedCursor(scene);
  const { readout, cursor } = scene.inspect(pinned.activeIndex);

  return (
    <>
      <Readout
        ariaLabel={scene.readout.ariaLabel}
        ariaLive={readoutAriaLive(pinned.previewIndex)}
        className={scene.readout.className}
        parts={readout.span}
        strong={readout.strong}
      />
      <InteractivePlotSvg
        cursor={cursor}
        frame={scene.frame}
        hit={{
          onClick: pinned.handleClick,
          onKeyDown: pinned.handleKeyDown,
          onPointerLeave: pinned.handlePointerLeave,
          onPointerMove: pinned.handlePointerMove,
        }}
        staticChildren={scene.staticChildren}
        svg={scene.svg}
      />
    </>
  );
}
