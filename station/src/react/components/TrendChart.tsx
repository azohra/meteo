"use client";
import { useMemo, useRef } from "react";
import { resolveDisplay } from "../../display.js";
import { TREND_CLASS, readoutAriaLive, trendGate, trendScene } from "../../scene/index.js";
import type { History, Station } from "../../contract.js";
import type { TrendSeries } from "../../geometry.js";
import type { FormatTime, StationStringOverrides, StationStrings } from "../../strings.js";
import { useMeasuredChartWidth } from "../hooks/useMeasuredChartWidth.js";
import { InteractivePlotSvg } from "../lib/interactive-plot.js";
import { usePinnedCursor } from "../lib/use-pinned-cursor.js";
import { Readout } from "./Readout.js";
import { requireResolved, resolveStation, useStationFeedContext } from "./StationFeedProvider.js";

export function TrendChart({
  station: stationProp,
  stationId,
  series,
  strings: stringsProp,
  formatTime: formatTimeProp,
}: {
  station?: Station;
  stationId?: string;
  series: TrendSeries;
  strings?: StationStringOverrides;
  formatTime?: FormatTime;
}) {
  const context = useStationFeedContext();
  const station = requireResolved(
    "TrendChart",
    "station",
    stationProp ?? resolveStation(context, stationId),
  );
  const { formatTime, words } = resolveDisplay(context, {
    formatTime: formatTimeProp,
    strings: stringsProp,
  });
  const wrapRef = useRef<HTMLDivElement>(null);
  const gate = trendGate(station, series, words);
  const width = useMeasuredChartWidth(wrapRef, { enabled: gate.kind === "draw" });

  if (gate.kind === "hidden") return null;
  if (gate.kind === "note") {
    return (
      <div className={gate.className} role="note">
        {gate.text}
      </div>
    );
  }

  return (
    <div className={TREND_CLASS} ref={wrapRef}>
      {width != null && (
        <MeasuredTrend
          formatTime={formatTime}
          history={gate.history}
          series={series}
          stationName={station.name}
          width={width}
          words={words}
        />
      )}
    </div>
  );
}

function MeasuredTrend({
  formatTime,
  history,
  series,
  stationName,
  width,
  words,
}: {
  formatTime: FormatTime;
  history: History;
  series: TrendSeries;
  stationName: string;
  width: number;
  words: StationStrings;
}) {
  const scene = useMemo(
    () => trendScene({ formatTime, history, series, stationName, width, words }),
    [formatTime, history, series, stationName, width, words],
  );
  const pinned = usePinnedCursor(scene);
  const { readout, cursor } = scene.inspect(pinned.activeIndex);

  return (
    <>
      <Readout
        ariaLabel={scene.readout.ariaLabel}
        ariaLive={readoutAriaLive(pinned.previewIndex)}
        className={scene.readout.className}
        parts={[{ kind: "text", text: readout.span }]}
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
