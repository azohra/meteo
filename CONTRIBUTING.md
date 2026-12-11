# Contributing to meteo

Focused fixes and additions that strengthen meteo's published contracts, meteorological methods, or documentation are welcome. For a substantial change, open an issue first to settle the approach before writing code.

## Set up the workspace

Install [mise](https://mise.jdx.dev/) and clone the repository. mise supplies the pinned toolchain. The first task run from the repository root installs workspace dependencies and Chromium for the browser suite, and re-runs whenever the lockfile changes.

## Verify a change

Run the narrowest useful task while you work:

```sh
mise run lint       # formatting and linting
mise run content    # documentation links, structure, and typography
mise run test       # shell and package test suites
mise run check      # the complete repository check suite
```

`mise tasks ls` lists all root tasks. `mise run check` must pass before committing; GitHub Actions runs the same checks on pull requests and manual dispatches.

Keep tests deterministic: use committed provider fixtures, fixed clocks, explicit time zones, and synthetic scenarios. Keep network checks and live provider probes separate from the test suite.

## Change the source, not its output

Several committed files are generated. Edit their source and run the matching task:

| Output | Source | Task |
| --- | --- | --- |
| JSON Schemas | Package contracts and schema tables | `mise run schemas` |
| Synthetic forecast profiles and index | `scenarios/definitions/`, catalogue inputs, and the forecast generator | `mise run scenarios:generate` |
| Documentation figures and social images | Figure generators, authored SVG sources, and scenario profiles | `mise run figures` |
| Station documentation assets | Station components, styles, and asset generator | `mise run station-assets` |

Package builds in `dist/`, the built site, and the committed sample dataset are also derived artifacts; regenerate them instead of patching them by hand.

Review every golden SVG failure before updating snapshots. Check geometry, labels, units, stable IDs, colour meaning, and accessibility. Unrelated golden churn usually signals an unstable input.

## Code and documentation standards

Follow the [brand guide](BRAND.md) for product naming, meteorological language (including preserving missing data instead of substituting zero), visual boundaries, and accessibility. In code and docs:

- Validate external data at package boundaries; internal layers should rely on parsed contracts.
- Keep data and derivation logic independent of renderers.
- Update implementation, tests, generated artifacts, and affected documentation in the same change.
- Give each fact one authoritative home and link to it elsewhere. Verify commands, links, package names, provider claims, and current behaviour before committing, and date measurements and provider checks.
- Put dated investigations in the logbook and keep living contracts and current provider facts in reference documentation.
- Use straight quotes in repository prose, sentence case for headings, and the vocabulary established in each package's docs.

## Package changes and releases

Published packages version independently. Whenever a change touches a public package, record the affected packages, bump level, and consumer-facing summary with `pnpm change` alongside the code (use `--bump none` with a short reason when a change needs no release). PR Check requires a change intent for every modified public package; Dependabot updates that edit only the lockfile need none, while manifest edits do.

While packages are pre-1.0, use `minor` for features and breaking changes (with migration notes in the summary) and `patch` for compatible fixes. Maintainer release preparation, npm publication, malware-scan timeouts, and recovery steps are documented in [RELEASING.md](RELEASING.md).

## Submit the change

Keep commits focused and use Conventional Commit subjects. A pull request should explain the user-visible change, note the checks that passed, and include a change intent whenever a published package changed.
