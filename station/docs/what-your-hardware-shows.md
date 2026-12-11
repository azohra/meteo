---
title: What your hardware shows
description: "The capability flags each adapter declares, and which display surfaces appear, degrade, or stay hidden for your station."
---

Every station on the wire declares its
[capabilities](/docs/station/wire-contract/), and components render from that
declaration alone. Missing capabilities omit their panels rather than showing
placeholder data.

## What each vendor declares

| Vendor | `gustLull` | `temperature` | `conditions` | `history` | `live` | `battery` | `recentSummaries` |
|---|---|---|---|---|---|---|---|
| [WindNerd](/docs/station/adapters/windnerd/) | yes | if configured | pressure, if configured | **yes** | **yes** | if configured | **yes** |
| [Tempest](/docs/station/adapters/tempest/) | yes | yes | yes | **no** | no | no | no |
| [Campbell](/docs/station/adapters/campbell/) | yes | yes | no | **yes** | no | no | no |
| [Ecowitt](/docs/station/adapters/ecowitt/) | yes | yes | yes | **no** | no | if configured | no |

A [custom adapter](/docs/station/adapters/) declares its own capabilities.

## What each capability turns on

| Capability | With it | Without it |
|---|---|---|
| `history` | `WindHistoryChart`, `TrendChart`, `Sparkline`, `DailyPattern` | Charts return hidden so `StationCard` omits the chart slot instead of drawing an empty frame; `Sparkline` requires at least two points and `DailyPattern` has nothing to aggregate |
| `live` | `/live` SSE stream, `useStationLive` / `createStationLiveStore`, `WindSampleStrip`, `CompassFan` | `/live?station=` returns **404**, live hooks stay disconnected, and live-only components have no input |
| `conditions` | `AirMatrix` columns, pressure and extended air readouts | Station adds no column and readouts stay hidden |
| `temperature` | Temperature readouts and temperature trend series | Hidden |
| `gustLull` | Gust and lull flanks on strips and current readouts | Hidden |
| `battery` | `telemetry.batteryVoltage` on the wire | No built-in component reads it today; exposed for custom consumers |
| `recentSummaries` | Source-maintained rolling step blocks (WindNerd: ten 1-minute and twelve 5-minute steps), updated by live `summaries` frames and rendered by `RecentSummaries` / `<meteo-recent-summaries>` | Component renders nothing; clients cannot derive these from the ~10-minute sample ring |

## Layout notes

- **Stations without `history` (Tempest, Ecowitt):** `StationCard` renders the
  dial and readouts without a chart panel. Pair them with a history-capable
  station if you want a full-width card, or plan for the compact layout.
- **Stations without `live`:** Only WindNerd declares `live` today. Live
  streaming applies per station, so mixed fleets can enable it selectively;
  Tempest-only or Ecowitt-only pages should not call `useStationLive`.
