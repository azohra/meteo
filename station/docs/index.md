---
title: "Station: live weather-station display"
description: "Read live weather stations through one wire contract and show them on your own page with React components or custom elements."
---

`@azohra/meteo.station` reads live weather stations and renders their
conditions directly on your page instead of embedding vendor iframes. It has
five parts:

- a wire contract defining the single document shape for every station;
- adapters that normalize each vendor's readings to that shape (seven are
  built in — WindNerd, Tempest, Campbell, Ecowitt, Holfuy, OpenWindMap, and
  METAR — plus pluggable `StationArchive` persistence and
  [custom adapters](/docs/station/adapters/));
- a server feed handler that serves every station as one feed over
  web-standard `Request` and `Response`;
- a framework-free client data layer that polls the feed; and
- two display bindings, React components and custom elements, kept
  [byte-identical by a parity suite](/docs/station/elements/).

The [component gallery](/docs/station/component-gallery/) renders every
custom element live on a synthetic season.

Station is independent of the forecast and Meteogram packages; importing it
loads no forecast, renderer, or SVG code. Each layer is its own subpath:

```ts
import { parseStationFeedJson } from "@azohra/meteo.station";
import { createStationStore } from "@azohra/meteo.station/client";
import { createStationFeedHandler } from "@azohra/meteo.station/server";
```

[Getting started](/docs/station/getting-started/) walks through installing
the package, mounting the handler, and rendering a live card.

## How it behaves

- Each station declares on the wire what it measures, and components follow
  those declarations. A station without a thermometer declares `temperature:
  false`, while an unresponsive sensor reports `null` rather than zero.
- If one station's upstream fails or breaks the contract, that station is
  marked `unavailable` with a reason code while the rest of the feed loads
  normally.
- The wire sends reason codes and numeric degrees; the client controls display
  labels, units, and colours.
- Wind-speed bands use the thresholds you pass in and the colours your theme
  sets.

The [wire contract](/docs/station/wire-contract/#semantics) specifies these
rules in full.

## Pages in this section

| Page | Covers |
|---|---|
| [Getting started](/docs/station/getting-started/) | Install, mount the handler, render components, call the data layer |
| [Adapters](/docs/station/adapters/) | How adapters work, all seven built-in vendors (WindNerd, Tempest, Campbell, Ecowitt, Holfuy, OpenWindMap, METAR), `StationArchive` persistence, custom adapters with `defineStationAdapter`, environment injection, caching, and polling etiquette. Vendor deep dives: [WindNerd](/docs/station/adapters/windnerd/), [Tempest](/docs/station/adapters/tempest/), [Campbell](/docs/station/adapters/campbell/), [Ecowitt](/docs/station/adapters/ecowitt/) |
| [What your hardware shows](/docs/station/what-your-hardware-shows/) | What each vendor declares, and which components appear, degrade, or stay hidden |
| [Component gallery](/docs/station/component-gallery/) | Every custom element rendered live on a synthetic season |
| [React](/docs/station/react/) | Provider, hooks, thresholds, components, primitives, and SSR seeding |
| [Custom elements](/docs/station/elements/) | Registering elements, attributes vs properties, and card composition |
| [Theming](/docs/station/theming/) | `.meteo-root` scoping, design tokens, dark mode, and `@layer` |
| [Connectivity](/docs/station/connectivity/) | Cellular backhaul health (`StationConnectivity`) and the Hologram SIM loader |
| [Client data](/docs/station/client-data/) | Framework-free poller, stores, live stream handling, and display resolution |
| [Climatology](/docs/station/climatology/) | Multi-year archive cube aggregated by month, time slot, and wind sector |
| [Wire contract](/docs/station/wire-contract/) | Document shapes, semantics, evolution rules, HTTP routes, and freshness |

JSON Schema for the station wire documents and annotated examples live in
[`schema/`](https://github.com/azohra/meteo/tree/main/station/schema),
following the
[schema-artifact convention](/docs/core/failures-and-schema/#schema-artifacts).
