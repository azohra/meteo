---
title: Units, angles, one wind sign
description: The unit vocabulary, angle helpers, direction arcs, solar events, and the single wind sign convention shared across wire documents.
---

The station and briefing packages share the units, angle helpers, direction
arcs, solar-event calculation, and wind sign convention defined in
[`units.ts`](https://github.com/azohra/meteo/blob/main/core/src/units.ts),
[`angles.ts`](https://github.com/azohra/meteo/blob/main/core/src/angles.ts),
[`arcs.ts`](https://github.com/azohra/meteo/blob/main/core/src/arcs.ts),
[`solar.ts`](https://github.com/azohra/meteo/blob/main/core/src/solar.ts),
and [`wind.ts`](https://github.com/azohra/meteo/blob/main/core/src/wind.ts).

## One wind sign convention

Wind values use two complementary representations under one fixed sign
convention across the platform.

Direction is meteorological: the compass bearing the wind blows *from*, in
degrees clockwise from north. Components represent the velocity of the air
itself: `uMps` is the zonal component (positive eastward) and `vMps` is the
meridional component (positive northward), both in m/s.

Because the two representations point in opposite directions, the sign
negation is encapsulated inside the conversion helpers rather than repeated
in callers:

- `windToComponents(speedMps, directionDeg)` computes
  `uMps = -speed · sin(θ)` and `vMps = -speed · cos(θ)`, where θ is the
  from-direction in radians.
- `componentsToWind(uMps, vMps)` recovers speed and from-direction. Calm air
  (both components exactly zero) reports direction `0`.

A 10 m/s wind *from* the west (direction 270°) has `uMps = 10`: the air
moves eastward.

```ts
import { componentsToWind, windToComponents } from "@azohra/meteo.core";

// A 10 m/s wind from the west (direction 270°) moves air eastward:
const { uMps, vMps } = windToComponents(10, 270);
// uMps === 10; vMps ≈ 0 (floating point, ~2e-15)

// And back: purely eastward-moving air is a wind from the west.
const wind = componentsToWind(10, 0);
// wind.speedMps === 10; wind.directionDeg === 270
```

The `WindComponents` interface types the `(uMps, vMps)` component pair across
packages.

### Mean direction

`meanDirectionDeg(directionsDeg)` computes the unit-vector circular mean of
from-directions, weighting every direction equally regardless of speed, and
returns `null` on empty input or cancelling directions (such as opposite
bearings). Arithmetic averages fail across north (350°
and 10° average to 180°); the circular mean returns 0°.

## Units

Speeds are stored and computed in m/s, with one shared `SpeedUnit` union (`"kmh" | "kt" | "mph" | "mps"`) across `briefing` and `station`.

- `KMH_PER_MPS` (`3.6`), `KT_PER_MPS` (`3600 / 1852`), `MPH_PER_MPS` (`3600 / 1609.344`).
- `convertSpeed(speedMps, unit)` and `speedToMps(value, unit)`: convert between m/s and any `SpeedUnit`.
- `speedUnitLabel(unit)`: returns `"km/h"`, `"kt"`, `"mph"`, or `"m/s"`.
- `isSpeedUnit(value)`: type guard for `SpeedUnit`.
- `kmhToMps(value)` and `msToKmh(value)`: direct km/h conversions.
- `plausibleWindMps(value, subject)`: returns the wind speed unchanged, or
  throws when it is non-finite or falls outside 0–140 m/s. The `subject` string appears in
  the error message so decoders and adapters fail with their source named.

## Angles

- `DEGREES_TO_RADIANS`: `Math.PI / 180`.
- `degreesToRadians(degrees)` / `radiansToDegrees(radians)`: degree-radian
  conversions.
- `normalizeDegrees(degrees)`: wraps any degree value, including negative
  values, into `[0, 360)`.
- `compassDirection(degrees)` and `COMPASS_POINTS`: maps any bearing to its
  nearest 16-point compass label (`N`, `NNE`, …, `NNW`).

## Direction arcs

An arc of acceptable from-directions — such as a station's favourable sectors
or a launch's wind window — uses one shared shape from
[`arcs.ts`](https://github.com/azohra/meteo/blob/main/core/src/arcs.ts).

- `DirectionArc`: `{ fromDeg, toDeg }`, meteorological FROM bearings in
  degrees clockwise from north. `fromDeg > toDeg` wraps through north,
  `toDeg - fromDeg >= 360` spans the full circle, and both boundaries are
  inclusive. `fromDeg === toDeg` represents a single bearing rather than a
  full circle.
- `inDirectionArcs(directionDeg, arcs)`: whether a bearing falls inside any
  arc in the list; an empty list matches no bearings.
- `directionArcSpanDeg(arc)`: the arc's clockwise span in `[0, 360]`.

```ts
import { inDirectionArcs } from "@azohra/meteo.core";

// A NW-through-NE window wraps through north:
const window = [{ fromDeg: 315, toDeg: 45 }];
inDirectionArcs(0, window); // true — due north is inside the wrap
inDirectionArcs(180, window); // false
```

Wherever arcs gate a drawing or a verdict, they are a judgment parameter.
No package supplies a default list, and a consumer that passes none gets
no marks drawn.

## Solar events

`solarEventsForDate(dateKey, latitude, longitude)` in
[`solar.ts`](https://github.com/azohra/meteo/blob/main/core/src/solar.ts)
returns `{ sunrise, sunset }` (`SolarEvents`) as UTC `Date` instants for a
`YYYY-MM-DD` date key and site coordinates, using two-pass Meeus solar
polynomials at the official zenith of 90.833°. It returns `null` for polar
day or night, malformed or impossible dates, or out-of-range coordinates.
The date key is anchored on longitude rather than civil time, which matches
the civil date everywhere except UTC+13/+14 zones at western longitudes.
Both `briefing` (which re-exports it) and `station` use it directly.
