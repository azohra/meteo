# `@azohra/meteo.station`

Live weather stations for meteo by Azohra. Adapters read WindNerd,
WeatherFlow Tempest, Campbell Scientific loggers, Ecowitt, Holfuy,
OpenWindMap, METAR, or your own hardware and convert readings to one wire
contract. A handler you mount on your server serves every station as a single
feed — with optional pluggable `StationArchive` persistence for rolling
history and climatology — and React components or custom elements render that
feed on your page in your own styles, without a vendor iframe.

## Surface

| Entry point | What it is |
| --- | --- |
| `@azohra/meteo.station` | Server- and client-safe core: the wire contract (Zod), the separate operator-only `StationConnectivity` backhaul contract, pure derivations (period stats, compass, freshness, unit and threshold conversion), chart geometry, and shared display helpers. |
| `@azohra/meteo.station/client` | Framework-free client data layer: `createJsonPoller` and stores (`createStationFeedStore`, `createStationCurrentStore`, `createStationStore`, `createStationLiveStore`). Safe to import anywhere; runs in the browser. |
| `@azohra/meteo.station/server` | Server-only adapters (`windnerd`, `tempest` with history and Rapid Wind live streaming, configurable `campbell`, `ecowitt` with history and push parsing, `holfuy`, `openwindmap`, `metar`), `defineStationAdapter`, pluggable `StationArchive` (`memoryStationArchive`, JSONL helpers, `buildArchiveClimatology`), data loaders (`loadStationFeed`, `loadStationCurrent`, `loadHologramConnectivity`), and the mountable feed handler. Cannot enter a client bundle. |
| `@azohra/meteo.station/react` | `StationFeedProvider`, polling and live hooks (`useStation`, `useStationFeed`, `useStationCurrent`, `useStationLive`, `useStationClimatology`), composite components (`StationCard`, `WindHistoryChart`, `WindSampleStrip`, `WindRose`, `StationTable`, and others), and inline atoms (`Speed`, `Gust`, `Direction`, `Dial`, `Sparkline`, `Readout`, and others). See [`docs/`](docs/) for the full list. |
| `@azohra/meteo.station/elements` | Matching light-DOM custom elements (`<meteo-station-feed>` including the `live` attribute, `<meteo-station-card>`, `<meteo-station-table>`, `<meteo-wind-sample-strip>`, charts, and atoms) with no framework dependency, kept byte-identical to React by a parity suite. Import `/elements/register` to define all elements. |
| `@azohra/meteo.station/styles.css` | Default stylesheet shared by both bindings and aligned with `--meteo-*` tokens in `@azohra/meteo.briefing/styles.css`. |

## Example

```tsx
import { StationFeedProvider, useStation, StationCard } from "@azohra/meteo.station/react";
import "@azohra/meteo.station/styles.css";

function LiveWind() {
  const { feed, receivedAtMs } = useStation("/api/wind", "launch");
  if (!feed) return null;
  return (
    <div className="meteo-root">
      <StationFeedProvider feed={feed} receivedAtMs={receivedAtMs}
        thresholds={{ unit: "kmh", values: [12, 20, 28] }}>
        <StationCard />
      </StationFeedProvider>
    </div>
  );
}
```

## Documentation

The documentation is in [`docs/`](docs/) and published at
<https://meteo.azohra.com/docs/station/>. JSON Schema for the wire
documents is in [`schema/`](schema/).

## Stability

The package is pre-1.0. The wire contract and environment helpers are
stable, and the handler's internals are not. Pin a minor version if you use
anything beyond the documented surface.

MIT © Justin Watts
