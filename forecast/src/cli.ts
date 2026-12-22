#!/usr/bin/env node
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { BUILDERS, type RegistryBuildOptions } from "./builders/registry.js";
import {
  DEFAULT_OUTPUT_ROOT,
  PublisherConfigurationError,
  prepareOutputRoot,
  resolvePath,
  validateCorridorsPath,
  validateSitesPath,
  type PublisherConfig,
} from "./config.js";
import {
  generateCorridorLattice,
  mergeCorridors,
  parseCorridors,
  type CorridorDefinition,
} from "./corridors.js";
import type { DatasetOptions } from "./dataset.js";
import { mergeSites, parseSites, SITES_SCHEMA_VERSION, type Site } from "./sites.js";

class CliFailure extends Error {}

class UsageError extends Error {}

const USAGE = "usage: meteo forecast <build|publish|terrain|runs-index|catalogue> ...";
const BUILD_USAGE =
  "usage: meteo forecast build (--model SLUG | --all) --sites PATH|dataset [--sites PATH|dataset ...] " +
  "[--corridors PATH ...] [--output PATH] [--max-steps N] [--reference-time ISO] [--history|--no-history] [--dry-run]";
const TERRAIN_USAGE =
  "usage: meteo forecast terrain (--sites PATH|dataset [--sites PATH|dataset ...] [--output PATH] | (--check | --sync) [--sites PATH|dataset ...])";
const RUNS_INDEX_USAGE = "usage: meteo forecast runs-index [--output PATH]";
const CATALOGUE_USAGE = "usage: meteo forecast catalogue [--output PATH]";
const PUBLISH_USAGE =
  "usage: meteo forecast publish (--model SLUG [--data PATH] | --models) [--dry-run] " +
  "[--cache-live VALUE] [--cache-closed-months VALUE]";

export interface CliOverrides {
  runBuilder?: (slug: string, options: RegistryBuildOptions) => Promise<unknown>;
  terrain?: (sites: readonly Site[], outputPath: string) => Promise<number>;
  dataset?: DatasetOptions;
  now?: () => Date;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
}

type Print = (line: string) => void;

function parsePositiveInteger(flag: string, value: string): number {
  const parsed = /^\d+$/.test(value) ? Number.parseInt(value, 10) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new UsageError(`argument ${flag}: must be a positive integer`);
  }
  return parsed;
}

function loadSitesForCli(path: string): Site[] {
  validateSitesPath(path);
  try {
    return parseSites(readFileSync(path, "utf-8"), path);
  } catch (error) {
    if (error instanceof PublisherConfigurationError) {
      throw error;
    }
    throw new PublisherConfigurationError(
      `invalid sites file ${path}: ${(error as Error).message}`,
    );
  }
}

function loadCorridorsForCli(path: string): CorridorDefinition[] {
  validateCorridorsPath(path);
  try {
    return parseCorridors(readFileSync(path, "utf-8"), path);
  } catch (error) {
    if (error instanceof PublisherConfigurationError) {
      throw error;
    }
    throw new PublisherConfigurationError(
      `invalid corridors file ${path}: ${(error as Error).message}`,
    );
  }
}

