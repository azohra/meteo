# meteo by Azohra

![meteo by Azohra: six TypeScript packages for forecasts, live stations, and provider-byte decoding](readme-hero.svg)

<p align="center"><strong>Open meteorology for free flight.</strong><br>
<sub>An engine you point at your launches, and packages that read, analyze, and draw what it publishes.</sub></p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/azohra/meteo?label=licence" alt="MIT licence"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2022-4a5866" alt="Node 22 or later">
  <img src="https://img.shields.io/badge/types-pure%20TypeScript-4a5866" alt="Pure TypeScript">
</p>

<p align="center">
  <a href="https://meteo.azohra.com">Project site</a> ·
  <a href="https://meteo.azohra.com/playground/">Playground</a> ·
  <a href="https://meteo.azohra.com/docs/club-starter/">Club starter</a> ·
  <a href="https://meteo.azohra.com/docs/">Documentation</a> ·
  <a href="https://meteo.azohra.com/logbook/">Logbook</a> ·
  <a href="#contributing">Contributing</a>
</p>

meteo is an open platform for soaring forecasts and live launch wind, built
for free-flight pilots. Run the forecast engine for your club's launches, host
the static output yourself, and use the TypeScript packages to read the data
and render charts.

## The platform

The workspace ships seven independently versioned packages under the `@azohra`
scope. Use them together as a full pipeline or pick only the read-side packages
for an existing dataset or frontend.

| Package | Home | What it does |
| --- | --- | --- |
| **`@azohra/meteo.forecast`** | [`forecast/`](forecast/) | The forecast engine and the `meteo` CLI. It fetches ECCC and NOAA model fields, samples them at each site you list, derives soaring quantities, and publishes versioned documents with an append-only history. |
| **`@azohra/meteo.briefing`** | [`briefing/`](briefing/) | Reads published forecast documents and builds charts or briefings from them. Includes Zod contracts (`safeParse*`), pure soaring derivations, typed findings (such as launch-arc alignment and ridge windows), multi-model and multi-site comparisons (`compareSites`), verification scorecards, and history-archive loaders. Ships scene graphs and SVG renderers for Meteograms, soundings, hodographs, and compare boards, along with a client store and React and custom-element bindings (`<meteo-forecast-deck>`). |
| **`@azohra/meteo.station`** | [`station/`](station/) | Reads and renders live weather stations through one wire contract. Ships seven vendor adapters (WindNerd, Tempest, Campbell, Ecowitt, Holfuy, OpenWindMap, METAR), custom-adapter and `StationArchive` persistence hooks, a mountable feed handler, a framework-free client layer, and byte-identical React and custom-element components. |
| **`@azohra/meteo.skysight`** | [`skysight/`](skysight/) | Zero-dependency TypeScript client for SkySight API v2. Handles OAuth 2.0 PKCE and RFC 8628 device-code pairing with cross-tab refresh serialization, signed raster/MLT/observation tile URL builders, on-device 24-hour point-forecast caching, and soaring route optimization across browsers, Workers, and Node 22+. |
| **`@azohra/meteo.core`** | [`core/`](core/) | Shared building blocks: units, angle and wind-vector math with one sign convention for the whole platform, zod primitives, the transport failure vocabulary, and schema-artifact tooling. |
| **`@azohra/meteo.grib`** | [`grib/`](grib/) | A GRIB2 decoder in pure TypeScript verified bit for bit against ecCodes golden fixtures. Handles rotated and Lambert grids, complex and JPEG 2000 data packing (including bitmapped region decode and browser-safe sampling), multi-field messages, and coalesced `.idx` byte-range fetches. |
| **`@azohra/meteo.j2k`** | [`j2k/`](j2k/) | A JPEG 2000 decoder in pure TypeScript, limited to the codestream subset ECCC ships. `@azohra/meteo.grib` uses it in production. |

## Install

