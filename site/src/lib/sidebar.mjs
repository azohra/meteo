/* Capability sections start collapsed; Starlight opens the one holding the
   current page, so a reader sees the map first and one section in full.
   Each package with more than a handful of pages splits into guides (tasks
   to follow) and reference (facts to look up). */
export const sidebar = [
  {
    label: "Start here",
    items: [
      { slug: "docs", label: "Project overview" },
      { slug: "docs/club-starter", label: "Club starter" },
      { slug: "docs/glossary", label: "Glossary" },
      { slug: "docs/compatibility", label: "Compatibility" },
    ],
  },
  {
    label: "Briefing",
    collapsed: true,
    items: [
      { slug: "docs/briefing", label: "Overview" },
      {
        label: "Guides",
        items: [
          { slug: "docs/briefing/render-first-meteogram", label: "Render a first Meteogram" },
          { slug: "docs/briefing/reading-a-meteogram", label: "Read a Meteogram" },
          { slug: "docs/briefing/run-an-ingest", label: "Run an ingest" },
          { slug: "docs/briefing/wire-an-inspector", label: "Wire an inspector" },
        ],
      },
      {
        label: "Reference",
        items: [
          { slug: "docs/briefing/contract", label: "Contract" },
          { slug: "docs/briefing/transport", label: "Transport" },
          { slug: "docs/briefing/derive", label: "Pure derivations" },
          { slug: "docs/briefing/analyze", label: "Analyze a profile" },
          { slug: "docs/briefing/compare", label: "Compare profiles" },
          { slug: "docs/briefing/history", label: "History and convergence" },
          { slug: "docs/briefing/sounding", label: "Sounding" },
          { slug: "docs/briefing/hodograph", label: "Polar hodograph" },
          { slug: "docs/briefing/compare-board", label: "Compare board" },
          { slug: "docs/briefing/client", label: "Live client store and selection" },
          { slug: "docs/briefing/react", label: "React components" },
          { slug: "docs/briefing/elements", label: "Custom elements" },
          { slug: "docs/briefing/theming", label: "Theming and dark mode" },
          {
            label: "Meteogram internals",
            collapsed: true,
            items: [
              { slug: "docs/briefing/scene", label: "Scene graph" },
              { slug: "docs/briefing/svg", label: "SVG renderer and key" },
            ],
          },
          {
            label: "Documents",
            collapsed: true,
            items: [
              { slug: "docs/briefing/profile-document", label: "Profile" },
              { slug: "docs/briefing/smoke-document", label: "Smoke" },
              { slug: "docs/briefing/observation-document", label: "Observations" },
              { slug: "docs/briefing/site-context-document", label: "Site context" },
              { slug: "docs/briefing/manifest", label: "Manifest" },
              { slug: "docs/briefing/catalogue", label: "Model catalogue" },
              { slug: "docs/briefing/ensemble-values", label: "Ensemble values" },
              { slug: "docs/briefing/history-archives", label: "History archives" },
            ],
          },
          { slug: "docs/briefing/versioning", label: "Package versioning" },
        ],
      },
    ],
  },
  {
    label: "Forecast",
    collapsed: true,
    items: [
      { slug: "docs/forecast", label: "Engine and CLI" },
      {
        label: "Guides",
        items: [
          { slug: "docs/forecast/configure-launches", label: "Configure launches" },
          { slug: "docs/forecast/choosing-models", label: "Choose models" },
          { slug: "docs/forecast/run-one-model", label: "Run one model" },
          { slug: "docs/forecast/environment", label: "Environment and credentials" },
          { slug: "docs/forecast/schedule-builds", label: "Schedule builds" },
          { slug: "docs/forecast/tune-the-wire", label: "Transport tuning" },
          { slug: "docs/forecast/static-output", label: "Publish static output" },
        ],
      },
      {
        label: "Reference",
        items: [
          { slug: "docs/forecast/architecture", label: "Forecast architecture" },
          { slug: "docs/forecast/derivation-science", label: "Meteogram derivations" },
          { slug: "docs/forecast/the-mountain-the-model-sees", label: "Model terrain vs launch" },
          { slug: "docs/forecast/model-capabilities", label: "Model capabilities" },
          { slug: "docs/forecast/forecast-model-feeds", label: "Forecast model feeds" },
          { slug: "docs/forecast/provider-transports", label: "Provider transports" },
          { slug: "docs/forecast/builder-contract", label: "Builder contract" },
        ],
      },
    ],
  },
  {
    label: "Station",
    collapsed: true,
    items: [
      { slug: "docs/station", label: "Live station display" },
      {
        label: "Guides",
        items: [
          { slug: "docs/station/getting-started", label: "Getting started" },
          { slug: "docs/station/what-your-hardware-shows", label: "What your hardware shows" },
          { slug: "docs/station/theming", label: "Theming" },
          { slug: "docs/station/connectivity", label: "Connectivity" },
          { slug: "docs/station/component-gallery", label: "Component gallery" },
        ],
      },
      {
        label: "Reference",
        items: [
          {
            label: "Adapters",
            collapsed: true,
            items: [
              { slug: "docs/station/adapters", label: "How adapters work" },
              { slug: "docs/station/adapters/windnerd", label: "WindNerd" },
              { slug: "docs/station/adapters/tempest", label: "Tempest" },
              { slug: "docs/station/adapters/campbell", label: "Campbell" },
              { slug: "docs/station/adapters/ecowitt", label: "Ecowitt" },
              { slug: "docs/station/adapters/holfuy", label: "Holfuy" },
              { slug: "docs/station/adapters/openwindmap", label: "OpenWindMap" },
              { slug: "docs/station/adapters/metar", label: "METAR" },
            ],
          },
          { slug: "docs/station/react", label: "React" },
          { slug: "docs/station/elements", label: "Custom elements" },
          { slug: "docs/station/client-data", label: "Client data" },
          { slug: "docs/station/climatology", label: "Climatology" },
          { slug: "docs/station/wire-contract", label: "Wire contract" },
        ],
      },
    ],
  },
  {
    label: "SkySight",
    collapsed: true,
    items: [
      { slug: "docs/skysight", label: "Overview" },
      { slug: "docs/skysight/oauth", label: "OAuth, PKCE, and device pairing" },
      { slug: "docs/skysight/tiles-and-routing", label: "Tiles, point forecasts, and routing" },
    ],
  },
  {
    label: "GRIB",
    collapsed: true,
    items: [
      { slug: "docs/grib", label: "GRIB2 in pure TypeScript" },
      { slug: "docs/grib/coverage", label: "What it decodes" },
      { slug: "docs/grib/correctness", label: "ecCodes verification" },
      { slug: "docs/grib/jpeg2000", label: "JPEG 2000 worker pool" },
    ],
  },
  {
    label: "JPEG 2000",
    collapsed: true,
    items: [
      { slug: "docs/j2k", label: "A T.800 decoder in TypeScript" },
      { slug: "docs/j2k/subset", label: "Supported subset" },
      { slug: "docs/j2k/correctness", label: "Correctness" },
      { slug: "docs/j2k/performance", label: "Performance" },
    ],
  },
  {
    label: "Core",
    collapsed: true,
    items: [
      { slug: "docs/core", label: "Overview" },
      { slug: "docs/core/conventions", label: "Units, angles, and wind" },
      { slug: "docs/core/failures-and-schema", label: "Failures and schema artifacts" },
    ],
  },
];