function requestedCorridorSpecs(corridors: readonly string[] | undefined): string[] {
  if (corridors !== undefined && corridors.length > 0) {
    return corridors.filter((entry) => entry.length > 0);
  }
  const envValue = process.env["METEO_CORRIDORS"];
  if (envValue === undefined || envValue.trim() === "") {
    return [];
  }
  return envValue
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

interface ResolvedCorridors {
  corridorsPaths: readonly string[];
  corridors: readonly CorridorDefinition[];
}

function resolveCorridors(corridors: readonly string[] | undefined): ResolvedCorridors | null {
  const specs = requestedCorridorSpecs(corridors);
  if (specs.length === 0) {
    return null;
  }
  const resolvedPaths: string[] = [];
  const catalogues: CorridorDefinition[][] = [];
  for (const spec of specs) {
    const resolvedPath = resolvePath(spec);
    catalogues.push(loadCorridorsForCli(resolvedPath));
    resolvedPaths.push(resolvedPath);
  }
  if (catalogues.length === 1) {
    return { corridorsPaths: resolvedPaths, corridors: catalogues[0]! };
  }
  try {
    return { corridorsPaths: resolvedPaths, corridors: mergeCorridors(catalogues) };
  } catch (error) {
    throw new PublisherConfigurationError((error as Error).message);
  }
}

interface ResolvedSites {
  sitesPath: string;
  sites: readonly Site[];
  fromDataset: boolean;
  isMultiSource: boolean;
  cleanup: () => void;
}

function requestedSiteSpecs(sites: readonly string[] | undefined): string[] {
  if (sites !== undefined && sites.length > 0) {
    return sites.filter((entry) => entry.length > 0);
  }
  const envValue = process.env["METEO_SITES"];
  if (envValue === undefined || envValue.trim() === "") {
    return [];
  }
  return envValue
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

/* Parses and merges one or more site catalogues once and returns them alongside
   a file path so builders can reuse the parsed array without a second disk
   read. When reading from `dataset` or merging multiple sources, writes a
   scratch file for the build's duration so callers expecting a file path still
   have one, then removes the scratch directory in finally. */
async function resolveSites(
  sites: readonly string[] | undefined,
  overrides: CliOverrides,
  { writeScratch = true }: { writeScratch?: boolean } = {},
): Promise<ResolvedSites> {
  const specs = requestedSiteSpecs(sites);
  if (specs.length === 0) {
    throw new UsageError("a site catalogue is required: pass --sites PATH or set METEO_SITES");
  }

  let fromDataset = false;
  const catalogues: Site[][] = [];
  const labels: string[] = [];
  let cachedDatasetSites: Site[] | null = null;

  for (const spec of specs) {
    if (spec === "dataset") {
      fromDataset = true;
      if (cachedDatasetSites === null) {
        const { publishedSites } = await import("./published-sites.js");
        cachedDatasetSites = await publishedSites(overrides.dataset ?? {});
      }
      catalogues.push(cachedDatasetSites);
      labels.push("dataset");
    } else {
      const resolvedPath = resolvePath(spec);
      catalogues.push(loadSitesForCli(resolvedPath));
      labels.push(resolvedPath);
    }
  }

  const isMultiSource = specs.length > 1;
  let merged: Site[];
  if (!isMultiSource) {
    merged = catalogues[0]!;
  } else {
    try {
      merged = mergeSites(catalogues);
    } catch (error) {
      throw new PublisherConfigurationError((error as Error).message);
    }
  }

  if (!fromDataset && !isMultiSource) {
    return {
      sitesPath: labels[0]!,
      sites: merged,
      fromDataset: false,
      isMultiSource: false,
      cleanup: () => {},
    };
  }
  if (!writeScratch) {
    return {
      sitesPath: labels.join(" + "),
      sites: merged,
      fromDataset,
      isMultiSource,
      cleanup: () => {},
    };
  }
  const directory = mkdtempSync(join(tmpdir(), "meteo-sites-"));
  const path = join(directory, "sites.json");
  writeFileSync(path, JSON.stringify({ schemaVersion: SITES_SCHEMA_VERSION, sites: merged }));
  return {
    sitesPath: path,
    sites: merged,
    fromDataset,
    isMultiSource,
    cleanup: () => rmSync(directory, { recursive: true, force: true }),
  };
}

function selectedModels(model: string | undefined, all: boolean): readonly string[] {
  if (all) {
    return [...BUILDERS.keys()];
  }
  if (model === undefined || !BUILDERS.has(model)) {
    const available = [...BUILDERS.keys()].join(", ");
    throw new PublisherConfigurationError(
      `unknown model slug '${model}'; choose one of: ${available}`,
    );
  }
  return [model];
}

async function runRegisteredBuilder(slug: string, options: RegistryBuildOptions): Promise<unknown> {
  const build = BUILDERS.get(slug);
  if (build === undefined) {
    throw new PublisherConfigurationError(`no builder is registered for ${slug}`);
  }
  return build(options);
}

async function buildCommand(
  args: readonly string[],
  overrides: CliOverrides,
  stdout: Print,
  stderr: Print,
): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    options: {
      model: { type: "string" },
      all: { type: "boolean", default: false },
      sites: { type: "string", multiple: true },
      corridors: { type: "string", multiple: true },
      output: { type: "string", default: DEFAULT_OUTPUT_ROOT },
      "max-steps": { type: "string" },
      "reference-time": { type: "string" },
      history: { type: "boolean", default: false },
      "no-history": { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
    },
    allowPositionals: false,
  });
  if (values.model !== undefined && values.all) {
    throw new UsageError("argument --all: not allowed with argument --model");
  }
  if (values.model === undefined && !values.all) {
    throw new UsageError("one of the arguments --model --all is required");
  }
  if (values.history && values["no-history"]) {
    throw new UsageError("argument --no-history: not allowed with argument --history");
  }
  const referenceTime = values["reference-time"];
  if (referenceTime !== undefined && referenceTime.trim() === "") {
    throw new UsageError("argument --reference-time: must be a non-empty UTC timestamp");
  }

  const models = selectedModels(values.model, values.all ?? false);
  const maxSteps =
    values["max-steps"] === undefined
      ? undefined
      : parsePositiveInteger("--max-steps", values["max-steps"]);
  const history = !values["no-history"];
  const resolved = await resolveSites(values.sites, overrides, {
    writeScratch: !values["dry-run"],
  });
  try {
    const resolvedCorridors = resolveCorridors(values.corridors);
    const config: PublisherConfig = {
      sitesPath: resolved.sitesPath,
      ...(resolvedCorridors !== null ? { corridorsPaths: resolvedCorridors.corridorsPaths } : {}),
      outputRoot: resolvePath(values.output!),
      history,
      ...(maxSteps !== undefined ? { maxSteps } : {}),
    };
    prepareOutputRoot(config.outputRoot, { create: !values["dry-run"] });

    if (values["dry-run"]) {
      const cap = config.maxSteps ? `, capped at ${config.maxSteps} step(s)` : "";
      const pinned = referenceTime !== undefined ? ` at ${referenceTime}` : "";
      const archives = config.history ? "" : ", skipping history archives";
      const corridorSummary =
        resolvedCorridors !== null
          ? `, with ${resolvedCorridors.corridors.length} corridor(s) (${
              generateCorridorLattice(resolvedCorridors.corridors).length
            } lattice point(s))`
          : "";
      stdout(
        `Would build ${models.join(", ")}${pinned} for ${resolved.sites.length} site(s) from ` +
          `${config.sitesPath} into ${config.outputRoot}${cap}${archives}${corridorSummary}.`,
      );
      return 0;
    }

    const runBuilder = overrides.runBuilder ?? runRegisteredBuilder;
    const buildOptions: RegistryBuildOptions = {
      sitesPath: config.sitesPath,
      sites: resolved.sites,
      ...(resolvedCorridors !== null ? { corridors: resolvedCorridors.corridors } : {}),
      outputRoot: config.outputRoot,
      history: config.history,
      ...(maxSteps !== undefined ? { maxSteps } : {}),
      ...(referenceTime !== undefined ? { referenceTime } : {}),
    };
    for (const slug of models) {
      try {
        await runBuilder(slug, buildOptions);
      } catch (error) {
        if (error instanceof PublisherConfigurationError) {
          throw error;
        }
        if (process.env["METEO_TRACEBACK"]) {
          stderr(error instanceof Error && error.stack ? error.stack : String(error));
        }
        const message = error instanceof Error ? error.message : String(error);
        throw new CliFailure(`${slug} build failed: ${message}`, { cause: error });
      }
    }
    return 0;
  } finally {
    resolved.cleanup();
  }
}

