# Wire contract artifacts

Language-neutral JSON Schemas emitted from the Zod contract
(`station/src/contract.ts`), plus an annotated example document beside each
schema. Do not edit them by hand — regenerate with `mise run schemas` at the
workspace root, which must reproduce every file byte-identical (verified by the
package test suite).

They are committed rather than build-generated so contract changes appear as
reviewable diffs, and they ship in the npm tarball (`files` lists this
directory, exported as `@azohra/meteo.station/schema/*.json`) so non-JavaScript
consumers can validate against them without a TypeScript build. Every schema
has a `$id` under `https://meteo.azohra.com/schema/`, and the site build
publishes this directory at those URLs.
