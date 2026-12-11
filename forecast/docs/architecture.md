---
title: Forecast architecture
description: Follow provider bytes through sampling, derivation, rounding, current publication, and append-only history.
---

The supported interface of `@azohra/meteo.forecast` is the `meteo` CLI
(`pnpm exec meteo`, or `node forecast/dist/cli.js` from a workspace checkout)
and the versioned documents it writes.

![Five numbered stages in three lanes, from an upstream model cycle through the engine's probe, build and publish steps to the browser's read below the static-dataset boundary.](figures/publication-flow.svg)

Inside the builder stage, each step belongs to one module.

![A vertical chain from models.json and sites.json through transport, sampling, source-shaped hours, deriveSiteForecast, and rounding plus validation, which fans out to the profile, manifest and history files.](figures/builder-stage.svg)

## Responsibility by module

| Area | Repository home | Responsibility |
| --- | --- | --- |
| CLI and scoped paths | `forecast/src/cli.ts`, `forecast/src/config.ts` | Select model(s), validate site and output paths, cap steps (`--max-steps` applies to every model, GOES granules included), and dispatch with explicit configuration rather than ambient state |
| Site catalogue | `sites.ts` | Load the versioned, identity-only `sites.json` envelope and reject unknown fields or unsupported schema versions |
| Provider transport plumbing | `providers/transport.ts` | Shared User-Agent, request timeout, backoff, and download telemetry recorded in manifests |
| Provider clients | `providers/datamart.ts`, `providers/noaa.ts`, and `@azohra/meteo.grib` | Fetch, byte-range read, decode, sample sites, and record transport counters |
| Published-dataset reads | `dataset.ts` | Read published manifests and history (over HTTPS via `METEO_DATA_BASE`, or S3 directly when credentials are set) to skip current runs and seed history appends |
| Builder registry | `builders/registry.ts` | Maps each catalogued model slug to an options-only entry in `models.json` order, dynamically importing each builder only when invoked |
| Builder helpers | `builders/common.ts` | Shared forecast-slot timestamps, bounded concurrency pool, and source-hour/level skeletons |
| Builders | `builders/*.ts` | Probe run completeness, fetch declared fields, preserve absence, and assemble source hours |
| Shared field science | `sentinel.ts` and moisture helpers from `@azohra/meteo.briefing/derive` | Inverse-Magnus dew-point depression for RH-only feeds, and masking of ECCC CAPE/CIN sentinels |
| Derivation | `derive.ts` | Compute published profile blocks and model-dependent derived values, calling `usableLiftTopM` from `@azohra/meteo.briefing/derive` at 1 m/s sink |
| Ensemble aggregation | `ensemble.ts` | Aggregate per-member profiles into percentiles, including circular wind and censored-member counts |
| Publication | `publish.ts` | Round contract fields, write JSON, append gzip history, and build `runs.json` |
| History mechanics | `history.ts` | Split gzip members and recompute each month's [sidecar byte-offset index](/docs/briefing/history-archives/#the-sidecar-index) on every append |
| Site context | `terrain.ts` | One-shot `site-context.json` measurement (elevation, slope/aspect, relief, land cover); geospatial dependencies load only when `terrain` runs |
| Teaching scenarios | `scenario/` | Generate deterministic fixture profiles through the same derivation code (source-checkout tooling only, not part of the CLI surface) |

## Authority boundary

The [project overview](/docs/#who-owns-each-value) divides value ownership
between `@azohra/meteo.forecast` and `@azohra/meteo.briefing`.
[Meteogram derivations](/docs/forecast/derivation-science/) document the
equations, constants, fallbacks, and renderer-side transforms, and the
[builder contract](/docs/forecast/builder-contract/) specifies the invariants
every model module must preserve.
