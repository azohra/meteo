import { describe, expect, it } from "vitest";
import { segmentIntersectsBox } from "../src/sounding/scene/labels.js";
import {
  boxesOverlap,
  buildSoundingScene,
  renderSoundingSvg,
  solveLabelRows,
  solveVerticalLabels,
  type LabelBox,
  type SoundingScene,
} from "../src/sounding.js";
import { deterministicSceneProfile, SCENE_LAUNCH } from "./scene-fixtures.js";
import { dryNeutralProfile } from "./sounding-fixtures.js";

const MARK_LABEL_MIN_GAP = 12;

describe("solveVerticalLabels", () => {
  it("stacks coincident labels to the minimum gap and flags the nudged one for a leader", () => {
    // The field case that demanded the solver: cloud base 2888 m and
    // LCL 2897 m — 9 m apart, ~1.6 px on a default plot.
    const placed = solveVerticalLabels(
      [
        { id: "cloudBase", trueY: 201.6 },
        { id: "lcl", trueY: 200 },
      ],
      { minGapPx: MARK_LABEL_MIN_GAP, topY: 30, bottomY: 500 },
    );
    expect(placed.map((entry) => entry.id)).toEqual(["lcl", "cloudBase"]);
    expect(placed[1].y - placed[0].y).toBeCloseTo(MARK_LABEL_MIN_GAP, 6);
    expect(placed[0].y).toBe(200); // the upper label keeps its true y
    expect(placed[0].leader).toBe(false);
    expect(placed[1].y).toBeCloseTo(212, 6); // nudged 10.4 px — beyond the 4 px threshold
    expect(placed[1].leader).toBe(true);
  });

  it("keeps a label within the threshold leader-free and is order-independent", () => {
    const forward = solveVerticalLabels(
      [
        { id: "a", trueY: 100 },
        { id: "b", trueY: 108 },
      ],
      { minGapPx: MARK_LABEL_MIN_GAP, topY: 30, bottomY: 500 },
    );
    const reversed = solveVerticalLabels(
      [
        { id: "b", trueY: 108 },
        { id: "a", trueY: 100 },
      ],
      { minGapPx: MARK_LABEL_MIN_GAP, topY: 30, bottomY: 500 },
    );
    expect(reversed).toEqual(forward);
    expect(forward[1].y - forward[0].y).toBeCloseTo(MARK_LABEL_MIN_GAP, 6);
    expect(forward[1].y).toBeCloseTo(112, 6); // moved 4 px — at the threshold, no leader
    expect(forward[1].leader).toBe(false);
  });

  it("walks a stack back up when it runs past the bottom bound", () => {
    const placed = solveVerticalLabels(
      [
        { id: "a", trueY: 494 },
        { id: "b", trueY: 496 },
        { id: "c", trueY: 498 },
      ],
      { minGapPx: MARK_LABEL_MIN_GAP, topY: 30, bottomY: 500 },
    );
    expect(placed.map((entry) => entry.y)).toEqual([476, 488, 500]);
    expect(placed.every((entry) => entry.y <= 500)).toBe(true);
  });

  it("breaks exact ties by id, so coincident marks place identically every build", () => {
    const placed = solveVerticalLabels(
      [
        { id: "z", trueY: 250 },
        { id: "a", trueY: 250 },
      ],
      { minGapPx: MARK_LABEL_MIN_GAP, topY: 30, bottomY: 500 },
    );
    expect(placed.map((entry) => entry.id)).toEqual(["a", "z"]);
  });
});