async function publishCommand(
  args: readonly string[],
  overrides: CliOverrides,
  stdout: Print,
): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    options: {
      model: { type: "string" },
      models: { type: "boolean", default: false },
      data: { type: "string", default: "data" },
      // Cache lifetimes are deployment choices; the TRIAL defaults live
      // with the upload module.
      "cache-live": { type: "string" },
      "cache-closed-months": { type: "string" },
      "dry-run": { type: "boolean", default: false },
    },
    allowPositionals: false,
  });
  if (values.models && values.model !== undefined) {
    throw new UsageError("argument --models: not allowed with argument --model");
  }
  if (values.model === undefined && !values.models) {
    throw new UsageError("one of the arguments --model --models is required");
  }
  const { publishModel, publishModels } = await import("./upload.js");
  const lifetimes = {
    live: values["cache-live"],
    closedMonths: values["cache-closed-months"],
  };
  if (values.models) {
    try {
      if (values["dry-run"]) {
        stdout("Would publish models.json.");
        return 0;
      }
      await publishModels({ ...(overrides.dataset ?? {}), cacheLifetimes: lifetimes });
      stdout("Published models.json.");
    } catch (error) {
      if (error instanceof PublisherConfigurationError) {
        throw error;
      }
      throw new CliFailure((error as Error).message, { cause: error });
    }
    return 0;
  }
  try {
    const result = await publishModel(values.model!, {
      ...(overrides.dataset ?? {}),
      dataRoot: resolvePath(values.data!),
      now: overrides.now,
      cacheLifetimes: lifetimes,
      dryRun: values["dry-run"],
    });
    if (result.verdict === "would-publish") {
      stdout(`Would publish ${result.objects} objects for ${values.model}.`);
    } else if (result.verdict === "nothing") {
      stdout(`No new ${values.model} output to upload.`);
    } else if (result.verdict === "stale") {
      stdout(
        `Published ${values.model} manifest is not older than the local one; skipping upload.`,
      );
    } else {
      stdout(`Published ${result.objects} objects for ${values.model}; runs.json advanced.`);
    }
  } catch (error) {
    if (error instanceof PublisherConfigurationError) {
      throw error;
    }
    throw new CliFailure((error as Error).message, { cause: error });
  }
  return 0;
}