```sh
pnpm add @azohra/meteo.briefing   # read, analyze, render published forecast documents
pnpm add @azohra/meteo.forecast   # run the engine and publish your own
pnpm add @azohra/meteo.station    # live weather-station feeds and components
pnpm add @azohra/meteo.skysight   # SkySight API v2 OAuth, signed tiles, point forecasts, routes
pnpm add @azohra/meteo.core       # shared units, wind math, zod primitives
pnpm add @azohra/meteo.grib       # decode GRIB2 provider bytes
pnpm add @azohra/meteo.j2k        # decode the JPEG 2000 inside ECCC GRIB2
```

## Read a forecast

<p align="center">
  <img src="readme-meteogram.svg" width="620" alt="A Meteogram rendered by @azohra/meteo.briefing from a committed synthetic scenario: pressure, precipitation, cloud, thermal velocity, and CAPE strips above a time-height wind field with boundary layer, usable lift, and cloud base arcs over a convective day">
</p>

Fetch a published forecast document with `curl`:

```sh
curl -sS https://meteo.azohra.com/data-sample/hrdps-continental/sites/test-hill.json \
  | jq '.hours[] | {validAt} + .derived'
```

The sample is one real HRDPS run over the synthetic sites, cut to its first
eight hourly steps.

A forecast includes surface conditions, winds and temperatures aloft, thermal
velocity, boundary-layer top, cloud base, and usable-lift top.
[`forecast/models.json`](forecast/models.json) declares what each model can
publish and what its values mean. The
[feed reference](https://meteo.azohra.com/docs/forecast/forecast-model-feeds/)
lists provider sources and the dates they were last verified.

In TypeScript, each capability has its own import path:


```ts
import { parseSiteForecastJson } from "@azohra/meteo.briefing/contract";
import { buildMeteogramScene, renderMeteogramSvg } from "@azohra/meteo.briefing/meteogram";

const forecastUrl =
  "https://meteo.azohra.com/data-sample/hrdps-continental/sites/test-hill.json";
const response = await fetch(forecastUrl);
const forecast = parseSiteForecastJson(await response.text());
if (!forecast) throw new Error("forecast failed contract validation");

const svg = renderMeteogramSvg(
  buildMeteogramScene(forecast, { timeZone: "America/Vancouver" }),
);
```

A document is not tied to one launch. The same forecast serves every launch
inside its grid cell, and you pass the launch marker and its measured
elevation when you render. To start in TypeScript, follow
[Render a first Meteogram](https://meteo.azohra.com/docs/briefing/render-first-meteogram/).
The [reading guide](https://meteo.azohra.com/docs/briefing/reading-a-meteogram/)
uses the committed [synthetic scenarios](scenarios/) to explain every mark on the chart.

## Live stations

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="station/docs/figures/hero-dark.svg">
    <img src="station/docs/figures/hero-light.svg" width="620" alt="A live station card rendered by @azohra/meteo.station: instrument dial and six-hour graded wind history for Launch Ridge">
  </picture>
</p>

`@azohra/meteo.station` reads live weather stations through one wire
contract. Its adapters convert WindNerd, WeatherFlow Tempest, Campbell
Scientific, Ecowitt, Holfuy, OpenWindMap, and METAR data into that contract,
and `defineStationAdapter` lets you add your own. A mountable
`Request → Response` handler serves every station as a single feed, with
optional `StationArchive` persistence for rolling history and climatology. The
hooks and components render it in your own design system, without a vendor
iframe:

```tsx
import { StationFeedProvider, useStation, StationCard } from "@azohra/meteo.station/react";
import "@azohra/meteo.station/styles.css";

function LiveWind() {
  const { feed, receivedAtMs } = useStation("/api/wind", "launch");
  if (!feed) return null;
  return (
    <div className="meteo-root">
      <StationFeedProvider feed={feed} receivedAtMs={receivedAtMs}
        thresholds={{ unit: "kmh", values: [12, 20, 28] }}>
        <StationCard />
      </StationFeedProvider>
    </div>
  );
}
```

The custom-element binding (`@azohra/meteo.station/elements`) matches the
React one and needs no framework. A parity suite keeps their output
byte-identical. The [station documentation](https://meteo.azohra.com/docs/station/)
covers the wire contract, adapters, the client data layer, both bindings,
and theming.

## The decoders

The engine reads provider files with two decoders written for this workspace
and published separately. [`@azohra/meteo.grib`](grib/) exists because no
maintained JavaScript GRIB2 decoder handled the grids ECCC and NOAA ship.
[`@azohra/meteo.j2k`](j2k/) decodes the JPEG 2000 images inside ECCC's
messages. Every decode path must match
[ecCodes exactly](https://meteo.azohra.com/docs/grib/correctness/). Both
decoders run in the browser because their decode cores have no `node:`
imports and do no I/O of their own
([what the core never does](https://meteo.azohra.com/docs/grib/coverage/#what-the-core-never-does)).

## Run your own

The engine writes static forecast files to storage you control, at stable
paths:

```text
<your root>/models.json                          # emitted by `meteo forecast catalogue`
<your root>/sites.json                           # authored by you, published verbatim
<your root>/site-context.json                    # measured by `meteo forecast terrain`
<your root>/runs.json                            # regenerated by `meteo forecast runs-index`
<your root>/<model>/manifest.json                # written by every build
<your root>/<model>/sites/<slug>.json            # written by every build
<your root>/<model>/history/<slug>/<YYYY-MM>.jsonl.gz   # appended by default
```

```sh
pnpm exec meteo forecast build --model hrdps-continental --sites ./sites.json --output ./public/data --dry-run
```

The [publishing guide](https://meteo.azohra.com/docs/forecast/run-one-model/)
covers launch catalogues, output paths, smoke caps, full builds, and
`--history`. History is on by default and appends month archives beside the
current documents.

Builds download a lot of provider data. The
[feed reference](https://meteo.azohra.com/docs/forecast/forecast-model-feeds/)
lists each model's transport and transfer cost. Don't run a build more often
than its model publishes.

The project ships the engine, and each
[operator](https://meteo.azohra.com/docs/glossary/#operator) runs it from a
repository of their own
([engine and instance](https://meteo.azohra.com/docs/forecast/#engine-not-instance)).
The reference operator's pipeline is public at
[`azohra/forecasts`](https://github.com/azohra/forecasts).
To set up a club forecast and live station page end to end, follow the
[Club starter](https://meteo.azohra.com/docs/club-starter/), or start at
[Configure launches](https://meteo.azohra.com/docs/forecast/configure-launches/)
and follow the forecast pages in order: choosing models, the first build,
scheduling, static output, and access for readers. You can also explore the
live browser components in the
[interactive playground](https://meteo.azohra.com/playground/).

## Credits

meteo by Azohra grew out of
[canadarasp](https://github.com/ajberkley/canadarasp): the first derivations
here were ports of its constants. Like [soaringmeteo](https://soaringmeteo.org/),
it publishes soaring forecasts in the open. The
[about page](https://meteo.azohra.com/about/) tells the full story.

## Contributing

I maintain meteo by Azohra on my own. The [contributor guide](CONTRIBUTING.md)
covers setup, repository checks, generated files, documentation rules, and
change intents. Please open an issue to discuss a large change before you
send a pull request.

## Licence

ECCC source data is used under the [Environment and Climate Change Canada Data Server End-use Licence](https://eccc-msc.github.io/open-data/licence/readme_en/); derived forecasts retain its attribution requirement. NOAA HRRR, RRFS, GFS, and GOES-18 data are public-domain products distributed through the [Open Data Dissemination program](https://www.noaa.gov/information-technology/open-data-dissemination). Code is [MIT licensed](LICENSE).

<p align="center">Made with <strong>♥</strong> by Justin Watts.</p>
