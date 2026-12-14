---
title: Pure derivations
description: Compute quantities from published documents, group hours into local days, project documents, and align models by valid time.
---

`@azohra/meteo.briefing/derive` holds pure calculations over published
documents — moisture, vector wind, lapse and stability, parcel ascent, shear,
local-day grouping, projection, valid-time alignment, run freshness, smoke
transmittance, measured irradiance, and solar events. Display smoothing lives
in `smooth121` (`@azohra/meteo.briefing/meteogram`), while derivations needing
raw model fields live in the forecast engine
([ownership split](/docs/#who-owns-each-value)).

For usable lift, `usableLiftTopM(inputs, sinkRateMps)` is the single shared
implementation: the engine stores its output at `1.0` m/s, and consumers can
recompute it for other sink rates on deterministic profiles. The scene does not
recompute usable lift on ensembles because p50 recomputation does not equal
per-member percentiles.

![A Meteogram with the engine's stored usable-lift line at 1.0 m/s sink and a dashed line recomputed at 2 m/s sink from the document's published inputs.](figures/derive-sink-rate.svg)

## Deterministic and ensemble inputs

Derivation functions accept plain numbers. Narrow ensemble values with `p50`
(or another percentile selector) and check for `null` on full dropout:

```ts title="median-lapse.ts"
import type { SiteForecast } from "@azohra/meteo.briefing/contract";
import { p50, surfaceLapseCPer1000Ft, stabilityClass } from "@azohra/meteo.briefing/derive";

export function firstStability(profile: SiteForecast): string | null {
  const hour = profile.hours[0];
  const level = hour?.levels[0];
  if (!hour || !level) return null;

  const surfaceTemperatureC = p50(hour.surface.temperatureC);
  const heightM = p50(level.heightM);
  const temperatureC = p50(level.temperatureC);
  if (surfaceTemperatureC === null || heightM === null || temperatureC === null) return null;

  const lapse = surfaceLapseCPer1000Ft(
    surfaceTemperatureC,
    profile.site.modelElevationM,
    { heightM, temperatureC },
  );
  return lapse === null ? null : stabilityClass(lapse);
}
```

## Parcel buoyancy and thermal index

`parcelAscent(surface, levels)` lifts a surface parcel dry-adiabatically to its
lifting condensation level (`lclM`, or `null` if unsaturated below the top
level) and moist pseudo-adiabatically above, reporting virtual-temperature
`buoyancyC` at each published level without resampling. Optional
`entrainmentPerM` (default `0`, undiluted) applies bulk fractional entrainment.

`thermalIndexC` and `thermalIndexProfile` negate `buoyancyC` into the RASP sign
convention (negative while thermals climb) and treat missing dew points as dry
ascent. `triggerTemperature(input)` computes the surface convective trigger
temperature (`Tc`) needed for a dry parcel to reach the target climb altitude
and, when day hours are supplied, reports the first instant surface temperature
reaches `Tc`.

## Soaring and wave diagnostics

`@azohra/meteo.briefing/derive` exports the pure soaring physics helpers used by
the forecast engine and comparison modules:

| Function | Purpose |
| --- | --- |
| `parcelLclAglM(tempC, dewPointC)` | Espy lifting condensation level above ground, metres AGL |
| `deriveCloudBaseM(inputs)` | Lower of surface parcel LCL and lowest near-saturated level (`firstSaturatedAltitudeM`), metres MSL |
| `deriveBoundaryLayerDepthM(inputs)` | Dry-parcel intersection height with the environmental temperature column, metres MSL |
| `deriveThermalVelocityMps(inputs)` | Deardorff convective velocity scale `w*` from surface heat flux and boundary-layer depth, m/s |
| `potentialTemperatureK(tempC, pressureHpa)` | Potential temperature `theta` in kelvin |
| `airDensityKgM3(pressureHpa, tempC)` | Dry-air density from ideal-gas state, kg/m³ (`estimateSurfacePressureHpa` reduces sea-level pressure to elevation) |
| `climbToDriftRatio(wStarMps, windSpeedMps)` | Ratio of thermal climb scale to horizontal drift speed |
| `climbBandDiagnostics(inputs)` | Summarizes climb-band top, depth, mean wind, drift ratio, and shear across the active band |
| `mountainWaveProfile(levels, options?)` | Computes Brunt-Vaisala stability and Scorer parameter `l^2` across levels to flag trapped lee-wave layers |
| `daylightWindowForDate(dateKey, lat, lon, options?)` | Local daylight span around sunrise and sunset with configurable twilight padding |
| `assessEveningGlassOff(hours, options)` | Evaluates late-afternoon thermal decay, wind drop, and stability transition for evening glass-off windows |

```ts title="parcel-buoyancy.ts"
import type { SiteForecast } from "@azohra/meteo.briefing/contract";
import { p50, parcelAscent } from "@azohra/meteo.briefing/derive";

export function firstHourAscent(profile: SiteForecast) {
  const hour = profile.hours[0];
  if (!hour) return null;
  const temperatureC = p50(hour.surface.temperatureC);
  const dewPointC = p50(hour.surface.dewPointC);
  if (temperatureC === null || dewPointC === null) return null;

  const levels: Array<{ heightM: number; temperatureC: number; dewPointC: number }> = [];
  for (const level of hour.levels) {
    const heightM = p50(level.heightM);
    const levelTemperatureC = p50(level.temperatureC);
    const levelDewPointC = p50(level.dewPointC);
    if (heightM === null || levelTemperatureC === null || levelDewPointC === null) continue;
    levels.push({ heightM, temperatureC: levelTemperatureC, dewPointC: levelDewPointC });
  }

  return parcelAscent(
    { temperatureC, dewPointC, elevationM: profile.site.modelElevationM },
    levels,
  );
}
```

## Shear and B/S ratio

`surfaceToBoundaryLayerShearMps` computes vector wind difference between 10 m
and boundary-layer top; `buoyancyShearRatio` returns `Infinity` when buoyancy
exists with zero shear and `null` when both are zero. In mountain valleys,
decoupled valley winds make B/S read artificially low — prefer height-resolved
`windShear` instead ([valley B/S case study](/logbook/bs-ratio-valley/)).

## Local days

Pass `profile.site.timeZone` (or a caller fallback for older profiles; see
[Site timezone propagation](/docs/briefing/contract/#site-timezone-propagation))
to `meteogramDisplayHours` and `groupByLocalDay`, then pass each day's `hours`
directly to `buildMeteogramScene`:

```ts title="local-days.ts"
import type { SiteForecast } from "@azohra/meteo.briefing/contract";
import { groupByLocalDay } from "@azohra/meteo.briefing/derive";
import { meteogramDisplayHours } from "@azohra/meteo.briefing/meteogram";

export function displayDays(profile: SiteForecast, olderProfileTimeZone?: string) {
  const timeZone = profile.site.timeZone ?? olderProfileTimeZone;
  if (!timeZone) throw new Error("older profile needs an explicit IANA timezone");
  const display = meteogramDisplayHours(profile.hours, { timeZone });
  return groupByLocalDay(display, timeZone);
}
```

## Sunrise and sunset

`solarEventsForDate(dateKey, latitude, longitude)` returns UTC sunrise and
sunset instants (NOAA formulation, 90.833° zenith), or `null` for polar
day/night or invalid inputs. Because `YYYY-MM-DD` keys anchor on longitude
rather than civil timezone, results shift by one day only in UTC+13 / UTC+14
zones at western longitudes. See
[Time cursors](/docs/briefing/wire-an-inspector/#time-cursors) for rendering
solar marks on a Meteogram.

## Subset documents with `projectForecast`

`projectForecast` filters to one local calendar day, optionally drops `levels`
to `[]`, and keeps selected fields verbatim without aggregation or thresholds:

```ts title="project-profile.ts"
import type { SiteForecast } from "@azohra/meteo.briefing/contract";
import { projectForecast } from "@azohra/meteo.briefing/derive";

export function compactTeachingInput(profile: SiteForecast, day: string) {
  return projectForecast(profile, {
    day,
    dropLevels: true,
    fields: {
      surface: ["windSpeedMps", "windGustMps"],
      derived: ["thermalVelocityMps", "usableLiftTopM"],
    },
  });
}
```

Day selection resolves `options.timeZone`, then `profile.site.timeZone`, and
throws if neither is available. Omitting `fields` (even with `dropLevels: true`)
keeps a valid `SiteForecast`; specifying `fields` returns a partial
`ProjectedSiteForecast` that cannot be passed back to `parseSiteForecast` or
`buildMeteogramScene`.

## Smoke derating

Exported smoke constants cite their literature sources
(`SMOKE_TRANSMITTANCE_K_MIDDAY`, `K_VERTICAL`; see
[Smoke and thermals](/logbook/smoke-and-thermals/)). Always guard with
`isSmokeAwareProfile` first so radiatively coupled models (such as HRRR) are not
double-derated, and apply `w* × ∛f` via `smokeAdjustedThermalVelocityMps`. Note
that RAQDPS `smokePlumeColumnMgm2` is
[excluded from derived optics](/docs/briefing/smoke-document/#column-field-provider-defect);
use inline `hours[].smoke.aot` (or measured GOES AOD) where available.

```ts title="smoke-adjusted-w.ts"
import type { SiteForecast } from "@azohra/meteo.briefing/contract";
import {
  cosSolarZenith,
  isSmokeAwareProfile,
  p50,
  smokeAdjustedThermalVelocityMps,
  smokeTransmittance,
} from "@azohra/meteo.briefing/derive";

export function adjustedWStar(
  profile: SiteForecast,
  hourIndex: number,
  observedAot: number,
): number | null {
  // Already smoke-aware (HRRR): the published w* includes the model's own
  // smoke attenuation, and derating it again would double-count.
  if (isSmokeAwareProfile(profile)) return null;
  const hour = profile.hours[hourIndex];
  if (!hour) return null;

  const wStar = p50(hour.derived.thermalVelocityMps);
  if (wStar === null) return null;

  const transmittance = smokeTransmittance(
    observedAot,
    cosSolarZenith(hour.validAt, profile.site.latitude, profile.site.longitude),
  );
  return smokeAdjustedThermalVelocityMps(wStar, transmittance);
}
```

## Measured irradiance

`clearSkyGhiWm2` (Haurwitz 1945, per Reno, Hansen & Stein 2012) computes
expected clear-sky irradiance from solar zenith, `observedTransmittance`
divides measured DSR by clear-sky GHI (`null` near the horizon), and
`nearestObservation` joins native-cadence GOES timestamps to hourly forecast
instants:

```ts title="measured-transmittance.ts"
import type { ObservationDocument, SiteForecast } from "@azohra/meteo.briefing/contract";
import {
  cosSolarZenith,
  nearestObservation,
  observedTransmittance,
} from "@azohra/meteo.briefing/derive";

export function transmittanceAtHour(
  profile: SiteForecast,
  observed: ObservationDocument,
  hourIndex: number,
): number | null {
  const hour = profile.hours[hourIndex];
  const nearest = hour && nearestObservation(observed, hour.validAt);
  // Entry shapes differ by product; transmittance wants the DSR kind.
  if (!hour || !nearest || !("downwardShortwaveWm2" in nearest.observation)) return null;
  return observedTransmittance(
    nearest.observation.downwardShortwaveWm2,
    cosSolarZenith(hour.validAt, profile.site.latitude, profile.site.longitude),
  );
}
```

## Align models with `alignByValidAt`

`alignByValidAt` returns only UTC `validAt` instants shared by every input
profile, keyed by model slug while preserving original hours (duplicate model
slugs throw). For finding-level comparison, use
[`compareForecasts`](/docs/briefing/compare/).

```ts title="align-hours.ts"
import type { SiteForecast } from "@azohra/meteo.briefing/contract";
import { alignByValidAt, p50 } from "@azohra/meteo.briefing/derive";

export function sharedSurfaceWind(profiles: readonly SiteForecast[]) {
  return alignByValidAt(profiles).map((row) => ({
    validAt: row.validAt,
    values: Object.entries(row.byModel).map(([model, hour]) => ({
      model,
      windSpeedMps: p50(hour.surface.windSpeedMps),
    })),
  }));
}
```

## Judge run freshness

`runFreshness(runsEntry, model, now, thresholds)` grades a `runs.json` entry as
`"current"`, `"delayed"`, or `"stale"` using the model catalogue's
`runIntervalHours` and `typicalPublicationLagHours` against caller-supplied
interval thresholds. Age is always `now - referenceTime` (republishing an old
run does not reset age), and unparseable instants throw `RangeError`. For
observation datasets, check against `cadenceMinutes` directly. See the
[ingest recipe](/docs/briefing/run-an-ingest/#judge-freshness-with-runfreshness)
for wiring `runFreshness` into a polling loop.
