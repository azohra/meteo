---
title: Connectivity
description: "Backhaul health for cellular stations. Covers the StationConnectivity contract, the Hologram loader, what a SIM platform can and cannot report, and why there is no signal field."
---

`StationConnectivity` reports backhaul health for stations that upload over a
cellular SIM. The SIM platform tracks link state that the weather feed does
not: whether a data session is open, when the modem last connected, which
carrier it attached to, and how much data it transferred this billing period.
Backhaul health sits beside the reading (weather) and telemetry (device
power) as a separate concern.

Connectivity stays off the public station feed. Data usage and carrier
details are operational information for the station operator, so the loader
returns a standalone document for private routes (such as an admin view or
health check) without changing the
[wire contract](/docs/station/wire-contract/).

## The contract

`@azohra/meteo.station` exports `stationConnectivitySchema` and
`parseStationConnectivity` for validating the document across your own API.

| Field | Type | Meaning |
|---|---|---|
| `sourceLabel` | string | Backhaul provider name, e.g. `"Hologram"`. |
| `checkedAt` | ISO timestamp | When this snapshot was fetched from the provider (within the cache TTL). |
| `deviceName` | string \| null | Device name on the provider dashboard. |
| `online` | boolean \| null | Whether the modem is in an active data session, reported directly rather than inferred from recent usage. |
| `lastConnectedAt` | ISO \| null | Start time of the current or most recent data session. |
| `carrier` | string \| null | Network the device last attached to, as reported by the provider. |
| `radioTechnology` | string \| null | Radio access technology of the last session, e.g. `"LTE"`. |
| `sim.service` | enum | Normalized SIM lifecycle state: `active`, `paused`, `inactive`, `retired`, or `unknown`. |
| `sim.vendorState` | string \| null | Provider's raw lifecycle state, e.g. `"LIVE"` or `"PAUSED-USER"`. |
| `sim.expiresAt` | ISO \| null | End of the SIM's current term; rolling plans renew across this boundary. |
| `usage.currentPeriodBytes` | int \| null | Bytes transferred in the current billing period. |
| `usage.previousPeriodBytes` | int \| null | Bytes transferred in the previous billing period. |
| `usage.planName` | string \| null | Data plan name. |
| `usage.planIncludedBytes` | int \| null | Included bytes per period, or `null` for flat-rate and pay-per-byte plans. |
| `usage.overageLimitBytes` | int \| null | Operator-configured usage cap, or `null` when uncapped. |
| `lastSession` | object \| null | `{ beganAt, endedAt, bytes }`; `endedAt` is `null` while the session is open. |

As in the [wire contract](/docs/station/wire-contract/#semantics), `null`
means unreported or not applicable, never zero.

## Why there is no signal field

Cellular SIM clouds do not expose modem RSSI; signal strength stays on the
device unless its firmware publishes it separately. From the backhaul API,
connection health comes from `radioTechnology` and `lastConnectedAt`, which
show the radio technology in use and how recently the modem completed a
session.

## The Hologram loader

[Hologram](https://www.hologram.io/) is the SIM platform used by many remote
deployments (including WindNerd OnSpot units). `loadHologramConnectivity`,
exported from `@azohra/meteo.station/server`, reads one device from
Hologram's REST API and normalizes it:

```ts
import { loadHologramConnectivity } from "@azohra/meteo.station/server";

declare const env: { HOLOGRAM_API_KEY: string };

const connectivity = await loadHologramConnectivity({
  apiKey: env.HOLOGRAM_API_KEY,
  deviceId: 4200001,
});
```

`hologramConnectivityConfigSchema` validates the config:

| Field | Type | Meaning |
|---|---|---|
| `apiKey` | string, required | Hologram API key (Settings → API keys), sent as HTTP Basic auth. The key covers every organization its owner belongs to, so no org id is required. |
| `deviceId` | positive integer, required | Numeric device id from the dashboard URL or `GET /api/1/devices`. |

The optional second argument accepts the standard
[`environment`](/docs/station/adapters/#environment-injection) along with
`cacheTtlSeconds` and `apiBase` (for tests and proxies). Failures throw
`UpstreamError` with the standard reason taxonomy, and the loader rejects any
response whose device id does not match the requested one.

Requests hit `GET https://dashboard.hologram.io/api/1/devices/<deviceId>` and
cache for 300 seconds by default under `hologram/device/<deviceId>`. Five
minutes keeps an admin view current for devices that connect roughly hourly
while limiting API requests; pass `cacheTtlSeconds` to change it. The API key
is excluded from the cache key
([the cache trust model](/docs/station/adapters/#the-cache-trust-model)).

Two Hologram response quirks are normalized automatically: an open session's
all-zeros end timestamp becomes `lastSession.endedAt: null`, and a flat-rate
plan's `data: 0` becomes `planIncludedBytes: null`.
