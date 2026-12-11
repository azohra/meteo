# Synthetic scenarios

Deterministic recipes for model-shaped forecast data, used for documentation figures and read-side regression tests.

## Core rules

- **Synthetic only.** Generated profiles are test artifacts, not forecasts of past, current, or expected launch conditions. Public figures built from them must show a visible "Synthetic scenario" label and an accessible description.
- **No production model identity.** Definitions use synthetic scenario IDs and abstract `modelShape` values from [`scenario.schema.json`](scenario.schema.json). The validator rejects any ID matching a slug in `forecast/models.json`.
- **Deterministic and offline.** Every definition specifies explicit UTC timestamps, an IANA time zone, a random seed, and local JSON baselines — no ambient clock, system time zone, or network access.
- **Source inputs only, launch-agnostic documents.** Definitions and baselines supply atmospheric source columns without `derived.*` blocks or launch elevations. `deriveSiteForecast` in `forecast/src/derive.ts` computes all derived values, and renderers receive `launch` separately via `MeteogramOptions.launch`.
- **Never hand-edit generated files.** Edit definitions or baselines and regenerate with `mise run scenarios:generate`.

## Why controlled scenarios

Because every profile passes through the production forecast contract and derivations, a figure or test can vary one atmospheric quantity while holding the rest fixed:

| Need | What a controlled scenario provides |
| --- | --- |
| Compare two states | Change one quantity while holding the rest steady |
| Explain uncertainty | Show deterministic and ensemble shapes side by side |
| Demonstrate absence | Omit an unsupported capability instead of substituting zero |
| Test a renderer | Regenerate the same document and expect the same scene |
| Isolate an edge case | Construct a rare but plausible pattern without waiting for it to occur |

Offline model output can calibrate plausible ranges; figures and tests consume the committed profile. A figure should show one clear relationship in its static frame, include units and an accessible description, and add interactive controls only when varying an input reveals something the static frame cannot.

## Directory layout

```text
scenarios/
├── scenario.schema.json        definition schema and closed vocabulary
├── catalog/                    the three synthetic sites used by examples
│                               and the committed sample dataset
├── definitions/                one discoverable recipe per top-level JSON file
│   └── invalid/                rejection fixtures, never discovered as scenarios
├── baselines/                  source-shaped inputs and provenance records
├── generated/                  generated profile documents (do not hand-edit)
├── index.json                  generated public registry
└── index.schema.json           emitted from the forecast package's
                                scenario-index contract (do not hand-edit)
```

The scenario runner discovers only `scenarios/definitions/*.json` and resolves baseline paths relative to `scenarios/` (not the definition file or current working directory).

