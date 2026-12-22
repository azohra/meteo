import { PublisherConfigurationError } from "../config.js";
import type { CorridorDefinition } from "../corridors.js";
import type { Site } from "../sites.js";

/** The explicit publisher configuration the CLI forwards into a build. */
export interface RegistryBuildOptions {
  sitesPath: string;
  /** Pre-parsed site catalogue so builders do not re-read sites.json from disk. */
  sites?: readonly Site[];
  /** Optional corridors.json path for 4D corridor weather slab sampling. */
  corridorsPath?: string;
  /** Pre-parsed corridor definitions so builders do not re-read corridors.json from disk. */
  corridors?: readonly CorridorDefinition[];
  outputRoot?: string;
  maxSteps?: number;
  history?: boolean;
  /** Pinned cycle timestamp (YYYY-MM-DDTHH:00:00Z) for forecast backfills. */
  referenceTime?: string;
}

/** One dispatchable build: resolves true when a run was published, false when there was nothing to do. */
export type RegisteredBuilder = (options: RegistryBuildOptions) => Promise<unknown>;

function forwardedOptions(options: RegistryBuildOptions): {
  sitesPath: string;
  sites?: readonly Site[];
  corridorsPath?: string;
  corridors?: readonly CorridorDefinition[];
  outputRoot?: string;
  maxSteps?: number;
  history?: boolean;
  referenceTime?: string;
} {
  const forwarded: {
    sitesPath: string;
    sites?: readonly Site[];
    corridorsPath?: string;
    corridors?: readonly CorridorDefinition[];
    outputRoot?: string;
    maxSteps?: number;
    history?: boolean;
    referenceTime?: string;
  } = { sitesPath: options.sitesPath };
  if (options.sites !== undefined) forwarded.sites = options.sites;
  if (options.corridorsPath !== undefined) forwarded.corridorsPath = options.corridorsPath;
  if (options.corridors !== undefined) forwarded.corridors = options.corridors;
  if (options.outputRoot !== undefined) forwarded.outputRoot = options.outputRoot;
  if (options.maxSteps !== undefined) forwarded.maxSteps = options.maxSteps;
  if (options.history !== undefined) forwarded.history = options.history;
  if (options.referenceTime !== undefined) forwarded.referenceTime = options.referenceTime;
  return forwarded;
}

function forwardedGoesOptions(
  slug: string,
  options: RegistryBuildOptions,
): ({ sites: readonly Site[] } | { sitesPath: string }) & {
  outputRoot?: string;
  maxSteps?: number;
  history?: boolean;
} {
  if (options.referenceTime !== undefined) {
    throw new PublisherConfigurationError(
      `${slug} is an observation dataset and does not accept --reference-time`,
    );
  }
  const source =
    options.sites !== undefined ? { sites: options.sites } : { sitesPath: options.sitesPath };
  return {
    ...source,
    ...(options.outputRoot !== undefined ? { outputRoot: options.outputRoot } : {}),
    ...(options.maxSteps !== undefined ? { maxSteps: options.maxSteps } : {}),
    ...(options.history !== undefined ? { history: options.history } : {}),
  };
}

/** Every dataset the packaged models.json declares, dispatchable by slug, in catalogue order. */
export const BUILDERS: ReadonlyMap<string, RegisteredBuilder> = new Map<string, RegisteredBuilder>([
  [
    "hrdps-west",
    async (options) => {
      const eccc = await import("./eccc.js");
      const west = await import("./hrdps-west.js");
      return eccc.buildEccc(west.HRDPS_WEST, forwardedOptions(options));
    },
  ],
  [
    "hrdps-continental",
    async (options) => {
      const eccc = await import("./eccc.js");
      return eccc.buildEccc(eccc.HRDPS, forwardedOptions(options));
    },
  ],
  [
    "hrrr-conus",
    async (options) => {
      const noaa = await import("./noaa.js");
      return noaa.buildNoaa(noaa.HRRR, forwardedOptions(options));
    },
  ],
  [
    "rrfs",
    async (options) => {
      const noaa = await import("./noaa.js");
      return noaa.buildNoaa(noaa.RRFS, forwardedOptions(options));
    },
  ],
  [
    "rdps",
    async (options) => {
      const eccc = await import("./eccc.js");
      return eccc.buildEccc(eccc.RDPS, forwardedOptions(options));
    },
  ],
  [
    "gdps",
    async (options) => {
      const eccc = await import("./eccc.js");
      return eccc.buildEccc(eccc.GDPS, forwardedOptions(options));
    },
  ],
  [
    "gfs",
    async (options) => {
      const noaa = await import("./noaa.js");
      return noaa.buildNoaa(noaa.GFS, forwardedOptions(options));
    },
  ],
  [
    "reps",
    async (options) => (await import("./eccc-ensemble.js")).buildReps(forwardedOptions(options)),
  ],
  [
    "geps",
    async (options) => (await import("./eccc-ensemble.js")).buildGeps(forwardedOptions(options)),
  ],
  [
    "raqdps",
    async (options) => (await import("./raqdps.js")).buildRaqdps(forwardedOptions(options)),
  ],
  [
    "goes18-dsr",
    async (options) => {
      const goes = await import("./goes.js");
      return goes.buildGoesProduct(
        goes.PRODUCTS["goes18-dsr"],
        forwardedGoesOptions("goes18-dsr", options),
      );
    },
  ],
  [
    "goes18-aod",
    async (options) => {
      const goes = await import("./goes.js");
      return goes.buildGoesProduct(
        goes.PRODUCTS["goes18-aod"],
        forwardedGoesOptions("goes18-aod", options),
      );
    },
  ],
]);