async function runsIndexCommand(args: readonly string[], overrides: CliOverrides): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    options: { output: { type: "string", default: "data/runs.json" } },
    allowPositionals: false,
  });
  const dataset = await import("./dataset.js");
  const publish = await import("./publish.js");
  const { cataloguedModelSlugs } = await import("./catalogue.js");
  try {
    const reader = await dataset.prefetchedManifestReader(
      cataloguedModelSlugs(),
      overrides.dataset ?? {},
    );
    publish.writeRunsIndex(reader, resolvePath(values.output!));
  } catch (error) {
    if (error instanceof PublisherConfigurationError) {
      throw error;
    }
    throw new CliFailure((error as Error).message, { cause: error });
  }
  return 0;
}

async function catalogueCommand(args: readonly string[], stdout: Print): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    options: { output: { type: "string" } },
    allowPositionals: false,
  });
  const { packagedModelsPath } = await import("./catalogue.js");
  const payload = readFileSync(packagedModelsPath(), "utf-8");
  if (values.output === undefined) {
    stdout(payload.replace(/\n$/, ""));
    return 0;
  }
  const output = resolvePath(values.output);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, payload);
  return 0;
}

async function terrainCommand(
  args: readonly string[],
  overrides: CliOverrides,
  stdout: Print,
): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    options: {
      sites: { type: "string", multiple: true },
      output: { type: "string" },
      check: { type: "boolean", default: false },
      sync: { type: "boolean", default: false },
    },
    allowPositionals: false,
  });
  if (values.check || values.sync) {
    if (values.output !== undefined) {
      throw new UsageError(
        `--${values.check ? "check" : "sync"} publishes to the dataset; it takes no --output`,
      );
    }
    if (values.check && values.sync) {
      throw new UsageError(
        "argument --sync: not allowed with argument --check (--sync checks first)",
      );
    }
    const { publishedContextFresh } = await import("./context-freshness.js");
    try {
      const specs = requestedSiteSpecs(values.sites);
      const resolved = await resolveSites(specs.length > 0 ? specs : ["dataset"], overrides, {
        writeScratch: false,
      });
      const fresh = await publishedContextFresh(overrides.dataset ?? {}, resolved.sites);
      if (values.check) {
        stdout(fresh ? "fresh" : "stale");
        return 0;
      }
      // --sync: the self-healing tick step — regenerate and publish the
      // context iff the catalogue moved; fresh is a quiet no-op.
      if (fresh) {
        stdout("fresh");
        return 0;
      }
      const tempDir = mkdtempSync(join(tmpdir(), "meteo-terrain-"));
      try {
        const output = join(tempDir, "site-context.json");
        const generate = overrides.terrain ?? (await import("./terrain.js")).generate;
        const code = await generate(resolved.sites, output);
        if (code !== 0) return code;
        const { publishSiteContext } = await import("./upload.js");
        await publishSiteContext(readFileSync(output), { ...(overrides.dataset ?? {}) });
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
      stdout(`regenerated site-context for ${resolved.sites.length} site(s) and published it`);
    } catch (error) {
      if (error instanceof PublisherConfigurationError) {
        throw error;
      }
      throw new CliFailure((error as Error).message, { cause: error });
    }
    return 0;
  }
  const resolved = await resolveSites(values.sites, overrides, { writeScratch: false });
  if ((resolved.fromDataset || resolved.isMultiSource) && values.output === undefined) {
    throw new UsageError(
      "--output is required when reading sites from --sites dataset or merging multiple catalogues",
    );
  }
  const output =
    values.output === undefined
      ? join(dirname(resolved.sitesPath), "site-context.json")
      : resolvePath(values.output);
  const generate = overrides.terrain ?? (await import("./terrain.js")).generate;
  return generate(resolved.sites, output);
}