describe("solveLabelRows", () => {
  it("climbs a colliding label one row up — the parcel starts on the temperature trace", () => {
    const placed = solveLabelRows(
      [
        { id: "temperature", naturalX: 300, widthPx: 84 },
        { id: "parcel", naturalX: 300, widthPx: 55 },
        { id: "dewPoint", naturalX: 120, widthPx: 71 },
      ],
      { minX: 52, maxX: 400, gapPx: 10 },
    );
    const byId = new Map(placed.map((entry) => [entry.id, entry]));
    expect(byId.get("dewPoint")?.row).toBe(0);
    expect(byId.get("parcel")?.row).toBe(0);
    expect(byId.get("temperature")?.row).toBe(1); // same wish as parcel, sorted after it by id
  });

  it("clamps a label into the lane instead of overflowing it", () => {
    const placed = solveLabelRows([{ id: "temperature", naturalX: 380, widthPx: 84 }], {
      minX: 52,
      maxX: 400,
      gapPx: 10,
    });
    expect(placed[0].x).toBe(400 - 84);
  });
});

describe("scene label placement", () => {
  function scene(): SoundingScene {
    const built = buildSoundingScene(deterministicSceneProfile(), {
      validAt: "2026-08-09T17:00:00Z",
      launch: SCENE_LAUNCH,
    });
    expect(built).not.toBeNull();
    return built as SoundingScene;
  }

  it("places the inline trace legend cleanly above plotTop without crossing curves or launch line", () => {
    const built = scene();
    const labels = new Map(built.traces.map((trace) => [trace.key, trace.label]));
    expect(labels.get("temperature")?.text).toBe("Temperature");
    expect(labels.get("dewPoint")?.text).toBe("Dew point");
    expect(labels.get("parcel")?.text).toBe("Parcel");
    for (const trace of built.traces) {
      expect(trace.label.y).toBeLessThan(built.scales.plotTop);
      // The chip sits before the word and wears the trace's own class.
      expect(trace.label.chip.x2).toBeLessThan(trace.label.x);
    }
    // Legend items never overlap each other horizontally or vertically.
    const boxes: LabelBox[] = built.traces.map((trace) => ({
      x1: trace.label.chip.x1,
      x2: trace.label.x + Math.ceil(trace.label.text.length * 6.1),
      y1: trace.label.y - 10,
      y2: trace.label.y + 3,
    }));
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        expect(boxesOverlap(boxes[i], boxes[j])).toBe(false);
      }
    }
  });

  it("solves every mark and LCL label apart, sides chosen away from the traces", () => {
    const built = scene();
    expect(built.markLabels.map((entry) => entry.key).sort()).toEqual(
      ["boundaryLayerTop", "cloudBase", "launch", "lcl", "usableLiftTop"].sort(),
    );
    for (const side of ["start", "end"] as const) {
      const group = built.markLabels
        .filter((entry) => entry.anchor === side)
        .sort((left, right) => left.y - right.y);
      for (let index = 1; index < group.length; index += 1) {
        expect(group[index].y - group[index - 1].y).toBeGreaterThanOrEqual(
          MARK_LABEL_MIN_GAP - 1e-6,
        );
      }
    }
    for (const entry of built.markLabels) {
      if (entry.leader === null) {
        // Unnudged labels hang just above their own line.
        expect(Math.abs(entry.y + 4 - entry.trueY)).toBeLessThanOrEqual(4);
      } else {
        expect(entry.leader.y1).toBeCloseTo(entry.trueY, 6);
      }
    }
  });

  it("stacks a cloud-base line and an LCL nine metres apart instead of overprinting them", () => {
    // First build finds where this column's LCL lands; the second parks the
    // cloud-base mark 9 m below it — the coincidence the redesign was
    // demanded over (cloud base 2888 m vs LCL 2897 m).
    const moist = (cloudBaseM: number | null) => {
      const base = dryNeutralProfile();
      const hour = base.hours[0];
      return {
        ...base,
        hours: [
          {
            ...hour,
            // 4 degC of dew-point depression at the 20 degC fixture surface
            // puts the LCL a few hundred metres up, inside the column.
            surface: { ...hour.surface, dewPointC: 16 },
            derived: {
              ...hour.derived,
              ...(cloudBaseM === null ? {} : { cloudBaseM }),
            },
          },
        ],
      };
    };
    const probe = buildSoundingScene(moist(null), { validAt: "2026-08-09T18:00:00Z" });
    expect(probe?.lcl).not.toBeNull();
    const lclM = probe!.lcl!.altitudeM;
    const built = buildSoundingScene(moist(lclM - 9), { validAt: "2026-08-09T18:00:00Z" });
    expect(built).not.toBeNull();
    const cloudBase = built!.markLabels.find((entry) => entry.key === "cloudBase");
    const lcl = built!.markLabels.find((entry) => entry.key === "lcl");
    expect(cloudBase).toBeDefined();
    expect(lcl).toBeDefined();
    if (cloudBase!.anchor === lcl!.anchor) {
      expect(Math.abs(cloudBase!.y - lcl!.y)).toBeGreaterThanOrEqual(MARK_LABEL_MIN_GAP - 1e-6);
      // At ~1.7 px apart at least one of the two moves beyond the
      // threshold and gains a leader tick.
      expect([cloudBase!, lcl!].some((entry) => entry.leader !== null)).toBe(true);
    }
  });

  it("places Tc trigger label without overlapping Dew point, Temperature, Parcel, or mark labels on winter and summer profiles", () => {
    const assertTriggerLabelClear = (built: SoundingScene) => {
      const trig = built.triggerTemperature;
      expect(trig).not.toBeNull();
      const { plotLeft, plotTop, plotWidth, plotHeight } = built.scales;
      const plotRight = plotLeft + plotWidth;
      const plotBottom = plotTop + plotHeight;

      const tcWidth = Math.ceil(trig!.label.length * 6.4);
      const tcBox: LabelBox = {
        x1:
          trig!.labelPlacement.anchor === "start"
            ? trig!.labelPlacement.x
            : trig!.labelPlacement.x - tcWidth,
        x2:
          trig!.labelPlacement.anchor === "start"
            ? trig!.labelPlacement.x + tcWidth
            : trig!.labelPlacement.x,
        y1: trig!.labelPlacement.y - 10,
        y2: trig!.labelPlacement.y + 3,
      };
      expect(tcBox.x1).toBeGreaterThanOrEqual(plotLeft);
      expect(tcBox.x2).toBeLessThanOrEqual(plotRight);
      expect(tcBox.y1).toBeGreaterThanOrEqual(plotTop);
      expect(tcBox.y2).toBeLessThanOrEqual(plotBottom);

      for (const trace of built.traces) {
        const traceBox: LabelBox = {
          x1: trace.label.chip.x1,
          x2: trace.label.x + Math.ceil(trace.label.text.length * 6.1),
          y1: trace.label.y - 10,
          y2: trace.label.y + 3,
        };
        expect(boxesOverlap(tcBox, traceBox), `Tc overlapped ${trace.key}`).toBe(false);
      }

      for (const markLabel of built.markLabels) {
        const mw = Math.ceil(markLabel.text.length * 6.5);
        const markBox: LabelBox = {
          x1: markLabel.anchor === "start" ? markLabel.x : markLabel.x - mw,
          x2: markLabel.anchor === "start" ? markLabel.x + mw : markLabel.x,
          y1: markLabel.y - 10,
          y2: markLabel.y + 3,
        };
        expect(boxesOverlap(tcBox, markBox), `Tc overlapped ${markLabel.key}`).toBe(false);
      }

      // Tc label stays clear of Temperature, Dew point, and Parcel curve polylines.
      for (const trace of built.traces) {
        for (let idx = 0; idx < trace.samples.length - 1; idx += 1) {
          const p0 = trace.samples[idx];
          const p1 = trace.samples[idx + 1];
          expect(
            segmentIntersectsBox({ x1: p0.x, y1: p0.y, x2: p1.x, y2: p1.y }, tcBox),
            `Tc crossed ${trace.key} polyline segment ${idx}`,
          ).toBe(false);
        }
      }

      const svg = renderSoundingSvg(built);
      expect(svg).toContain(`y="${Math.round(trig!.labelPlacement.y * 100) / 100}"`);
      // Tc label stays near its triangle marker rather than stranding at the far opposite edge.
      const distFromMarker = Math.min(Math.abs(tcBox.x1 - trig!.x), Math.abs(tcBox.x2 - trig!.x));
      expect(distFromMarker).toBeLessThan(120);
    };

    // Cold winter profile: surface -4°C, dew point -6°C, tight near-surface spread where Tc
    // sits right beside Dew point / Temperature / Parcel at the bottom of the plot.
    const winterBase = deterministicSceneProfile();
    const winterProfile = {
      ...winterBase,
      hours: winterBase.hours.map((hour, idx) => ({
        ...hour,
        surface: {
          ...hour.surface,
          temperatureC: -4 + idx * 0.5,
          dewPointC: -6 + idx * 0.2,
        },
        levels: [
          {
            pressureHpa: 850,
            heightM: 1450,
            temperatureC: -5,
            dewPointC: -8,
            windSpeedMps: 4,
            windDirectionDeg: 240,
          },
          {
            pressureHpa: 800,
            heightM: 1950,
            temperatureC: -9,
            dewPointC: -13,
            windSpeedMps: 6,
            windDirectionDeg: 250,
          },
          {
            pressureHpa: 750,
            heightM: 2500,
            temperatureC: -13,
            dewPointC: -18,
            windSpeedMps: 8,
            windDirectionDeg: 260,
          },
          {
            pressureHpa: 700,
            heightM: 3050,
            temperatureC: -17,
            dewPointC: -22,
            windSpeedMps: 10,
            windDirectionDeg: 270,
          },
        ],
      })),
    };

    for (const widthPx of [420, 320]) {
      const winterScene = buildSoundingScene(winterProfile, {
        validAt: winterProfile.hours[2].validAt,
        launch: SCENE_LAUNCH,
        timeZone: "America/Vancouver",
        widthPx,
        overlays: { triggerTemperature: true },
      });
      expect(winterScene).not.toBeNull();
      assertTriggerLabelClear(winterScene!);

      const summerScene = buildSoundingScene(deterministicSceneProfile(), {
        validAt: "2026-08-09T17:00:00Z",
        launch: SCENE_LAUNCH,
        timeZone: "America/Vancouver",
        widthPx,
        overlays: { triggerTemperature: true },
      });
      expect(summerScene).not.toBeNull();
      assertTriggerLabelClear(summerScene!);
    }
  });

  it("prevents LCL, cloud base, and usable lift mark labels from colliding even on a narrow 320px sounding", () => {
    const base = dryNeutralProfile();
    const hour = base.hours[0];
    const probe = buildSoundingScene(
      {
        ...base,
        hours: [{ ...hour, surface: { ...hour.surface, dewPointC: 16 } }],
      },
      { validAt: "2026-08-09T18:00:00Z", widthPx: 320 },
    )!;
    const lclM = probe.lcl!.altitudeM;
    const built = buildSoundingScene(
      {
        ...base,
        hours: [
          {
            ...hour,
            surface: { ...hour.surface, dewPointC: 16 },
            derived: {
              ...hour.derived,
              cloudBaseM: lclM - 8,
              usableLiftTopM: lclM - 16,
              boundaryLayerTopM: lclM + 10,
            },
          },
        ],
      },
      { validAt: "2026-08-09T18:00:00Z", widthPx: 320, launch: { elevationM: 1200 } },
    )!;
    const boxes: LabelBox[] = built.markLabels.map((ml) => {
      const mw = Math.ceil(ml.text.length * 6.0);
      return {
        x1: ml.anchor === "start" ? ml.x : ml.x - mw,
        x2: ml.anchor === "start" ? ml.x + mw : ml.x,
        y1: ml.y - 10,
        y2: ml.y + 3,
      };
    });
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        expect(
          boxesOverlap(boxes[i], boxes[j]),
          `${built.markLabels[i].key} overlapped ${built.markLabels[j].key}`,
        ).toBe(false);
      }
    }
  });
});