`catalog/` contains the three synthetic sites (`test-hill`, `test-ridge`, and `test-valley`) whose `sites.json` and `site-context.json` back documentation examples, the committed sample dataset, and the relief and land-cover figures on [The mountain the model sees](https://meteo.azohra.com/docs/forecast/the-mountain-the-model-sees/).

`index.json` is the generated registry listing each scenario's lesson metadata (including `launch`), output path(s), and SHA-256 hash. Its schema is defined in `forecast/src/scenario/contract.ts`, emitted to `index.schema.json` by `mise run schemas`, and checked by both the generator and the site registry. Scenarios without generated output are omitted from the index.

## Definition structure

[`scenario.schema.json`](scenario.schema.json) is the authoritative definition schema. A few design choices are worth highlighting:

- `launch` declares the elevation the lesson uses. It is published in `index.json` (and read by assertions as `launch.elevationM`) so renderers can pass it as `MeteogramOptions.launch`, while the generated forecast document stays launch-agnostic. Baselines containing the retired `siteAltitudeM` field are rejected.
- `modelShape` selects one of four abstract transport shapes:

| Shape | Structural promise |
| --- | --- |
| `hourly-rich` | Hourly levels, heat fluxes, gust, CAPE/CIN, model PBL height, and cloud layers |
| `hourly-core` | Hourly levels and heat fluxes without optional science fields |
| `three-hourly-regional` | Three-hour steps and a reduced pressure-level set |
| `ensemble-five-level` | Member-derived percentile output on exactly five pressure levels |

- **Ensembles (`kind: "ensemble"`)** declare a member count and seeded source-field perturbations: `symmetric` (balanced ranks over the declared spread), `uniform` (bounded half-range), or `normal` (standard deviation). Correlation selects one draw per whole column, per hour, per pressure level, or per source position. Each member column runs through `deriveSiteForecast` independently before entering the production ensemble aggregator.
- **Comparisons (`kind: "comparison"`)** declare two to four neutral variant IDs targeted by variant-specific transforms (`target`). Output filenames include the variant ID, and `index.json` stores the matching neutral label beside each path without making claims about correctness or probability.

## Transform vocabulary

Transforms modify source inputs only; the schema rejects anything outside this list and forbids writing to `derived.*`:

| Type | Effect on source input |
| --- | --- |
| `surface-field-curve` | Set a declared surface field at scenario-hour offsets |
| `temperature-offset` | Offset level temperature within an MSL altitude band |
| `dew-point-depression-offset` | Offset level dew-point depression within an MSL altitude band |
| `wind-speed-scale` | Scale non-negative level wind speed within an MSL altitude band |
| `wind-direction-rotate` | Rotate level wind direction within an MSL altitude band |
| `pressure-tendency` | Apply a surface-pressure change per scenario hour |
| `capability-field` | Explicitly add or omit an optional source field |
| `time-shift` | Shift fixed profile times by a declared whole-hour offset |
| `elevation-adjustment` | Adjust the model elevation by a declared delta |

Scheduled numbers can be constants or `byHour` point sets. Validation rejects duplicate or out-of-range hour offsets, inverted altitude bands, undeclared comparison targets, and capability flags that disagree with the resulting source shape.

**Assertions** verify machine-checkable lessons against generated output, including `derived.*` fields. They address hours by explicit index and pressure levels by exact pressure or nearest height, and presence checks distinguish an absent field from zero. For ensembles, append a percentile key (for example `derived.usableLiftTopM.p50`) or `.members` for contributor count; circular-median wind direction and pressure coordinates are plain numbers without a suffix, and nearest-height selectors order levels by their median (`p50`) height.

## Baselines and provenance

A `synthetic` baseline is authored from scratch in the source shape `deriveSiteForecast()` expects, with no observational or forecast provenance.

A `calibrated` baseline may be reconstructed from real provider output to keep magnitudes and vertical structure realistic, strictly as calibration input. The website must never import it directly, and public prose must not present its timestamps as a current or historical forecast. Its definition must reference a sibling `*.provenance.json` file recording:

- provider and model;
- model reference time and capture date;
- source URL or feed identifier and attribution/licence terms;
- capture site identity and coordinates;
- retained fields, omitted fields, and reconstruction method;
- numeric tolerances introduced by reconstruction; and
- repository revision and `[verified YYYY-MM-DD]` date for provider facts.

At generation time, the definition's `site`, `timeZone`, and `clock` overwrite baseline metadata (rebuilding valid times from `startAt`, `stepHours`, and `hourCount`), so a baseline supplies only atmospheric source columns.

## Validation fixtures

`definitions/minimal-valid.json` is the smallest valid recipe: two fixed hourly columns with no `derived` block.

Fixtures under `definitions/invalid/` each test one required rejection:

- `missing-lesson.json` omits `lesson`.
- `unknown-transform.json` uses an operation outside the transform vocabulary.
- `invalid-clock.json` uses a two-hour step with an hourly shape.
- `direct-derived-authorship.json` attempts to transform `derived.thermalVelocityMps`.

Run the schema, fixture, generated-output, and registry checks together:

```sh
mise run scenarios:check
```