function usageFor(command: string | undefined): string {
  switch (command) {
    case "build":
      return BUILD_USAGE;
    case "terrain":
      return TERRAIN_USAGE;
    case "runs-index":
      return RUNS_INDEX_USAGE;
    case "catalogue":
      return CATALOGUE_USAGE;
    case "publish":
      return PUBLISH_USAGE;
    default:
      return USAGE;
  }
}

export async function main(argv: readonly string[], overrides: CliOverrides = {}): Promise<number> {
  const stdout = overrides.stdout ?? ((line: string) => console.log(line));
  const stderr = overrides.stderr ?? ((line: string) => console.error(line));
  const [capability, command, ...rest] = argv;
  try {
    if (capability !== "forecast") {
      throw new UsageError(
        capability === undefined
          ? "a capability is required (forecast)"
          : `unknown capability '${capability}' (expected: forecast)`,
      );
    }
    switch (command) {
      case "build":
        return await buildCommand(rest, overrides, stdout, stderr);
      case "terrain":
        return await terrainCommand(rest, overrides, stdout);
      case "runs-index":
        return await runsIndexCommand(rest, overrides);
      case "catalogue":
        return await catalogueCommand(rest, stdout);
      case "publish":
        return await publishCommand(rest, overrides, stdout);
      default:
        throw new UsageError(
          command === undefined
            ? "a forecast command is required"
            : `unknown forecast command '${command}'`,
        );
    }
  } catch (error) {
    if (error instanceof UsageError || isParseArgsError(error)) {
      stderr(usageFor(command));
      stderr(`meteo: error: ${(error as Error).message}`);
      return 2;
    }
    if (error instanceof PublisherConfigurationError || error instanceof CliFailure) {
      stderr(`error: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

function isParseArgsError(error: unknown): boolean {
  const code = (error as { code?: string })?.code ?? "";
  return typeof code === "string" && code.startsWith("ERR_PARSE_ARGS_");
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined) {
  let isEntryPoint = false;
  try {
    isEntryPoint = pathToFileURL(realpathSync(invokedPath)).href === import.meta.url;
  } catch {
    isEntryPoint = false;
  }
  if (isEntryPoint) {
    process.exitCode = await main(process.argv.slice(2));
  }
}
