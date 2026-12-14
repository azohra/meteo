---
title: "meteo: the shared foundation"
description: "The @azohra/meteo.core package: units, angle, direction-arc, solar-event, and wind-vector math, zod primitives, the upstream-failure vocabulary, and schema-artifact tooling shared by briefing, station, and forecast."
---

**`@azohra/meteo.core`** provides the types and helpers shared by the station,
briefing, and forecast packages: unit conversions, angle and direction-arc math,
sunrise and sunset calculations, wind-vector conversions under one sign
convention, zod schema primitives, the upstream-failure vocabulary, and the
JSON Schema artifact emitter. The `grib` and `j2k` packages do not depend on it.

Most readers want one of the other packages. The
[responsibility table](/docs/#the-responsibility-boundary) on the project
overview lists every package and links its documentation.

Install it on its own with:

```sh
pnpm add @azohra/meteo.core
```

## Modules

Every export is a deliberate part of the public API; code does not move into
`core` merely to shorten an import. The package contains:

- Units: unit constants, conversions, and wind-speed plausibility checks
  ([`units.ts`](https://github.com/azohra/meteo/blob/main/core/src/units.ts))
- Angles: radian conversions and degree normalization
  ([`angles.ts`](https://github.com/azohra/meteo/blob/main/core/src/angles.ts))
- Direction arcs: inclusive compass-bearing sectors that wrap through north
  ([`arcs.ts`](https://github.com/azohra/meteo/blob/main/core/src/arcs.ts))
- Solar events: NOAA/Meeus sunrise and sunset calculations for a calendar
  date and site
  ([`solar.ts`](https://github.com/azohra/meteo/blob/main/core/src/solar.ts))
- Wind: speed/direction and u/v vector conversions under one sign convention,
  plus circular mean direction
  ([`wind.ts`](https://github.com/azohra/meteo/blob/main/core/src/wind.ts))
- Schema primitives: shared zod validators `ianaTimeZone`, `httpUrl`, and
  `positionFields`
  ([`schema.ts`](https://github.com/azohra/meteo/blob/main/core/src/schema.ts))
- Failures: the closed upstream-failure vocabulary and error mapper
  ([`failures.ts`](https://github.com/azohra/meteo/blob/main/core/src/failures.ts))
- Schema artifacts: JSON Schema draft 2020-12 and example-document rendering
  ([`schema-artifacts.ts`](https://github.com/azohra/meteo/blob/main/core/src/schema-artifacts.ts))

The math, angle, solar, wind, and failure helpers are exported from the package
root, and the zod schema primitives and JSON Schema artifact helpers are
exported from `@azohra/meteo.core/schema`:

```ts
import { KMH_PER_MPS } from "@azohra/meteo.core";
import { positionFields } from "@azohra/meteo.core/schema";
```

Its only dependency is [zod](https://zod.dev).

## Documentation

| Page | Covers |
|---|---|
| [Units, angles, one wind sign](/docs/core/conventions/) | Units, angles, direction arcs, solar events, and the shared wind sign convention |
| [Failures and schema artifacts](/docs/core/failures-and-schema/) | The upstream-failure vocabulary, shared zod primitives, and JSON Schema artifact generation |
