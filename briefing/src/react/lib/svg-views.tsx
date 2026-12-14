"use client";
import { memo, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { layoutKeySpec, type KeySpec } from "../../scene/key.js";
import { short } from "../../scene/path.js";
import type {
  BarbPlacement,
  MeteogramScene,
  SceneSelection,
  StationObservationMark,
} from "../../scene/types.js";
import { DEFAULT_STYLESHEET } from "../../svg/theme.js";
import type { SoundingBarb, SoundingScene, SoundingSelection } from "../../sounding/scene/types.js";
import { DEFAULT_SOUNDING_STYLESHEET } from "../../sounding/svg/theme.js";
import type { HodographScene, HodographSelection } from "../../hodograph/scene/types.js";
import { DEFAULT_HODOGRAPH_STYLESHEET } from "../../hodograph/svg/theme.js";
import { COMPARE_BOARD_LAYOUT, compareBoardDimensions } from "../../compare-board/hit-test.js";
import { DEFAULT_BOARD_STYLESHEET } from "../../compare-board/theme.js";
import type {
  CompareBoardRow,
  CompareBoardScene,
  CompareBoardVote,
} from "../../compare-board/types.js";
import {
  altitudeUnitLabel,
  convertAltitude,
  convertPressure,
  convertSpeed,
  convertTemperature,
  pressureUnitLabel,
  speedUnitLabel,
  temperatureUnitLabel,
  type AltitudeUnit,
  type DisplayUnits,
  type SpeedUnit,
  type TemperatureUnit,
} from "../../units.js";

function stripScaleLabel(value: number): string {
  return String(Math.round(value * 10) / 10);
}

function BarbGlyph({ barb }: { barb: BarbPlacement }) {
  if (barb.calm) {
    const r = short(3.6 * barb.scale);
    return (
      <>
        <circle
          cx={short(barb.x)}
          cy={short(barb.y)}
          r={r}
          fill="none"
          className="meteo-gram-barb-halo"
          strokeWidth={2.4}
        />
        <circle
          cx={short(barb.x)}
          cy={short(barb.y)}
          r={r}
          fill="none"
          className="meteo-gram-barb"
          strokeWidth={1.1}
        />
      </>
    );
  }
  return (
    <g
      transform={`translate(${short(barb.x)} ${short(barb.y)}) rotate(${short(barb.directionDeg)}) scale(${barb.scale})`}
    >
      <path
        d={barb.shaftPath}
        className="meteo-gram-barb-halo"
        strokeWidth={2.6}
        fill="none"
        strokeLinecap="round"
      />
      {barb.pennantPaths.map((p, idx) => (
        <path key={`ph-${idx}`} d={p} className="meteo-gram-barb-fill-halo" strokeWidth={1} />
      ))}
      <path
        d={barb.shaftPath}
        className="meteo-gram-barb"
        strokeWidth={1.3}
        fill="none"
        strokeLinecap="round"
      />
      {barb.pennantPaths.map((p, idx) => (
        <path key={`p-${idx}`} d={p} className="meteo-gram-barb-fill" strokeWidth={1} />
      ))}
    </g>
  );
}

function StationMarkGlyph({
  mark,
  temperatureUnit,
}: {
  mark: StationObservationMark;
  temperatureUnit: TemperatureUnit;
}) {
  const r = 3.2;
  const diamond = `M${short(mark.x)} ${short(mark.y - r)} L${short(mark.x + r)} ${short(mark.y)} L${short(mark.x)} ${short(mark.y + r)} L${short(mark.x - r)} ${short(mark.y)} Z`;
  return (
    <g>
      {mark.barb &&
        (mark.barb.calm ? (
          <>
            <circle
              cx={short(mark.x)}
              cy={short(mark.y)}
              r={short(4 * mark.barb.scale)}
              fill="none"
              className="meteo-gram-barb-halo"
              strokeWidth={2.6}
            />
            <circle
              cx={short(mark.x)}
              cy={short(mark.y)}
              r={short(4 * mark.barb.scale)}
              fill="none"
              className="meteo-gram-station-barb"
              strokeWidth={1.4}
            />
          </>
        ) : (
          <g
            transform={`translate(${short(mark.x)} ${short(mark.y)}) rotate(${short(mark.barb.directionDeg)}) scale(${mark.barb.scale})`}
          >
            <path
              d={mark.barb.shaftPath}
              className="meteo-gram-barb-halo"
              strokeWidth={2.8}
              fill="none"
              strokeLinecap="round"
            />
            {mark.barb.pennantPaths.map((p, idx) => (
              <path
                key={`sph-${idx}`}
                d={p}
                className="meteo-gram-barb-fill-halo"
                strokeWidth={1}
              />
            ))}
            <path
              d={mark.barb.shaftPath}
              className="meteo-gram-station-barb"
              strokeWidth={1.5}
              fill="none"
              strokeLinecap="round"
            />
            {mark.barb.pennantPaths.map((p, idx) => (
              <path
                key={`sp-${idx}`}
                d={p}
                className="meteo-gram-station-barb-fill"
                strokeWidth={1}
              />
            ))}
          </g>
        ))}
      <path d={diamond} className="meteo-gram-station-anchor" strokeWidth={1.2} />
      {mark.temperatureC !== null && (
        <text
          x={short(mark.x)}
          y={short(mark.y + 13)}
          textAnchor="middle"
          className="meteo-gram-station-temp meteo-gram-haloed-text meteo-gram-mono"
          strokeWidth={2.2}
        >
          {`${Math.round(convertTemperature(mark.temperatureC, temperatureUnit))}°`}
        </text>
      )}
    </g>
  );
}

/** Memoized static Meteogram chart body — hover/pin selection updates never re-render this layer. */
const MeteogramStaticLayer = memo(function MeteogramStaticLayer({
  scene,
  idPrefix,
  includeStylesheet,
}: {
  scene: MeteogramScene;
  idPrefix: string;
  includeStylesheet: boolean;
}) {
  const { plotLeft, plotTop, plotWidth, plotHeight, columnWidth } = scene.scales;
  const plotBottom = plotTop + plotHeight;
  const hatchId = `${idPrefix}-cloud-hatch`;
  const plotClipId = `${idPrefix}-plot-clip`;
  const feetLeft = scene.units?.altitude === "ft";
  const temperatureUnit: TemperatureUnit = scene.units?.temperature ?? "C";

  return (
    <>
      {includeStylesheet && <style>{DEFAULT_STYLESHEET}</style>}
      <defs>
        <pattern
          id={hatchId}
          width={7}
          height={7}
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line
            x1={0}
            y1={0}
            x2={0}
            y2={7}
            className="meteo-gram-cloud-hatch-line"
            strokeWidth={1.2}
          />
        </pattern>
        <clipPath id={plotClipId}>
          <rect
            x={short(plotLeft)}
            y={short(plotTop)}
            width={short(plotWidth)}
            height={short(plotHeight)}
          />
        </clipPath>
        {scene.strips.map((strip) => (
          <clipPath key={strip.key} id={`${idPrefix}-strip-${strip.key}-clip`}>
            <rect
              x={short(plotLeft)}
              y={short(strip.top)}
              width={short(plotWidth)}
              height={short(strip.height)}
            />
          </clipPath>
        ))}
      </defs>

      {scene.stripDivider && (
        <>
          <line
            x1={plotLeft}
            y1={short(scene.stripDivider.y)}
            x2={plotLeft + plotWidth}
            y2={short(scene.stripDivider.y)}
            className="meteo-gram-strip-divider"
          />
          <text
            x={plotLeft + plotWidth}
            y={short(scene.stripDivider.y - 3)}
            textAnchor="end"
            className="meteo-gram-strip-divider-label"
          >
            {scene.stripDivider.label}
          </text>
        </>
      )}

      {scene.strips.map((strip) => (
        <g key={strip.key}>
          <rect
            x={plotLeft}
            y={strip.top}
            width={plotWidth}
            height={strip.height}
            className="meteo-gram-strip-frame"
            strokeWidth={0.7}
          />
          <line
            x1={plotLeft}
            y1={short(strip.top + strip.height / 2)}
            x2={plotLeft + plotWidth}
            y2={short(strip.top + strip.height / 2)}
            className="meteo-gram-gridline"
            strokeWidth={0.6}
            strokeDasharray="2 4"
            opacity={0.45}
          />
          <g clipPath={`url(#${idPrefix}-strip-${strip.key}-clip)`}>
            {strip.measuredToX !== undefined && (
              <rect
                x={short(strip.measuredToX)}
                y={strip.top}
                width={short(plotLeft + plotWidth - strip.measuredToX)}
                height={strip.height}
                className="meteo-gram-strip-pending"
              />
            )}
            {(strip.cells ?? []).map(
              (cell, idx) =>
                cell && (
                  <rect
                    key={`c-${idx}`}
                    x={short(cell.x)}
                    y={strip.top}
                    width={short(cell.width)}
                    height={strip.height}
                    className={cell.className}
                    opacity={cell.opacity}
                  />
                ),
            )}
            {(strip.rows ?? []).map((row) =>
              row.cells.map(
                (cell, idx) =>
                  cell && (
                    <rect
                      key={`${row.label}-${idx}`}
                      x={short(cell.x)}
                      y={short(row.top)}
                      width={short(cell.width)}
                      height={short(row.height)}
                      className={cell.className}
                      opacity={cell.opacity}
                    />
                  ),
              ),
            )}
            {strip.bandPath && <path d={strip.bandPath} className={`${strip.className}-band`} />}
            {strip.areaPath && (
              <path d={strip.areaPath} className={`${strip.className}-area`} opacity={0.3} />
            )}
            {strip.linePath && (
              <path
                d={strip.linePath}
                className={strip.className}
                fill="none"
                strokeWidth={1.7}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {(strip.dots ?? []).map((dot, idx) => (
              <circle
                key={`d-${idx}`}
                cx={short(dot.x)}
                cy={short(dot.y)}
                r={1.8}
                className={`${strip.className}-dot`}
              />
            ))}
            {(strip.degradedDots ?? []).map((dot, idx) => (
              <circle
                key={`dd-${idx}`}
                cx={short(dot.x)}
                cy={short(dot.y)}
                r={1.8}
                className={`${strip.className}-degraded-dot`}
              />
            ))}
          </g>
          {(strip.rows ?? []).map((row) => (
            <text
              key={`rl-${row.label}`}
              x={plotLeft + plotWidth + 8}
              y={short(row.top + row.height / 2 + 2.5)}
              className="meteo-gram-strip-row-label meteo-gram-mono"
            >
              {row.label}
            </text>
          ))}
          <text
            x={plotLeft - 8}
            y={strip.top + 11}
            textAnchor="end"
            className="meteo-gram-strip-name"
          >
            {strip.label}
          </text>
          <text
            x={plotLeft - 8}
            y={strip.top + 22}
            textAnchor="end"
            className="meteo-gram-strip-unit"
          >
            {strip.unit}
          </text>
          {strip.sourceLabel && (
            <text x={plotLeft + 6} y={strip.top + 9} className="meteo-gram-strip-source">
              {strip.sourceLabel}
            </text>
          )}
          {!strip.rows && (
            <>
              <text
                x={plotLeft + plotWidth + 8}
                y={strip.top + 8}
                className="meteo-gram-strip-scale meteo-gram-mono"
              >
                {stripScaleLabel(strip.maximum)}
              </text>
              <text
                x={plotLeft + plotWidth + 8}
                y={strip.top + strip.height}
                className="meteo-gram-strip-scale meteo-gram-mono"
              >
                {stripScaleLabel(strip.minimum)}
              </text>
            </>
          )}
        </g>
      ))}

      <rect
        x={plotLeft}
        y={plotTop}
        width={plotWidth}
        height={plotHeight}
        className="meteo-gram-frame"
      />

      {scene.fields.length > 0 && (
        <g clipPath={`url(#${plotClipId})`}>
          {scene.fields.map((layer, lIdx) =>
            layer.paths.map((entry, pIdx) => (
              <path
                key={`${layer.key}-${lIdx}-${pIdx}`}
                d={entry.path}
                className={entry.className}
                fillRule="evenodd"
                fill={entry.className === "meteo-gram-cloud-dense" ? `url(#${hatchId})` : undefined}
              />
            )),
          )}
        </g>
      )}

      {scene.scales.hourCount > 0 && scene.highlightSelectedHour && (
        <>
          <rect
            x={short(plotLeft + scene.selectedHourIndex * columnWidth)}
            y={scene.scales.stripTop}
            width={columnWidth}
            height={plotBottom - scene.scales.stripTop}
            className="meteo-gram-selected-column"
          />
          <line
            x1={short(plotLeft + scene.selectedHourIndex * columnWidth + columnWidth / 2)}
            x2={short(plotLeft + scene.selectedHourIndex * columnWidth + columnWidth / 2)}
            y1={scene.scales.stripTop}
            y2={plotBottom}
            className="meteo-gram-selected-line"
            strokeWidth={1}
            strokeDasharray="3 4"
          />
        </>
      )}

      {scene.axes.altitude.map((tick, idx) => (
        <g key={`alt-${idx}`}>
          <line
            x1={plotLeft}
            y1={short(tick.y)}
            x2={plotLeft + plotWidth}
            y2={short(tick.y)}
            className="meteo-gram-gridline"
            strokeWidth={1}
          />
          <text x={plotLeft - 8} y={short(tick.y + 3)} textAnchor="end" className="meteo-gram-tick">
            {feetLeft ? tick.labelFeet : tick.labelMetres}
          </text>
          <text x={plotLeft + plotWidth + 8} y={short(tick.y + 3)} className="meteo-gram-tick">
            {feetLeft ? tick.labelMetres : tick.labelFeet}
          </text>
        </g>
      ))}

      {scene.axes.hours.map((tick) => (
        <g key={`hr-${tick.index}`}>
          {tick.gridline && (
            <line
              x1={short(tick.x)}
              x2={short(tick.x)}
              y1={plotTop}
              y2={plotBottom}
              className="meteo-gram-hourline"
              strokeWidth={0.6}
              opacity={0.15}
            />
          )}
          <text
            x={short(tick.x)}
            y={short(scene.scales.hourLabelY)}
            textAnchor="middle"
            className="meteo-gram-hour-tick meteo-gram-mono"
          >
            {tick.label}
          </text>
        </g>
      ))}

      {scene.windWindow &&
        scene.windWindow.marks.map((mark) =>
          mark.inWindow ? (
            <path
              key={`ww-${mark.hourIndex}`}
              d={`M${short(mark.x)} ${short(scene.windWindow!.y - 3.2)} L${short(mark.x + 3)} ${short(scene.windWindow!.y + 2.4)} L${short(mark.x - 3)} ${short(scene.windWindow!.y + 2.4)} Z`}
              className="meteo-gram-wind-window-in"
            />
          ) : (
            <circle
              key={`ww-${mark.hourIndex}`}
              cx={short(mark.x)}
              cy={short(scene.windWindow!.y)}
              r={2.4}
              className="meteo-gram-wind-window-out"
              fill="none"
              strokeWidth={1.2}
            />
          ),
        )}

      {scene.surfaceTemperatures.map((mark, idx) => (
        <text
          key={`st-${idx}`}
          x={short(mark.x)}
          y={short(mark.y)}
          textAnchor="middle"
          className="meteo-gram-surface-temp meteo-gram-mono"
        >
          {mark.label}
        </text>
      ))}

      {scene.launch && (
        <>
          <line
            x1={plotLeft}
            x2={plotLeft + plotWidth}
            y1={short(scene.launch.y)}
            y2={short(scene.launch.y)}
            className="meteo-gram-launch-line"
            strokeWidth={1}
            strokeDasharray="2 4"
            opacity={0.68}
          />
          <text
            x={plotLeft + 7}
            y={short(scene.launch.y - 6)}
            className="meteo-gram-launch-label meteo-gram-haloed-text"
            strokeWidth={2.5}
          >
            {scene.launch.label}
          </text>
        </>
      )}

      {scene.series.length > 0 && (
        <g clipPath={`url(#${plotClipId})`}>
          {scene.series.map(
            (entry, idx) =>
              entry.bandPath && (
                <path
                  key={`sb-${idx}`}
                  d={entry.bandPath}
                  className={`${entry.className.split(" ")[0]}-band`}
                />
              ),
          )}
          {scene.series.map(
            (entry, idx) =>
              entry.path && (
                <g key={`sl-${idx}`}>
                  <path
                    d={entry.path}
                    className="meteo-gram-halo"
                    fill="none"
                    strokeWidth={short(entry.strokeWidth + 1.8)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray={entry.dash ?? undefined}
                  />
                  <path
                    d={entry.path}
                    className={entry.className}
                    fill="none"
                    strokeWidth={entry.strokeWidth}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray={entry.dash ?? undefined}
                  />
                </g>
              ),
          )}
        </g>
      )}

      {scene.markers.map((marker, idx) => (
        <g key={`mk-${idx}`} transform={`translate(${short(marker.x)} ${short(marker.y)})`}>
          <path d={marker.path} className="meteo-gram-marker-halo" strokeWidth={2.4} />
          <path
            d={marker.path}
            className={
              marker.kind === "wing" ? "meteo-gram-marker-wing" : "meteo-gram-marker-cloud"
            }
            strokeWidth={0.6}
          />
        </g>
      ))}

      {scene.barbs.map((barb, idx) => (
        <BarbGlyph key={`b-${idx}`} barb={barb} />
      ))}

      {scene.stationOverlay && (
        <>
          {scene.stationOverlay.marks.map((mark, idx) => (
            <StationMarkGlyph key={`stn-${idx}`} mark={mark} temperatureUnit={temperatureUnit} />
          ))}
          <text
            x={plotLeft + plotWidth - 6}
            y={plotTop + 12}
            textAnchor="end"
            className="meteo-gram-station-provenance meteo-gram-haloed-text"
            strokeWidth={2.4}
          >
            {scene.stationOverlay.provenanceLabel}
          </text>
        </>
      )}

      {scene.gusts.map((gust, idx) => (
        <text
          key={`g-${idx}`}
          x={short(gust.x)}
          y={short(gust.y)}
          textAnchor="middle"
          className="meteo-gram-gust meteo-gram-haloed-text meteo-gram-mono"
          strokeWidth={2.2}
        >
          {gust.label}
        </text>
      ))}

      {scene.labels.map((label, idx) => (
        <text
          key={`lbl-${idx}`}
          x={short(label.x)}
          y={short(label.y)}
          textAnchor={label.anchor}
          className={`${label.className} meteo-gram-series-label meteo-gram-haloed-text`}
          strokeWidth={2.5}
        >
          {label.text}
        </text>
      ))}
    </>
  );
});

export function MeteogramSvg({
  scene,
  selection,
  idPrefix,
  includeStylesheet = true,
  svgRef,
  onPointerMove,
  onPointerLeave,
  onClick,
}: {
  scene: MeteogramScene;
  selection: SceneSelection | null;
  idPrefix: string;
  includeStylesheet?: boolean;
  svgRef?: { current: SVGSVGElement | null };
  onPointerMove?: (event: PointerEvent<SVGSVGElement>) => void;
  onPointerLeave?: () => void;
  onClick?: (event: MouseEvent<SVGSVGElement>) => void;
}) {
  return (
    <svg
      ref={svgRef}
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${short(scene.width)} ${short(scene.height)}`}
      role="img"
      aria-label={scene.ariaLabel}
      className="meteo-gram"
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      onClick={onClick}
    >
      <MeteogramStaticLayer
        scene={scene}
        idPrefix={idPrefix}
        includeStylesheet={includeStylesheet}
      />
      {selection && (
        <g className="meteo-gram-interactive-layer" pointerEvents="none">
          <rect
            x={short(selection.x)}
            y={short(selection.top)}
            width={short(selection.width)}
            height={short(selection.bottom - selection.top)}
            className="meteo-gram-selection-column"
          />
          <line
            x1={short(selection.centerX)}
            x2={short(selection.centerX)}
            y1={short(selection.top)}
            y2={short(selection.bottom)}
            className="meteo-gram-selection-line"
            strokeWidth={1.2}
            strokeDasharray="3 4"
          />
          {selection.barb && (
            <circle
              cx={short(selection.barb.x)}
              cy={short(selection.barb.y)}
              r={short(12 * selection.barb.scale)}
              className="meteo-gram-selection-ring"
              fill="none"
              strokeWidth={1.4}
            />
          )}
        </g>
      )}
    </svg>
  );
}

export const MeteogramKeySvg = memo(function MeteogramKeySvg({
  spec,
  idPrefix,
  maxWidthPx,
  includeStylesheet = true,
}: {
  spec: KeySpec;
  idPrefix: string;
  maxWidthPx?: number;
  includeStylesheet?: boolean;
}) {
  const layout = layoutKeySpec(spec, { maxWidthPx });
  const hatchId = `${idPrefix}-cloud-hatch`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${short(layout.width)} ${short(layout.height)}`}
      role="img"
      aria-label={layout.ariaLabel}
      className="meteo-gram meteo-gram-key"
    >
      {includeStylesheet && <style>{DEFAULT_STYLESHEET}</style>}
      {layout.hasHatch && (
        <defs>
          <pattern
            id={hatchId}
            width={7}
            height={7}
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <line
              x1={0}
              y1={0}
              x2={0}
              y2={7}
              className="meteo-gram-cloud-hatch-line"
              strokeWidth={1.2}
            />
          </pattern>
        </defs>
      )}
      {layout.rows.map((row, rowIdx) => (
        <g key={`kr-${rowIdx}`}>
          {row.items.map(({ item, x, swatchWidth, labelX }, itemIdx) => {
            const swatchY = row.swatchY;
            const chipY = swatchY - layout.chipHeight / 2;
            return (
              <g key={`ki-${rowIdx}-${itemIdx}`}>
                {item.kind === "series" && (
                  <path
                    d={`M${short(x)} ${short(swatchY)} H${short(x + swatchWidth)}`}
                    className={item.className}
                    fill="none"
                    strokeWidth={layout.swatchStroke}
                    strokeLinecap="round"
                    strokeDasharray={item.dash ?? undefined}
                  />
                )}
                {item.kind === "ramp" && (
                  <>
                    {item.classes.map((className, cIdx) => (
                      <rect
                        key={className}
                        x={short(x + cIdx * layout.rampCellWidth)}
                        y={short(chipY)}
                        width={layout.rampCellWidth}
                        height={layout.chipHeight}
                        className={className}
                      />
                    ))}
                    <rect
                      x={short(x)}
                      y={short(chipY)}
                      width={swatchWidth}
                      height={layout.chipHeight}
                      className="meteo-gram-key-frame"
                      strokeWidth={0.7}
                    />
                  </>
                )}
                {item.kind === "windWindow" && (
                  <>
                    <path
                      d={`M${short(x + layout.chipWidth / 4)} ${short(swatchY - 3.2)} L${short(x + layout.chipWidth / 4 + 3)} ${short(swatchY + 2.4)} L${short(x + layout.chipWidth / 4 - 3)} ${short(swatchY + 2.4)} Z`}
                      className="meteo-gram-wind-window-in"
                    />
                    <circle
                      cx={short(x + (3 * layout.chipWidth) / 4)}
                      cy={short(swatchY)}
                      r={2.4}
                      className="meteo-gram-wind-window-out"
                      fill="none"
                      strokeWidth={1.2}
                    />
                  </>
                )}
                {item.kind === "stationObservation" && (
                  <path
                    d={`M${short(x + layout.chipWidth / 2)} ${short(swatchY - 3.5)} L${short(x + layout.chipWidth / 2 + 3.5)} ${short(swatchY)} L${short(x + layout.chipWidth / 2)} ${short(swatchY + 3.5)} L${short(x + layout.chipWidth / 2 - 3.5)} ${short(swatchY)} Z`}
                    className="meteo-gram-station-anchor"
                    strokeWidth={1.2}
                  />
                )}
                {(item.kind === "hatch" ||
                  item.kind === "band" ||
                  item.kind === "smokeHaze" ||
                  item.kind === "measuredDimming") && (
                  <>
                    <rect
                      x={short(x)}
                      y={short(chipY)}
                      width={layout.chipWidth}
                      height={layout.chipHeight}
                      fill={item.kind === "hatch" ? `url(#${hatchId})` : undefined}
                      className={
                        item.kind === "smokeHaze"
                          ? "meteo-gram-smoke-cell"
                          : item.kind === "measuredDimming"
                            ? "meteo-gram-dim-cell"
                            : item.kind === "band"
                              ? "meteo-gram-key-band"
                              : undefined
                      }
                      opacity={
                        item.kind === "smokeHaze" || item.kind === "measuredDimming"
                          ? 0.5
                          : undefined
                      }
                    />
                    <rect
                      x={short(x)}
                      y={short(chipY)}
                      width={layout.chipWidth}
                      height={layout.chipHeight}
                      className="meteo-gram-key-frame"
                      strokeWidth={0.7}
                    />
                  </>
                )}
                <text x={short(labelX)} y={short(swatchY + 3.5)} className="meteo-gram-key-label">
                  {item.label}
                </text>
              </g>
            );
          })}
        </g>
      ))}
      {layout.stability && (
        <g
          role="img"
          aria-label="Lapse-rate stability ramp: very unstable at the left through strong inversion at the right; boundary values in °C per 1,000 ft"
        >
          <text
            x={layout.stability.titleX}
            y={short(layout.stability.barTop + layout.stability.barHeight / 2 + 3)}
            className="meteo-gram-key-title"
          >
            {layout.stability.title}
          </text>
          {layout.stability.classes.map((entry) => (
            <rect
              key={entry.className}
              x={short(entry.x)}
              y={short(layout.stability!.barTop)}
              width={short(layout.stability!.cellW)}
              height={layout.stability!.barHeight}
              className={`meteo-gram-stab-${entry.className}`}
            >
              <title>{entry.label}</title>
            </rect>
          ))}
          {layout.stability.boundaries.map((boundary, idx) => (
            <text
              key={`kb-${idx}`}
              x={short(boundary.x)}
              y={short(layout.stability!.barTop - 4)}
              textAnchor="middle"
              className="meteo-gram-key-boundary meteo-gram-mono"
            >
              {boundary.label}
            </text>
          ))}
          {layout.stability.groups.map((group, idx) => (
            <text
              key={`kg-${idx}`}
              x={short(group.x)}
              y={short(layout.stability!.barTop + layout.stability!.barHeight / 2 + 3)}
              textAnchor="middle"
              className="meteo-gram-key-group"
              strokeWidth={2}
            >
              {group.label}
            </text>
          ))}
        </g>
      )}
    </svg>
  );
});

function SoundingBarbGlyph({ barb, barbX }: { barb: SoundingBarb; barbX: number }) {
  if (barb.calm) {
    return (
      <circle
        cx={short(barbX)}
        cy={short(barb.y)}
        r={3.6}
        className="meteo-sounding-barb"
        strokeWidth={1.1}
        fill="none"
      />
    );
  }
  return (
    <g
      transform={`translate(${short(barbX)} ${short(barb.y)}) rotate(${short(barb.directionDeg)})`}
    >
      <path
        d={barb.shaftPath}
        className="meteo-sounding-barb"
        strokeWidth={1.3}
        fill="none"
        strokeLinecap="round"
      />
      {barb.pennantPaths.map((p, idx) => (
        <path key={`sp-${idx}`} d={p} className="meteo-sounding-barb-fill" strokeWidth={1} />
      ))}
    </g>
  );
}

const SoundingStaticLayer = memo(function SoundingStaticLayer({
  scene,
  idPrefix,
  includeStylesheet,
}: {
  scene: SoundingScene;
  idPrefix: string;
  includeStylesheet: boolean;
}) {
  const { plotLeft, plotTop, plotWidth, plotHeight, barbX } = scene.scales;
  const plotBottom = plotTop + plotHeight;
  const plotRight = plotLeft + plotWidth;
  const plotClipId = `${idPrefix}-plot-clip`;
  const useFeet = scene.units?.altitude === "ft";
  const pUnit = scene.units?.pressure ?? "hPa";

  return (
    <>
      {includeStylesheet && <style>{DEFAULT_SOUNDING_STYLESHEET}</style>}
      <defs>
        <clipPath id={plotClipId}>
          <rect x={plotLeft} y={plotTop} width={plotWidth} height={plotHeight} />
        </clipPath>
      </defs>

      <rect
        x={plotLeft}
        y={plotTop}
        width={plotWidth}
        height={plotHeight}
        className="meteo-sounding-frame"
      />

      {scene.axes.altitude.map((tick, idx) => (
        <g key={`sa-${idx}`}>
          <line
            x1={plotLeft}
            y1={short(tick.y)}
            x2={plotRight}
            y2={short(tick.y)}
            className="meteo-sounding-gridline"
            strokeWidth={1}
            opacity={0.28}
          />
          <text
            x={plotLeft - 8}
            y={short(tick.y + 3)}
            textAnchor="end"
            className="meteo-sounding-tick"
          >
            {useFeet ? tick.labelFeet : tick.labelMetres}
          </text>
        </g>
      ))}

      <text x={plotRight + 8} y={plotTop - 6} className="meteo-sounding-unit meteo-sounding-mono">
        {pressureUnitLabel(pUnit)}
      </text>
      {scene.axes.pressureAltitude.map(
        (tick, idx) =>
          tick.pressureHpa !== null && (
            <g key={`sp-${idx}`}>
              <line
                x1={plotRight}
                y1={short(tick.y)}
                x2={plotRight + 4}
                y2={short(tick.y)}
                className="meteo-sounding-gridline"
                strokeWidth={1}
                opacity={0.6}
              />
              <text
                x={plotRight + 8}
                y={short(tick.y + 3)}
                className="meteo-sounding-tick meteo-sounding-mono"
                opacity={0.7}
              >
                {pUnit === "kPa"
                  ? String(Math.round(convertPressure(tick.pressureHpa, "kPa") * 10) / 10)
                  : String(tick.pressureHpa)}
              </text>
            </g>
          ),
      )}

      {scene.axes.temperature.map((tick, idx) => (
        <g key={`st-${idx}`}>
          <line
            x1={short(tick.x)}
            x2={short(tick.x)}
            y1={plotTop}
            y2={plotBottom}
            className="meteo-sounding-gridline"
            strokeWidth={0.6}
            opacity={0.12}
          />
          <text
            x={short(tick.x)}
            y={plotBottom + 16}
            textAnchor="middle"
            className="meteo-sounding-tick meteo-sounding-mono"
          >
            {tick.label}
          </text>
        </g>
      ))}
      <text
        x={short(plotLeft + plotWidth / 2)}
        y={plotBottom + 30}
        textAnchor="middle"
        className="meteo-sounding-unit"
      >
        {temperatureUnitLabel(scene.units?.temperature ?? "C")}
      </text>
      {scene.barbs.length > 0 && (
        <text
          x={short(barbX)}
          y={plotTop - 6}
          textAnchor="middle"
          className="meteo-sounding-unit meteo-sounding-mono"
        >
          {speedUnitLabel(scene.units?.speed ?? "kmh")}
        </text>
      )}

      <g clipPath={`url(#${plotClipId})`}>
        {scene.adiabats.dry.map((curve, idx) => (
          <path
            key={`da-${idx}`}
            d={curve.path}
            className="meteo-sounding-dry-adiabat"
            strokeWidth={0.8}
          />
        ))}
        {scene.adiabats.moist.map((curve, idx) => (
          <path
            key={`ma-${idx}`}
            d={curve.path}
            className="meteo-sounding-moist-adiabat"
            strokeWidth={0.8}
          />
        ))}
        {scene.buoyancy?.positivePath && (
          <path d={scene.buoyancy.positivePath} className="meteo-sounding-buoyancy-pos" />
        )}
        {scene.buoyancy?.negativePath && (
          <path d={scene.buoyancy.negativePath} className="meteo-sounding-buoyancy-neg" />
        )}
        {scene.triggerTemperature && (
          <path
            d={scene.triggerTemperature.path}
            className="meteo-sounding-trigger-line"
            strokeWidth={1.2}
          />
        )}
        {scene.marks.map((mark) => (
          <g key={mark.key}>
            {mark.band && (
              <rect
                x={plotLeft}
                y={short(mark.band.yHigh)}
                width={plotWidth}
                height={short(Math.max(0, mark.band.yLow - mark.band.yHigh))}
                className={`${mark.className}-band`}
              />
            )}
            <line
              x1={plotLeft}
              x2={plotRight}
              y1={short(mark.y)}
              y2={short(mark.y)}
              className={mark.className}
              strokeWidth={1.3}
              strokeDasharray={mark.dash ?? undefined}
            />
          </g>
        ))}
        {scene.traces.map(
          (trace) =>
            trace.bandPath && (
              <path
                key={`tb-${trace.key}`}
                d={trace.bandPath}
                className={`${trace.className}-band`}
              />
            ),
        )}
        {scene.traces
          .filter((trace) => trace.key === "parcel" && trace.segmentPath !== "")
          .map((trace) => (
            <path
              key={`tp-${trace.key}`}
              d={trace.segmentPath}
              className={trace.className}
              fill="none"
              strokeWidth={trace.strokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={trace.dash ?? undefined}
            />
          ))}
        {scene.traces
          .filter((trace) => trace.key !== "parcel" && trace.segmentPath !== "")
          .map((trace) => (
            <path
              key={`te-${trace.key}`}
              d={trace.segmentPath}
              className={trace.className}
              fill="none"
              strokeWidth={trace.strokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={trace.dash ?? undefined}
            />
          ))}
        {scene.traces
          .filter((trace) => trace.key !== "parcel")
          .flatMap((trace) =>
            trace.samples.map((sample, idx) => (
              <circle
                key={`td-${trace.key}-${idx}`}
                cx={short(sample.x)}
                cy={short(sample.y)}
                r={2.75}
                className={`${trace.className}-dot`}
                strokeWidth={2}
              />
            )),
          )}
        {scene.lcl && (
          <circle
            cx={short(scene.lcl.x)}
            cy={short(scene.lcl.y)}
            r={3.2}
            className="meteo-sounding-lcl"
            strokeWidth={1.2}
          />
        )}
      </g>

      {scene.markLabels.map((label) => (
        <g key={`ml-${label.key}`}>
          {label.leader && (
            <line
              x1={short(label.leader.x)}
              x2={short(label.leader.x)}
              y1={short(label.leader.y1)}
              y2={short(label.leader.y2)}
              className={label.className}
              strokeWidth={1}
            />
          )}
          <text
            x={short(label.x)}
            y={short(label.y)}
            textAnchor={label.anchor}
            className="meteo-sounding-mark-label meteo-sounding-haloed-text"
            strokeWidth={2.5}
          >
            {label.text}
          </text>
        </g>
      ))}

      {scene.traces.map((trace) => (
        <g key={`tl-${trace.key}`}>
          <line
            x1={short(trace.label.chip.x1)}
            x2={short(trace.label.chip.x2)}
            y1={short(trace.label.chip.y)}
            y2={short(trace.label.chip.y)}
            className={trace.className}
            strokeWidth={trace.strokeWidth}
            strokeLinecap="round"
            strokeDasharray={trace.dash ?? undefined}
          />
          <text
            x={short(trace.label.x)}
            y={short(trace.label.y)}
            textAnchor={trace.label.anchor}
            className="meteo-sounding-trace-label meteo-sounding-haloed-text"
            strokeWidth={2.5}
          >
            {trace.label.text}
          </text>
        </g>
      ))}

      {scene.triggerTemperature && (
        <g>
          <path
            d={`M${short(scene.triggerTemperature.x)} ${short(scene.triggerTemperature.y - 5)} L${short(scene.triggerTemperature.x + 4)} ${short(scene.triggerTemperature.y + 2)} L${short(scene.triggerTemperature.x - 4)} ${short(scene.triggerTemperature.y + 2)} Z`}
            className="meteo-sounding-trigger"
            strokeWidth={1.1}
          />
          <text
            x={short(scene.triggerTemperature.labelPlacement.x)}
            y={short(scene.triggerTemperature.labelPlacement.y)}
            textAnchor={scene.triggerTemperature.labelPlacement.anchor}
            className="meteo-sounding-trigger-label meteo-sounding-haloed-text meteo-sounding-mono"
            strokeWidth={2.4}
          >
            {scene.triggerTemperature.label}
          </text>
        </g>
      )}

      {scene.barbs.map((barb, idx) => (
        <SoundingBarbGlyph key={`sb-${idx}`} barb={barb} barbX={barbX} />
      ))}

      <text
        x={short(plotLeft + plotWidth / 2)}
        y={scene.height - 5}
        textAnchor="middle"
        className="meteo-sounding-note"
      >
        {scene.capNote}
      </text>
    </>
  );
});

export function SoundingSvg({
  scene,
  selection,
  idPrefix,
  includeStylesheet = true,
  svgRef,
  onPointerMove,
  onPointerLeave,
  onClick,
}: {
  scene: SoundingScene;
  selection: SoundingSelection | null;
  idPrefix: string;
  includeStylesheet?: boolean;
  svgRef?: { current: SVGSVGElement | null };
  onPointerMove?: (event: PointerEvent<SVGSVGElement>) => void;
  onPointerLeave?: () => void;
  onClick?: (event: MouseEvent<SVGSVGElement>) => void;
}) {
  return (
    <svg
      ref={svgRef}
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${short(scene.width)} ${short(scene.height)}`}
      role="img"
      aria-label={scene.ariaLabel}
      className="meteo-sounding"
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      onClick={onClick}
    >
      <SoundingStaticLayer
        scene={scene}
        idPrefix={idPrefix}
        includeStylesheet={includeStylesheet}
      />
      {selection && (
        <g className="meteo-sounding-interactive-layer" pointerEvents="none">
          <line
            x1={short(selection.x1)}
            x2={short(selection.x2)}
            y1={short(selection.y)}
            y2={short(selection.y)}
            className="meteo-sounding-selection-line"
            strokeWidth={1.2}
            strokeDasharray="3 4"
          />
          {selection.barb && (
            <circle
              cx={short(scene.scales.barbX)}
              cy={short(selection.barb.y)}
              r={11}
              className="meteo-sounding-selection-ring"
              strokeWidth={1.4}
            />
          )}
        </g>
      )}
    </svg>
  );
}

const HodographStaticLayer = memo(function HodographStaticLayer({
  scene,
  idPrefix,
  includeStylesheet,
}: {
  scene: HodographScene;
  idPrefix: string;
  includeStylesheet: boolean;
}) {
  const { cx, cy, radius } = scene.scales;
  const clipId = `${idPrefix}-dial-clip`;

  return (
    <>
      {includeStylesheet && <style>{DEFAULT_HODOGRAPH_STYLESHEET}</style>}
      <defs>
        <clipPath id={clipId}>
          <circle cx={short(cx)} cy={short(cy)} r={short(radius + 2)} />
        </clipPath>
      </defs>
      <circle
        cx={short(cx)}
        cy={short(cy)}
        r={short(radius)}
        className="meteo-hodo-face"
        strokeWidth={1}
      />
      <line
        x1={short(cx - radius)}
        x2={short(cx + radius)}
        y1={short(cy)}
        y2={short(cy)}
        className="meteo-hodo-axis"
        strokeWidth={0.7}
        opacity={0.35}
      />
      <line
        x1={short(cx)}
        x2={short(cx)}
        y1={short(cy - radius)}
        y2={short(cy + radius)}
        className="meteo-hodo-axis"
        strokeWidth={0.7}
        opacity={0.35}
      />
      {scene.rings.map((ring) => (
        <g key={ring.speedDisplay}>
          <circle
            cx={short(cx)}
            cy={short(cy)}
            r={short(ring.r)}
            className="meteo-hodo-ring"
            strokeWidth={0.7}
            strokeDasharray="2 3"
            opacity={0.45}
          />
          <text
            x={short(cx + ring.r * 0.707 + 3)}
            y={short(cy - ring.r * 0.707 + 3)}
            className="meteo-hodo-ring-label meteo-hodo-mono meteo-hodo-haloed-text"
            strokeWidth={2}
          >
            {ring.label}
          </text>
        </g>
      ))}
      <text
        x={short(scene.width - 10)}
        y={16}
        textAnchor="end"
        className="meteo-hodo-ring-label meteo-hodo-mono"
      >
        {scene.speedUnitLabel}
      </text>
      {scene.cardinals.map((cardinal) => (
        <text
          key={cardinal.label}
          x={short(cardinal.x)}
          y={short(cardinal.y)}
          textAnchor={cardinal.anchor}
          className="meteo-hodo-cardinal"
        >
          {cardinal.label}
        </text>
      ))}
      <g clipPath={`url(#${clipId})`}>
        {scene.curvePath && (
          <path
            d={scene.curvePath}
            className="meteo-hodo-curve"
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {scene.shearSegments
          .filter((seg) => seg.severity !== "light")
          .map((seg, idx) => (
            <line
              key={`sh-${idx}`}
              x1={short(seg.x1)}
              y1={short(seg.y1)}
              x2={short(seg.x2)}
              y2={short(seg.y2)}
              className={`meteo-hodo-shear-${seg.severity}`}
              strokeWidth={seg.severity === "strong" ? 3.2 : 2.4}
              strokeLinecap="round"
              opacity={0.45}
            />
          ))}
        {scene.climbBand?.path && (
          <path
            d={scene.climbBand.path}
            className="meteo-hodo-climb"
            strokeWidth={2.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {scene.climbBand?.shearVector && (
          <>
            <path
              d={scene.climbBand.shearVector.shaftPath}
              className="meteo-hodo-shear-vector"
              strokeWidth={1.6}
              strokeDasharray="4 3"
            />
            {scene.climbBand.shearVector.arrowHeadPath && (
              <path
                d={scene.climbBand.shearVector.arrowHeadPath}
                className="meteo-hodo-shear-head"
              />
            )}
          </>
        )}
        {scene.points.map((point) => (
          <circle
            key={point.index}
            cx={short(point.x)}
            cy={short(point.y)}
            r={point.surface ? 3.5 : point.inClimbBand ? 3 : 2.5}
            className={
              point.surface
                ? "meteo-hodo-point-surface"
                : point.inClimbBand
                  ? "meteo-hodo-point-climb"
                  : "meteo-hodo-point"
            }
            strokeWidth={1.4}
          />
        ))}
      </g>
      {scene.points
        .filter((point) => point.showLabel)
        .map((point) => {
          const rightSide = point.x >= cx;
          return (
            <text
              key={`pl-${point.index}`}
              x={short(point.x + (rightSide ? 6 : -6))}
              y={short(point.y + 3)}
              textAnchor={rightSide ? "start" : "end"}
              className="meteo-hodo-point-label meteo-hodo-mono meteo-hodo-haloed-text"
              strokeWidth={2.4}
            >
              {point.label}
            </text>
          );
        })}
      <text
        x={short(scene.width / 2)}
        y={short(scene.height - 8)}
        textAnchor="middle"
        className="meteo-hodo-note"
      >
        {scene.capNote}
      </text>
    </>
  );
});

export function HodographSvg({
  scene,
  selection,
  idPrefix,
  includeStylesheet = true,
  svgRef,
  onPointerMove,
  onPointerLeave,
  onClick,
}: {
  scene: HodographScene;
  selection: HodographSelection | null;
  idPrefix: string;
  includeStylesheet?: boolean;
  svgRef?: { current: SVGSVGElement | null };
  onPointerMove?: (event: PointerEvent<SVGSVGElement>) => void;
  onPointerLeave?: () => void;
  onClick?: (event: MouseEvent<SVGSVGElement>) => void;
}) {
  return (
    <svg
      ref={svgRef}
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${short(scene.width)} ${short(scene.height)}`}
      role="img"
      aria-label={scene.ariaLabel}
      className="meteo-hodo"
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      onClick={onClick}
    >
      <HodographStaticLayer
        scene={scene}
        idPrefix={idPrefix}
        includeStylesheet={includeStylesheet}
      />
      {selection && (
        <circle
          cx={short(selection.point.x)}
          cy={short(selection.point.y)}
          r={7.5}
          className="meteo-hodo-selection-ring"
          strokeWidth={1.6}
          pointerEvents="none"
        />
      )}
    </svg>
  );
}

function boardSpeed(speedMps: number, unit: SpeedUnit): string {
  const val = convertSpeed(speedMps, unit);
  return unit === "mps" ? String(Math.round(val * 10) / 10) : String(Math.round(val));
}

function boardAlt(altitudeM: number, unit: AltitudeUnit): string {
  return `${Math.round(convertAltitude(altitudeM, unit))} ${altitudeUnitLabel(unit)}`;
}

function boardClock(at: { local: string }): string {
  return at.local.slice(11);
}

function boardVoteText(vote: CompareBoardVote, altUnit: AltitudeUnit): string | null {
  switch (vote.kind) {
    case "window":
      return null;
    case "quiet":
      return `quiet — ${vote.failed.join(", ")}`;
    case "abstained":
      return vote.reason === "outOfHorizon" ? "no call — out of horizon" : "no call — partial day";
    case "benched":
      return `not counted — terrain ${short(convertAltitude(vote.deltaM, altUnit))} ${altitudeUnitLabel(altUnit)}`;
  }
}

function boardStormHeadline(row: CompareBoardRow): string[] {
  const storms = row.storms;
  if (!storms) return ["—"];
  const cape = `CAPE ${Math.round(storms.peakCapeJkg)} J/kg`;
  let headline: string;
  switch (storms.verdict) {
    case "capBreaks": {
      const cb = storms.capBreak!;
      headline =
        cb.kind === "between"
          ? `breaks ${boardClock(cb.start)}–${boardClock(cb.end)}`
          : cb.kind === "alreadyOpenAt"
            ? `open from ${boardClock(cb.start)}`
            : `breaks ${boardClock(cb.start)}`;
      break;
    }
    case "cappedAllDay":
      headline = storms.cadence === "multiHour" ? "capped at all samples" : "capped all day";
      break;
    case "openButWeak":
      headline = "open, little energy";
      break;
    case "noInstability":
      headline = "no instability";
      break;
    case "capUnjudgeable":
      headline = "no CIN data";
      break;
  }
  return [headline, cape];
}

export function CompareBoardSvg({
  scene,
  units,
  selectedModel,
  modelLabels,
  selectableModels,
  idPrefix,
  includeStylesheet = true,
  onSelectModel,
}: {
  scene: CompareBoardScene;
  units?: DisplayUnits;
  selectedModel?: string | null;
  modelLabels?: Readonly<Record<string, string>>;
  selectableModels?: ReadonlySet<string> | ((model: string, row: CompareBoardRow) => boolean);
  idPrefix: string;
  includeStylesheet?: boolean;
  onSelectModel?: (model: string, row: CompareBoardRow) => void;
}) {
  const speedUnit: SpeedUnit = units?.speed ?? scene.units?.speed ?? "mps";
  const altUnit: AltitudeUnit = units?.altitude ?? scene.units?.altitude ?? "m";
  const sUnit = speedUnitLabel(speedUnit);
  const aUnit = altitudeUnitLabel(altUnit);
  const { width, height } = compareBoardDimensions(scene);
  const {
    cols,
    headHeight,
    rowHeight,
    laneTop,
    laneHeight,
    barTop,
    barHeight,
    limitTops,
    limitHeight,
  } = COMPARE_BOARD_LAYOUT;
  const laneX = (fraction: number) => cols.lane.x + fraction * cols.lane.w;
  const titleId = `${idPrefix}-title`;

  const isRowSelectable = (row: CompareBoardRow): boolean => {
    if (!onSelectModel) return false;
    if (selectableModels === undefined) return true;
    if (typeof selectableModels === "function") return selectableModels(row.model, row);
    return selectableModels.has(row.model);
  };

  const handleRowKeyDown = (event: KeyboardEvent<SVGGElement>, row: CompareBoardRow) => {
    if (!isRowSelectable(row)) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelectModel?.(row.model, row);
    }
  };

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-labelledby={titleId}
      className="meteo-board"
    >
      <title id={titleId}>
        {`Compare board — ${scene.dateKey} (${scene.timeZone}), ${scene.rows.length} member${scene.rows.length === 1 ? "" : "s"}`}
      </title>
      {includeStylesheet && <style>{DEFAULT_BOARD_STYLESHEET}</style>}
      <rect x={0.5} y={0.5} width={width - 1} height={height - 1} className="meteo-board-frame" />

      <text x={cols.model.x} y={19} className="meteo-board-head">
        MODEL
      </text>
      <text x={cols.launch.x} y={19} className="meteo-board-head">{`LAUNCH ${sUnit}`}</text>
      <text x={cols.gust.x} y={19} className="meteo-board-head">{`GUST ${sUnit}`}</text>
      <text x={cols.aloft.x} y={19} className="meteo-board-head">{`ALOFT ${sUnit}`}</text>
      <text x={cols.top.x} y={19} className="meteo-board-head">{`TOP ${aUnit}`}</text>
      <text x={cols.storms.x} y={19} className="meteo-board-head">
        STORMS
      </text>
      {scene.axis.ticks.map((tick) => (
        <text
          key={tick.hour}
          x={short(laneX(tick.x))}
          y={19}
          textAnchor="middle"
          className="meteo-board-hour"
        >
          {String(tick.hour).padStart(2, "0")}
        </text>
      ))}

      {scene.rows.map((row, index) => {
        const rowY = headHeight + index * rowHeight;
        const isSelected =
          selectedModel != null && (selectedModel === row.model || selectedModel === row.member);
        const note = boardVoteText(row.vote, altUnit);
        const noteLines: Array<{ content: string; className: string }> = [];
        if (row.kind === "ensemble")
          noteLines.push({ content: "ENSEMBLE", className: "meteo-board-kind" });
        if (note) noteLines.push({ content: note, className: "meteo-board-note" });

        const launchLines = row.launch
          ? [
              `${row.launch.start.directionDeg === null ? `· ${boardSpeed(row.launch.start.speedMps, speedUnit)}` : `${Math.round(row.launch.start.directionDeg)}° ${boardSpeed(row.launch.start.speedMps, speedUnit)}`} → ${row.launch.end.directionDeg === null ? `· ${boardSpeed(row.launch.end.speedMps, speedUnit)}` : `${Math.round(row.launch.end.directionDeg)}° ${boardSpeed(row.launch.end.speedMps, speedUnit)}`} ${sUnit}`,
              ...(row.launch.netVeerDeg === null
                ? []
                : [`veer ${Math.round(row.launch.netVeerDeg)}°`]),
            ]
          : ["—"];
        const gustLines = row.gust
          ? [
              `${boardSpeed(row.gust.gustMps, speedUnit)}${row.gust.semantics === "hourMax" ? " hr-max" : row.gust.semantics === "instant" ? " inst" : ""}`,
            ]
          : ["—"];
        const aloftLines = row.aloft
          ? [
              `${boardSpeed(row.aloft.windMps, speedUnit)} @ ${boardAlt(row.aloft.heightM, altUnit)}`,
            ]
          : ["—"];
        const topLines = row.top
          ? [
              boardAlt(row.top.liftTopM, altUnit),
              ...(row.top.cloudCapped === true ? ["cloud base"] : []),
            ]
          : ["—"];
        const stormLines = boardStormHeadline(row);

        const displayLabel = modelLabels?.[row.model] ?? row.model;
        const selectable = isRowSelectable(row);

        return (
          <g
            key={row.member}
            data-model={row.model}
            className={
              selectable ? "meteo-board-row meteo-briefing-compare-row" : "meteo-board-row"
            }
            role={selectable ? "button" : undefined}
            tabIndex={selectable ? 0 : undefined}
            aria-label={selectable ? `Select model ${displayLabel}` : undefined}
            aria-pressed={selectable ? isSelected : undefined}
            onClick={selectable ? () => onSelectModel!(row.model, row) : undefined}
            onKeyDown={selectable ? (event) => handleRowKeyDown(event, row) : undefined}
          >
            <rect
              x={1}
              y={rowY}
              width={width - 2}
              height={rowHeight}
              fill="transparent"
              className={isSelected ? "meteo-board-row-selected" : undefined}
            />
            <text x={cols.model.x} y={rowY + 20} className="meteo-board-model">
              {displayLabel}
            </text>
            {noteLines.map((line, lIdx) => (
              <text
                key={lIdx}
                x={cols.model.x}
                y={rowY + 32 + lIdx * 11}
                className={line.className}
              >
                {line.content}
              </text>
            ))}

            <rect
              x={cols.lane.x}
              y={rowY + laneTop}
              width={cols.lane.w}
              height={laneHeight}
              className="meteo-board-lane"
            />
            {scene.axis.ticks.map((tick) => (
              <line
                key={tick.hour}
                x1={short(laneX(tick.x))}
                y1={rowY + laneTop}
                x2={short(laneX(tick.x))}
                y2={rowY + laneTop + laneHeight}
                className="meteo-board-tick"
              />
            ))}
            {row.windows.map((win, wIdx) => {
              const x0 = laneX(win.x0);
              const x1 = laneX(win.x1);
              return (
                <g key={`w-${wIdx}`}>
                  <rect
                    x={short(x0)}
                    y={rowY + barTop}
                    width={short(Math.max(1, x1 - x0))}
                    height={barHeight}
                    className="meteo-board-window"
                  />
                  {win.clippedAtStart && (
                    <path
                      d={`M${short(x0 + 2)} ${rowY + barTop - 2} L${short(x0 - 2)} ${rowY + barTop + barHeight / 2} L${short(x0 + 2)} ${rowY + barTop + barHeight + 2}`}
                      className="meteo-board-window-clip"
                    />
                  )}
                  {win.clippedAtEnd && (
                    <path
                      d={`M${short(x1 - 2)} ${rowY + barTop - 2} L${short(x1 + 2)} ${rowY + barTop + barHeight / 2} L${short(x1 - 2)} ${rowY + barTop + barHeight + 2}`}
                      className="meteo-board-window-clip"
                    />
                  )}
                </g>
              );
            })}
            {row.exceedances.flatMap((exc) =>
              exc.runs.map((run, rIdx) => (
                <rect
                  key={`${exc.quantity}-${rIdx}`}
                  x={short(laneX(run.x0))}
                  y={rowY + limitTops[exc.quantity]}
                  width={short(Math.max(1, laneX(run.x1) - laneX(run.x0)))}
                  height={limitHeight}
                  className={`meteo-board-limit meteo-board-limit-${exc.quantity}`}
                />
              )),
            )}
            {row.storms?.capBreak && (
              <g>
                {row.storms.capBreak.kind === "between" && (
                  <rect
                    x={short(laneX(row.storms.capBreak.x0))}
                    y={rowY + laneTop}
                    width={short(
                      Math.max(1, laneX(row.storms.capBreak.x1) - laneX(row.storms.capBreak.x0)),
                    )}
                    height={4}
                    className="meteo-board-cap-span"
                  />
                )}
                <path
                  d={`M${short(laneX(row.storms.capBreak.x0))} ${rowY + laneTop} l3.5 0 l-2 4 l3 0 l-5 6 l1.5 -4.5 l-3 0 z`}
                  className="meteo-board-cap"
                />
              </g>
            )}
            {row.rainStart && (
              <path
                d={`M${short(laneX(row.rainStart.x))} ${rowY + laneTop + laneHeight - 8} l2.4 4 a2.8 2.8 0 1 1 -4.8 0 z`}
                className="meteo-board-rain"
              />
            )}

            {launchLines.map((line, idx) => (
              <text
                key={`lc-${idx}`}
                x={cols.launch.x}
                y={rowY + 24 + idx * 13}
                className={
                  !row.launch
                    ? "meteo-board-cell-blank"
                    : row.overCeiling.surfaceWind
                      ? "meteo-board-cell-over"
                      : "meteo-board-cell"
                }
              >
                {line}
              </text>
            ))}
            {gustLines.map((line, idx) => (
              <text
                key={`gc-${idx}`}
                x={cols.gust.x}
                y={rowY + 24 + idx * 13}
                className={
                  !row.gust
                    ? "meteo-board-cell-blank"
                    : row.overCeiling.gust
                      ? "meteo-board-cell-over"
                      : "meteo-board-cell"
                }
              >
                {line}
              </text>
            ))}
            {aloftLines.map((line, idx) => (
              <text
                key={`ac-${idx}`}
                x={cols.aloft.x}
                y={rowY + 24 + idx * 13}
                className={
                  !row.aloft
                    ? "meteo-board-cell-blank"
                    : row.overCeiling.bandWind
                      ? "meteo-board-cell-over"
                      : "meteo-board-cell"
                }
              >
                {line}
              </text>
            ))}
            {topLines.map((line, idx) => (
              <text
                key={`tc-${idx}`}
                x={cols.top.x}
                y={rowY + 24 + idx * 13}
                className={!row.top ? "meteo-board-cell-blank" : "meteo-board-cell"}
              >
                {line}
              </text>
            ))}
            {stormLines.map((line, idx) => (
              <text
                key={`sc-${idx}`}
                x={cols.storms.x}
                y={rowY + 24 + idx * 13}
                className={!row.storms ? "meteo-board-cell-blank" : "meteo-board-cell"}
              >
                {line}
              </text>
            ))}
          </g>
        );
      })}
    </svg>
  );
}
