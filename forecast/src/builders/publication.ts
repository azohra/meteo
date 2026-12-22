import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MANIFEST_SCHEMA_VERSION } from "@azohra/meteo.briefing/contract";
import {
  CORRIDOR_SLAB_FILENAME,
  parseCorridors,
  type CorridorDefinition,
  type CorridorSlabFile,
} from "../corridors.js";
import {
  publishedHistory,
  publishedHistoryIndex,
  publishedReferenceTime,
  type DatasetOptions,
} from "../dataset.js";
import { ARCHIVE_SUFFIX, appendHistory, indexPath, type ArchivableProfile } from "../history.js";
import { manifestStats, roundDocument, writeJson } from "../publish.js";
import { parseSites, type Site } from "../sites.js";
import { DownloadCounters } from "../providers/transport.js";
import { manifestInstant } from "./common.js";

/** The publication options every run builder shares. */
export interface PublishRunOptions {
  sitesPath: string;
  /** Pre-parsed site catalogue (for example from the CLI), skipping a second disk read. */
  sites?: readonly Site[];
  /** Optional path to a corridors.json catalogue for 4D corridor weather slab sampling. */
  corridorsPath?: string;
  /** Pre-parsed corridor definitions (for example from the CLI), skipping a second disk read. */
  corridors?: readonly CorridorDefinition[];
  history?: boolean;
  outputRoot?: string;
  dataset?: DatasetOptions;
  log?: (line: string) => void;
}

/** What a build hands back for publication. */
export interface BuiltRun {
  documents: readonly unknown[];
  firstForecastHour: number;
  forecastHours: number;
  lastForecastHour: number;
  /** Sites actually covered by this model's domain; defaults to the requested catalogue. */
  sites?: readonly Site[];
  /** Optional 4D corridor weather slab written alongside manifest.json when present. */
  corridorSlab?: CorridorSlabFile | null;
}

/** The model-specific parts of one run publication. */
export interface RunPublication {
  slug: string;
  /** The display name log lines carry — "HRRR", "GEPS", or the slug itself. */
  label: string;
  /** What the published count names — "profiles", "ensemble documents". */
  publishedNoun: string;
  /**
   * Resolve the run to build: validate a pinned reference time or probe the
   * feed. Null means no complete run exists; internal run tokens stay in the
   * builder's closure.
   */
  resolveRun: () => Promise<string | null>;
  /** Override for the "Building …" line when the default lacks a fact. */
  buildingLine?: (referenceTime: string, siteCount: number) => string;
  /** Extra manifest entries, spread in the manifest's alphabetical position. */
  manifestExtras?: Record<string, unknown>;
  build: (
    referenceTime: string,
    sites: readonly Site[],
    stats: DownloadCounters,
    corridors?: readonly CorridorDefinition[],
  ) => Promise<BuiltRun>;
}

/**
 * The shared tail of every run builder: resolve the run, skip an
 * already-published reference time, build, write the site documents and
 * history archives, write the manifest, and report. Builders supply only
 * the model-specific parts; none open-codes these writes.
 */
export async function publishRun(
  publication: RunPublication,
  options: PublishRunOptions,
): Promise<boolean> {
  const log = options.log ?? ((line: string) => console.log(line));
  const outputRoot = options.outputRoot ?? "data";
  const sites =
    options.sites ?? parseSites(readFileSync(options.sitesPath, "utf-8"), options.sitesPath);
  const corridors =
    options.corridors ??
    (options.corridorsPath !== undefined
      ? parseCorridors(readFileSync(options.corridorsPath, "utf-8"), options.corridorsPath)
      : undefined);

  const referenceTime = await publication.resolveRun();
  if (referenceTime === null) {
    log(`No complete ${publication.label} run is available.`);
    return false;
  }
  if ((await publishedReferenceTime(publication.slug, options.dataset)) === referenceTime) {
    log(`${publication.label} run ${referenceTime} is already published.`);
    return false;
  }

  log(
    publication.buildingLine?.(referenceTime, sites.length) ??
      `Building ${publication.label} ${referenceTime} for ${sites.length} sites…`,
  );
  const startedAt = performance.now();
  const stats = new DownloadCounters();
  const result = await publication.build(referenceTime, sites, stats, corridors);
  const builtSites = result.sites ?? sites;
  if (builtSites.length < sites.length) {
    const builtSlugs = new Set(builtSites.map((site) => site.slug));
    const skipped = sites.filter((site) => !builtSlugs.has(site.slug));
    log(
      `Skipped ${skipped.length} out-of-domain site(s) for ${publication.label}: ` +
        `${skipped.map((site) => site.slug).join(", ")}.`,
    );
  }

  const outDir = join(outputRoot, publication.slug);
  const sitesDir = join(outDir, "sites");
  mkdirSync(sitesDir, { recursive: true });
  const historyDir = join(outDir, "history");
  const month = referenceTime.slice(0, 7);
  for (const raw of result.documents) {
    const document = roundDocument(raw) as ArchivableProfile;
    writeJson(join(sitesDir, `${document.site.id}.json`), document, { compact: true });
    if (options.history ?? true) {
      const siteHistoryDir = join(historyDir, document.site.id);
      const archiveFile = join(siteHistoryDir, `${month}${ARCHIVE_SUFFIX}`);
      const published = await publishedHistory(
        publication.slug,
        document.site.id,
        month,
        options.dataset,
      );
      if (!existsSync(archiveFile) && published.byteLength > 0) {
        const publishedIndex = await publishedHistoryIndex(
          publication.slug,
          document.site.id,
          month,
          options.dataset,
        );
        if (publishedIndex !== null) {
          mkdirSync(siteHistoryDir, { recursive: true });
          writeFileSync(indexPath(archiveFile), publishedIndex);
        }
      }
      appendHistory(document, historyDir, () => published);
    }
  }
  if (result.corridorSlab !== undefined && result.corridorSlab !== null) {
    writeJson(join(outDir, CORRIDOR_SLAB_FILENAME), result.corridorSlab, { compact: true });
    log(
      `Wrote ${CORRIDOR_SLAB_FILENAME} for ${publication.label}: ` +
        `${result.corridorSlab.points.length} point(s) × ${result.corridorSlab.validTimes.length} step(s) ` +
        `across ${result.corridorSlab.corridors.length} corridor(s).`,
    );
  } else if (corridors !== undefined && corridors.length > 0) {
    log(`Skipped ${CORRIDOR_SLAB_FILENAME} for ${publication.label}: 0 corridor points in domain.`);
  }
  const manifest = {
    firstForecastHour: result.firstForecastHour,
    forecastHours: result.forecastHours,
    generatedAt: manifestInstant(),
    lastForecastHour: result.lastForecastHour,
    ...(publication.manifestExtras ?? {}),
    model: publication.slug,
    referenceTime,
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    sites: builtSites.map((site) => ({ name: site.name, slug: site.slug })),
    stats: manifestStats(stats, startedAt),
  };
  writeJson(join(outDir, "manifest.json"), manifest, { compact: false });
  log(
    `Published ${result.documents.length} ${publication.publishedNoun} for ${referenceTime} ` +
      `(${stats.requests} downloads, ${Math.floor(stats.responseBytes / (1024 * 1024))} MiB).`,
  );
  for (const line of stats.transportReport()) {
    log(line);
  }
  return true;
}
