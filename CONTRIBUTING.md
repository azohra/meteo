# Contributing to meteo

Focused fixes and additions that strengthen meteo's published contracts,
meteorological methods, or documentation are welcome. For a substantial change,
open an issue first so the approach can be settled before code is written.

## Set up the workspace

Install [mise](https://mise.jdx.dev/) and clone the repository. mise supplies
the pinned toolchain. The first task run from the repository root installs
workspace dependencies and Chromium for the browser suite, and does so again
whenever the lockfile changes.

## Prove a change

Run the narrowest useful task while you work. These root tasks cover the
common feedback loops:

```sh
mise run lint       # formatting and linting
mise run content    # documentation links, structure, and typography
mise run test       # shell and package test suites
mise run check      # the complete repository proof
```

`mise tasks ls` lists the available root tasks. Before committing,
`mise run check` must pass. GitHub Actions runs the same proof on pull requests
and manual dispatches.

Tests must be deterministic. Use committed provider fixtures, fixed clocks,
explicit time zones, and synthetic scenarios. Keep network checks and live
provider probes separate from the test suite.

## Change the source, not its output

Several committed files are generated. Edit their source and run the owning
task:

| Output | Source | Task |
| --- | --- | --- |
| JSON Schemas | Package contracts and schema tables | `mise run schemas` |
| Synthetic forecast profiles and index | `scenarios/definitions/`, catalogue inputs, and the forecast generator | `mise run scenarios:generate` |
| Documentation figures and social images | Figure generators, authored SVG sources, and scenario profiles | `mise run figures` |
| Station documentation assets | Station components, styles, and asset generator | `mise run station-assets` |

Generated package output in `dist/`, the built site, and the committed sample
dataset are also derived artifacts. Do not patch them to hide drift.

Review a golden SVG failure; do not accept it automatically. Inspect geometry, labels,
units, stable IDs, colour meaning, and accessibility before updating a
snapshot. Unrelated golden churn usually points to an unstable input.

## Keep the contracts clear

- Treat missing provider data as absent. Do not turn it into zero.
- Keep observations distinct from forecasts, provider values from derivations,
  and chart reading from a decision about whether to fly.
- Put units, freshness, uncertainty, attribution, and material limitations next
  to the value they qualify.
- Validate data where it enters the system. Internal layers should rely on the
  parsed contract.
- Keep data and derivation code independent of renderers.
- Update implementation, tests, generated artifacts, and affected prose in the
  same change.

## Write documentation that stays true

Give each fact one authoritative home and link to it elsewhere. Verify commands,
links, package names, provider claims, and current behaviour before committing.
Date measurements and provider checks. Avoid hard-coded inventories that will
go stale when the workspace grows.

The logbook records dated investigations. Living contracts and current provider
facts belong in reference documentation. Examples should run as written against
committed fixtures whenever possible.

Use straight quotes in repository prose. Keep headings in sentence case and use
the vocabulary already established by the relevant package documentation. The
[brand guide](BRAND.md) covers product naming, audience, visual boundaries, and
scientific language.

## Package changes

Published packages version independently. Record the affected packages, version
impact and consumer-facing summary with `pnpm change`, alongside the code.
A package change that needs no release uses `--bump none` with a short reason.
The PR Check requires an intent for each changed public package and previews the
result with pnpm. Shared build or dependency changes still need review for their
impact on package consumers. Dependabot raises a package's dependency range only
when a new release falls outside it, so an update inside the range touches only the
lockfile and needs no intent. One that edits a package's manifest needs one.

While packages are below v1, use `minor` for features and breaking changes, and
`patch` for compatible fixes. Describe breaking changes and their migration in
the summary. The native `versioning.maxBump: minor` setting rejects major releases;
remove that limit deliberately when introducing a stable v1 package.

Merges to main run **Prepare release**, which uses `mise run release:prepare`
to create or update one release PR from `release/main`. Review its package
versions, internal dependency updates, changelogs and `.changeset/ledger.yaml`
together. Leave it open while changes accumulate; merge it when ready to publish.
No release PR is needed when all pending intents specify `none`. The workflow
can also be run manually to refresh the PR.

To prepare the same files locally, use a branch based on current main:

```sh
mise run release:prepare
mise run check
```

pnpm updates versions, dependent packages, changelogs and `.changeset/ledger.yaml`.
Review and commit those files together, then merge the release PR. There is no
separate release-plan file. A release PR changes generated version records; put
new package code and its intents in preceding PRs.

Merging the repository's `release/main` PR starts **Release** automatically from
that exact merge commit. Ordinary development PRs do not publish packages.
For a locally prepared PR on another branch, run **Release** manually with its
full merged version commit SHA in `commit`. Packages are published only by
that workflow; `mise run release` refuses to run anywhere else.
Publication reads the new ledger entries and package version changes from that
commit, builds the packages, publishes to npm and pushes matching package
tags. npm trusted publishing authorizes **Release** by its workflow file,
`release.yml`, so the workflow needs no npm token, and pnpm attaches a
provenance statement to each package. Each package also gets a GitHub Release
containing its generated changelog section. GitHub Releases are not marked as
the repository latest because packages version independently. Publication does
not write to main.

npm scans each version it accepts before serving it, and until the scan ends
the registry answers as if the version had never been published. npm's
[announcement of 2026-07-28](https://github.blog/changelog/2026-07-28-npm-publish-time-malware-scanning-and-dual-use-metadata/)
gives about five minutes as typical and fifteen or more when it is busy; these
packages took from one and a half to just over five minutes in November 2026.
**Release** waits up to twenty minutes for the published versions before it
tags them, and stops without tagging when npm takes longer.

If publication stops partway through, run **Release** manually with the same
merged commit in `commit`, once npm serves the versions it accepted. pnpm
skips versions already on npm, and the release task repairs missing tags and
GitHub Releases. Existing matching releases are skipped. Conflicting notes
stop the operation without overwriting them. Retries also work after main
advances. Existing tags are never moved.

The required PR Check runs the complete proof against an up-to-date base.
Deployment builds the site from main independently of package releases.
Deployment and publication do not repeat the test suite.

## Submit the change

Keep commits focused and use Conventional Commit subjects. A pull
request should explain the user-visible change, identify the proof that passed,
and include a change intent when the published surface moved.
