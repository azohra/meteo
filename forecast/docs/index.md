---
title: "Forecast: engine and CLI"
description: "The forecast engine and its meteo CLI. It fetches ECCC and NOAA model data for the launches you catalogue, derives soaring quantities, and publishes the versioned documents that @azohra/meteo.briefing reads."
---

`@azohra/meteo.forecast` fetches ECCC and NOAA model data, samples it at the
launches in your [site catalogue](/docs/glossary/#site-catalogue), derives
soaring quantities, and writes versioned JSON documents alongside append-only
gzip history archives and sidecar indexes.
[`@azohra/meteo.briefing`](/docs/briefing/) reads everything the engine
publishes.

The engine ingests three provider formats: whole GRIB2 files from ECCC
Datamart, byte-ranged NOAA GRIB2 records located via `.idx` sidecars, and
NetCDF-4 granules from NOAA's GOES-18 bucket. GRIB2 decoding runs in pure
TypeScript via [`@azohra/meteo.grib`](/docs/grib/).

## Install

Requires Node 22 or later. Installing the package provides the `meteo` CLI
(`meteo <capability> <command>`):

```sh
pnpm add @azohra/meteo.forecast
pnpm exec meteo forecast build --model hrrr-conus --sites ./sites.json --output ./public/data --dry-run
pnpm exec meteo forecast terrain --sites ./sites.json
```

From a checkout of this repository, build first with `mise run //forecast:build`
and invoke `node forecast/dist/cli.js forecast ...` instead of `pnpm exec meteo`.

## Transfer cost

Every build downloads live provider data. See
[Forecast model feeds](/docs/forecast/forecast-model-feeds/) for per-model
transports and run sizes, and schedule builds no more often than each provider
publishes new runs.

<a id="engine-not-instance"></a>

## The engine and your instance

This package is the engine; the project does not operate a public production
instance. Each [operator](/docs/glossary/#operator) runs an instance from
their own repository containing their schedule, `sites.json`, and storage
credentials. The reference operator pipeline is
[`azohra/acrophobia-forecasts`](https://github.com/azohra/acrophobia-forecasts).

Every instance writes identical document shapes at identical paths, so any
tool built on `@azohra/meteo.briefing` works against any deployment.

## Publish forecasts

Follow these guides in order to set up a scheduled forecast deployment:

| Step | Page | What you do |
| --- | --- | --- |
| 1 | [Configure launches](/docs/forecast/configure-launches/) | Author `sites.json` and generate `site-context.json` |
| 2 | [Choose models](/docs/forecast/choosing-models/) | Pick models by resolution and horizon, and find each `--model` slug |
| 3 | [Run one model](/docs/forecast/run-one-model/) | Dry-run and execute your first model build |
| 4 | [Environment and credentials](/docs/forecast/environment/) | Configure `METEO_DATA_BASE`, S3 credentials, and host overrides |
| 5 | [Schedule builds](/docs/forecast/schedule-builds/) | Trigger builds on provider publication cadences |
| 6 | [Tune the wire](/docs/forecast/tune-the-wire/) | Read `[wire]` reports to choose hosts and balance lanes |
| 7 | [Publish static output](/docs/forecast/static-output/) | Upload documents and control public or member access |

## Reference

| Page | Covers |
| --- | --- |
| [Forecast architecture](/docs/forecast/architecture/) | Module-by-module pipeline from provider bytes to published files |
| [Meteogram derivations](/docs/forecast/derivation-science/) | Equations, constants, fallbacks, and renderer-only transforms |
| [The mountain the model sees](/docs/forecast/the-mountain-the-model-sees/) | Model terrain smoothing, launch elevation, relief, and land cover |
| [Model capabilities](/docs/forecast/model-capabilities/) | Capability tokens, field semantics, and handling omitted fields |
| [Forecast model feeds](/docs/forecast/forecast-model-feeds/) | Dated provider facts: paths, schedules, quirks, transfer sizes, and licences |
| [Provider transports](/docs/forecast/provider-transports/) | Whole-file ECCC sampling, NOAA `.idx` byte ranges, and GOES granules |
| [Builder contract](/docs/forecast/builder-contract/) | Invariants every model builder must preserve |
