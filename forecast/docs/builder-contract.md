---
title: Builder contract
description: The invariants every deterministic and ensemble model builder must preserve.
---

This page is for contributors writing or reviewing a builder module; CLI
operators do not need it.

A builder translates one verified provider feed into the shared source-hour
shape, then delegates derivation and publication to shared code. Builders do
not alter the published JSON schema or renderer behaviour.

## Required invariants

1. **Catalogue agreement:** slug, kind, levels, cadence, horizon, capability
   flags, and field semantics match `models.json`.
2. **Complete runs only:** select a provider cycle only after its final
   declared product is available, and skip an already-published
   `referenceTime` without rewriting output.
3. **Domain bounds:** check nearest-gridpoint distance and fail on
   out-of-domain sites instead of publishing a clamped boundary sample.
4. **Normalized units and wind:** convert all values to the profile contract's
   units and meteorological FROM-direction before publication.
5. **Preserve absence:** omit missing records, masked sentinels, and
   unsupported optional fields instead of substituting zero.
6. **Explicit semantics:** pass verified gust, precipitation, and (where
   present) smoke semantics into `deriveSiteForecast` rather than inferring
   them.
7. **Single derivation authority:** builders supply source fields;
   `forecast/src/derive.ts` computes all `derived.*` fields.
8. **Deterministic serialization:** shared rounding and JSON writers control
   output precision and key layout.

## Shared machinery

Builders implement only model-specific URLs, field tables, and provider
quirks, delegating common steps to `builders/common.ts`:

- `BuilderHour` and `BuilderLevel` define source hours and pressure levels.
  `emptyHour(validAt)` initializes numeric fields to `NaN` so an unpopulated
  field is rejected at serialization; `isCompleteLevel(level)` checks that all
  six level fields are present.
- `requiredValue(provider, value, fieldName, site)` and
  `memberRequiredValue(value, field, site, member)` throw named errors on
  missing or non-finite required samples.
- `withDewPointDepression(level)` converts level relative humidity to
  dew-point depression.
- `validTime(referenceTime, forecastHour)`, `manifestInstant()`, and
  `profileInstant()` format shared timestamps.
- `runConcurrent(tasks, maxWorkers)` bounds concurrent work.
- `parseCycleStamp(referenceTime, runHours, name)` and `runReferenceTime(run)`
  validate and format pinned cycle stamps.
- `KELVIN` and `NamedSite` provide shared constants and types.

`derive.ts`, `publish.ts`, and `builders/publication.ts` handle derivation and
output. Each run builder passes its model-specific hooks to `publishRun`,
which resolves the run, checks whether it is already published, and writes
profiles, history archives, and `manifest.json`.

Semantics declarations (invariant 6) derive from the model descriptor:
`modelSemantics` in `forecast/src/builders/eccc.ts` inspects the descriptor's
gust and precipitation fields, and contract tests pin the result against
`models.json`. For example, HRDPS West resolves to
`{ gust: "hourMax", precipitation: "instantRate" }` because its descriptor
reads a gust-max field and instantaneous precipitation rate (`PRATE`).

## Failure behaviour

Any invariant violation fails the build without writing documents; the exact
CLI error strings are listed in
[Run one model](/docs/forecast/run-one-model/#when-a-build-fails). Optional
declared-capability fields may be omitted only where `models.json` and the
builder agree (invariant 5).

## Source hour versus published hour

```text
builder source                     published profile
temperatureC                  ─┐   surface.temperatureC
dewPointDepressionC            ├─→ surface.dewPointC
heat fluxes + sampled levels   ├─→ derived.*
optional provider fields       └─→ optional surface/level fields
```

The source hour is internal and may use provider-facing intermediates such as
dew-point depression; keep those out of the published contract rather than
bypassing derivation.

## Ensemble builders

Ensemble builders derive each member independently and aggregate matching
numeric positions. `run.members` records total ensemble size;
`EnsembleValue.members` records contributing members at that position and may
be smaller when null or censored members are excluded. Wind direction uses
circular aggregation, and `ceiledMembers` appears only where the derivation
hits the column ceiling.

Builder unit tests should use committed fixtures or injected transports so
they run without live provider access.
