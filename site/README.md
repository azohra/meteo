# meteo.azohra.com

Astro renders the logbook entries in `src/content/logbook/` and the learning, model,
publishing, and reference guides in `src/content/docs/`. The guides include the living
forecast model feed reference. Teaching figures use deterministic synthetic profiles bundled
at build time. Normal site routes do not fetch the launch catalogue, current manifests, or
current profiles in the browser.

## Developing

Run these from the repository root; the first task installs the frozen
dependencies and the test browser.

```sh
mise run dev                  # dev server; automatic port selection
mise run //site:typecheck    # astro check
mise run //site:build         # -> site/dist/
```

## Source map

- `src/lib/catalogue.ts` parses `forecast/models.json` through the package
  contract at build time, so catalogue drift fails the build before capability
  and horizon figures are generated.
- `src/lib/scenarios.ts` validates generated scenario profiles at build time and
  exposes them to the site as immutable inputs.
- `src/components/labs/` contains interactive teaching figures driven by those
  synthetic profiles using `@azohra/meteo.briefing` derivations and renderers.
- `src/components/docs/`, `logbook/`, `about/`, and `home/` contain figure and
  page components grouped by route family, sharing the frame in
  `src/components/figure/`.
- `src/content/docs/docs/` is the Starlight documentation portal. Package-owned
  pages enter the collection via committed symlinks — including the document
  references and the forecast model feed reference
  (`forecast/docs/forecast-model-feeds.mdx`). `docs/briefing`, `docs/forecast`,
  `docs/station`, `docs/skysight`, `docs/grib`, `docs/j2k`, and `docs/core` point directly at
  each package's `docs/` directory so each package stays the single source for
  its docs.
- `src/content/logbook/*.mdx` contains the logbook essays with validated
  frontmatter and explicit figure placement. `src/lib/logbook.ts` derives
  archive, navigation, and related-entry metadata from the collection.

## Deploying

`mise run deploy` builds and deploys the static site from a clean
`origin/main` without re-running the test suite. Pushes to `main` run the same
task through GitHub Actions. [`wrangler.jsonc`](wrangler.jsonc) configures the
Cloudflare Worker static-assets target.
