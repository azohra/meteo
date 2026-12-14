---
"@azohra/meteo.core": minor
---

Split Zod schema primitives and JSON Schema artifact helpers into `@azohra/meteo.core/schema` so the root `@azohra/meteo.core` entry stays zero-dependency math for browser bundles. Fix `plausibleWindMps` on non-finite inputs, `meanDirectionDeg` on cancelling vectors (returns `null`), full-circle `DirectionArc` handling (`0..360`), `unavailableReasonForError` over-catching parser `TypeError`s, and `+180` longitude validation.

Migration: import `httpUrl`, `ianaTimeZone`, `positionFields`, `renderJsonArtifact`, `renderSchemaArtifact`, `schemaArtifactJson`, `ExampleArtifact`, and `SchemaArtifact` from `@azohra/meteo.core/schema`.
