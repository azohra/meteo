---
title: Failures and schema artifacts
description: The closed upstream-failure vocabulary shared by transports, the shared zod schema primitives, and the JSON Schema artifact renderer used by capability packages.
---

`@azohra/meteo.core` defines the closed vocabulary for upstream failures,
shared zod schema primitives for capability configs, and the JSON Schema
renderer for published wire contracts, in
[`failures.ts`](https://github.com/azohra/meteo/blob/main/core/src/failures.ts),
[`schema.ts`](https://github.com/azohra/meteo/blob/main/core/src/schema.ts),
and
[`schema-artifacts.ts`](https://github.com/azohra/meteo/blob/main/core/src/schema-artifacts.ts).

## The failure vocabulary

When an upstream request fails, wire documents report a reason code from
the four-value `UPSTREAM_FAILURE_REASONS` tuple:

| Reason | Meaning |
|---|---|
| `upstream_error` | The upstream returned an error response or refused the connection. |
| `timeout` | The request timed out or was aborted. |
| `rate_limited` | The upstream rejected the request due to rate limits. |
| `contract_break` | The upstream responded, but the payload did not match the expected contract. |

The vocabulary splits into two types. `UpstreamFailureReason` covers all
four wire codes. `UpstreamErrorReason` excludes `contract_break`, because
`UpstreamError` is only thrown for transport failures; `contract_break` is
produced solely by the error mapper.

- `UpstreamError` is thrown by transports when the cause of an upstream
  failure is known. Its `reason` property defaults to `"upstream_error"`
  alongside the error message.
- `unavailableReasonForError(error)` maps any thrown value to an
  `UpstreamFailureReason`: an `UpstreamError` preserves its `reason`, an
  `Error` named `TimeoutError` or `AbortError` maps to `timeout`, a
  `TypeError` maps to `upstream_error` (because `fetch` rejects network
  refusals with `TypeError`), and anything else maps to `contract_break`.

```ts
import { UpstreamError, unavailableReasonForError } from "@azohra/meteo.core";

try {
  throw new UpstreamError("provider returned 429", "rate_limited");
} catch (error) {
  const reason = unavailableReasonForError(error); // "rate_limited"
}
```

Only the reason code crosses the wire; messages, retries, and presentation
are up to the consumer.

"Closed" applies to transport-reported failures. A capability's wire
contract may extend the union with non-upstream codes: station's
`UNAVAILABLE_REASONS` adds `not_configured`, documented in
[its wire contract](/docs/station/wire-contract/).

## Schema primitives

Shared zod validators in
[`schema.ts`](https://github.com/azohra/meteo/blob/main/core/src/schema.ts)
are reused across capability configs:

- `ianaTimeZone`: validates strings accepted by `Intl.DateTimeFormat` as a
  time zone, failing with `not an IANA time zone`.
- `httpUrl`: validates parseable URLs with an `http:` or `https:` protocol.
- `positionFields`: the optional position fields spread into station
  configs — `elevationM` (finite), `latitude` (−90 to 90), and `longitude`
  (−180 inclusive to 180 exclusive). Rejecting 180 gives every meridian one
  canonical longitude (the
  [Tempest adapter](/docs/station/adapters/tempest/) normalizes 180 to −180
  before validating). All three fields are nullish, so omitted positions
  validate as `null` or `undefined`.

## Schema artifacts

Each capability that publishes wire documents also commits JSON Schema files
under its `schema/` directory
([briefing](https://github.com/azohra/meteo/tree/main/briefing/schema),
[station](https://github.com/azohra/meteo/tree/main/station/schema)),
rendered by `schema-artifacts.ts`. Consumers of briefing or station rely on
those published files and do not call this API directly.

- `SchemaArtifact` declares one schema file: `fileName`, `title`, the zod
  `schema` it is generated from, and an optional `description`.
- `ExampleArtifact` declares an example wire document committed beside the
  schemas, validated against its schema before writing so examples cannot
  drift from their contracts.
- `schemaArtifactJson(artifact)` produces the shipped JSON Schema draft
  2020-12 object wrapped with `$schema`, `title`, optional `description`,
  and `$id` (`https://meteo.azohra.com/schema/<fileName>`).
- `renderJsonArtifact(value)` and `renderSchemaArtifact(artifact)` serialize
  two-space-indented JSON with a trailing newline.

Conversion runs with zod's `io: "input"` option so published schemas omit
`additionalProperties: false`. Wire readers ignore unknown keys to allow
forward-compatible contract evolution.

Committed schemas are generated from their zod definitions and ship with
each package; the zod schemas and parse guards remain the runtime authority.
