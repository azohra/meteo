import { describe, expect, it } from "vitest";
import {
  groupByLocalDay,
  localDateKey,
  localHourOfDay,
  localInstantMs,
  localIsoMinute,
} from "../src/derive/day-window.js";

function hoursBetween(startIso: string, count: number): Array<{ validAt: string }> {
  const startMs = Date.parse(startIso);
  return Array.from({ length: count }, (_, index) => ({
    validAt: new Date(startMs + index * 3_600_000).toISOString().replace(".000Z", "Z"),
  }));
}

describe("localHourOfDay / localDateKey", () => {
  it("resolves local time in the requested zone (PDT, UTC-7 in August)", () => {
    expect(localHourOfDay("2026-08-09T14:00:00Z", "America/Vancouver")).toBe(7);
    expect(localDateKey("2026-08-09T05:00:00Z", "America/Vancouver")).toBe("2026-08-08");
  });

  it("resolves the same instant differently in another zone (AEST, UTC+10)", () => {
    expect(localHourOfDay("2026-08-09T14:00:00Z", "Australia/Sydney")).toBe(0);
    expect(localDateKey("2026-08-09T14:00:00Z", "Australia/Sydney")).toBe("2026-08-10");
  });

  it("zero-pads the date key so string order is date order", () => {
    expect(localDateKey("2026-01-02T20:00:00Z", "America/Vancouver")).toBe("2026-01-02");
  });
});

describe("groupByLocalDay", () => {
  it("splits chronological hours into chronological local days", () => {
    const hours = hoursBetween("2026-08-09T00:00:00Z", 36);
    const days = groupByLocalDay(hours, "America/Vancouver");
    expect(days.map((day) => day.dateKey)).toEqual(["2026-08-08", "2026-08-09", "2026-08-10"]);
    expect(days.map((day) => day.hours.length)).toEqual([7, 24, 5]);
    expect(days.flatMap((day) => day.hours)).toEqual(hours);
  });

  it("groups by the requested timezone, not a hardcoded one", () => {
    const hours = hoursBetween("2026-08-09T00:00:00Z", 36);
    const sydney = groupByLocalDay(hours, "Australia/Sydney");
    expect(sydney.map((day) => day.dateKey)).toEqual(["2026-08-09", "2026-08-10"]);
    expect(sydney.map((day) => day.hours.length)).toEqual([14, 22]);
  });

  it("preserves the source hour objects (grouping, not copying)", () => {
    const hours = hoursBetween("2026-08-09T14:00:00Z", 3);
    const [day] = groupByLocalDay(hours, "America/Vancouver");
    expect(day.hours[0]).toBe(hours[0]);
  });

  it("returns no groups for empty input", () => {
    expect(groupByLocalDay([], "America/Vancouver")).toEqual([]);
  });
});

describe("cached timezone parity against Intl.DateTimeFormat", () => {
  it("matches Intl across 10,000+ instants spanning DST transitions, fractional offsets, and leap years", () => {
    const zones = [
      "UTC",
      "America/Vancouver",
      "Australia/Sydney",
      "Europe/London",
      "Asia/Kathmandu",
      "America/St_Johns",
      "Pacific/Chatham",
      "Australia/Lord_Howe",
    ];
    const anchors = [
      "2026-03-07T00:00:00Z", // North America spring-forward window
      "2026-03-28T00:00:00Z", // Europe spring-forward window
      "2026-04-04T00:00:00Z", // Southern hemisphere fall-back window
      "2026-10-03T00:00:00Z", // Southern hemisphere spring-forward window
      "2026-10-24T00:00:00Z", // Europe fall-back window
      "2026-10-31T00:00:00Z", // North America fall-back window
      "2024-02-28T00:00:00Z", // Leap year boundary
      "1969-12-30T00:00:00Z", // Pre-epoch boundary
    ];

    let checked = 0;
    for (const timeZone of zones) {
      const refFmt = new Intl.DateTimeFormat("en-CA", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
        timeZone,
      });
      const refParts = (atMs: number) =>
        Object.fromEntries(
          refFmt.formatToParts(new Date(atMs)).map(({ type, value }) => [type, value]),
        );

      for (const anchor of anchors) {
        const startMs = Date.parse(anchor);
        // 192 x 15-minute steps = 48 hours per anchor -> 8 zones * 8 anchors * 192 = 12,288 instants
        for (let step = 0; step < 192; step += 1) {
          const atMs = startMs + step * 900_000;
          const iso =
            step % 17 === 0
              ? new Date(atMs + 500).toISOString() // exercise fractional-second fallback
              : new Date(atMs).toISOString().replace(".000Z", "Z");
          const parts = refParts(Date.parse(iso));
          const expectedDateKey = `${parts["year"]}-${parts["month"]}-${parts["day"]}`;
          const expectedHour = Number(parts["hour"]);
          const expectedIsoMin = `${expectedDateKey}T${parts["hour"]}:${parts["minute"]}`;

          expect(localDateKey(iso, timeZone), `${timeZone} ${iso}`).toBe(expectedDateKey);
          expect(localHourOfDay(iso, timeZone), `${timeZone} ${iso}`).toBe(expectedHour);
          expect(localIsoMinute(iso, timeZone), `${timeZone} ${iso}`).toBe(expectedIsoMin);
          checked += 1;
        }
      }

      // Verify localInstantMs across DST transition days (including spring-forward gap & fall-back repeat)
      for (const dateKey of ["2026-03-08", "2026-04-05", "2026-10-04", "2026-11-01"]) {
        for (const hour of [0, 1.5, 2, 2.5, 3, 12, 23.5]) {
          const target = Date.parse(`${dateKey}T00:00:00Z`) + hour * 3_600_000;
          let guess = target;
          for (let i = 0; i < 3; i += 1) {
            const p = refParts(guess);
            const wallMs = Date.parse(
              `${p["year"]}-${p["month"]}-${p["day"]}T${p["hour"]}:${p["minute"]}:${p["second"]}Z`,
            );
            const drift = target - wallMs;
            if (drift === 0) break;
            guess += drift;
          }
          expect(localInstantMs(dateKey, hour, timeZone), `${timeZone} ${dateKey} ${hour}`).toBe(
            guess,
          );
        }
      }
    }
    expect(checked).toBeGreaterThan(10_000);
  });

  it("preserves RangeError on invalid timestamps and invalid timezones", () => {
    expect(() => localDateKey("not-a-timestamp", "UTC")).toThrow(RangeError);
    expect(() => localHourOfDay("not-a-timestamp", "America/Vancouver")).toThrow(RangeError);
    expect(() => localDateKey("2026-08-09T14:00:00Z", "Mars/Olympus")).toThrow(RangeError);
  });
});
