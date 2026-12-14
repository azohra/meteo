# Committed sample dataset

One real HRDPS continental run (`referenceTime` 2026-08-12T12:00:00Z),
captured by the engine over the three synthetic sites in
[`scenarios/catalog/`](../../../scenarios/catalog/) and served at
`https://meteo.azohra.com/data-sample/`. It is captured engine output, so
regenerate it instead of editing it by hand.
`briefing/test/data-sample-contract.test.ts` checks every document against
the published contract guards.

## How it was generated

```sh
mise run //forecast:build
node forecast/dist/cli.js forecast build --model hrdps-continental \
  --sites scenarios/catalog/sites.json --output site/public/data-sample --max-steps 8
```

`models.json` is `meteo forecast catalogue --output`. `runs.json` matches the
output of `meteo forecast runs-index --output`, which reads published manifests
remotely from `METEO_DATA_BASE` or the configured S3 bucket. `sites.json` and
`site-context.json` are verbatim copies from `scenarios/catalog/`.
Re-running captures a newer run, so regeneration replaces the sample
rather than reproducing it.

## The eight-step truncation

`--max-steps 8` is deliberate. HRDPS continental publishes 48 hourly
steps, and the sample keeps hours 1–8 to stay small. It shows every document
shape, but it is not the model's horizon.

## Attribution

Derived from ECCC HRDPS source data used under the
[Environment and Climate Change Canada Data Server End-use Licence](https://eccc-msc.github.io/open-data/licence/readme_en/);
derived output retains that attribution requirement.
