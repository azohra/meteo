import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CAPABILITIES,
  FOUNDATION,
  expectedExportSubpaths,
  expectedFoundationExportSubpaths,
  platformPackages,
  type CapabilityDeclaration,
} from "../capabilities.js";

const ROOT = join(__dirname, "..");
const CAPABILITY_PACKAGES = new Map(CAPABILITIES.map((c) => [c.package, c]));

const SKIPPED_DIRECTORIES = new Set(["dist", "node_modules", "schema", "test"]);

interface MemberManifest {
  name: string;
  private?: boolean;
  description?: string;
  author?: string;
  license?: string;
  homepage?: string;
  repository?: { type?: string; url?: string; directory?: string };
  publishConfig?: { access?: string; registry?: string };
  engines?: Record<string, string>;
  exports?: Record<string, unknown>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

function readManifest(directory: string): MemberManifest {
  return JSON.parse(readFileSync(join(ROOT, directory, "package.json"), "utf-8")) as MemberManifest;
}

function workspaceMemberDirectories(): string[] {
  const yaml = readFileSync(join(ROOT, "pnpm-workspace.yaml"), "utf-8");
  const members: string[] = [];
  let inPackages = false;
  for (const line of yaml.split("\n")) {
    if (line.startsWith("packages:")) {
      inPackages = true;
      continue;
    }
    if (inPackages) {
      const entry = line.match(/^\s+-\s+(\S+)/);
      if (entry) members.push(entry[1]);
      else if (line.trim() !== "") inPackages = false;
    }
  }
  return members;
}

const WORKSPACE_MANIFESTS = new Map(
  workspaceMemberDirectories().map((directory) => [directory, readManifest(directory)]),
);

function memberByPackageName(name: string): { directory: string; manifest: MemberManifest } | null {
  for (const [directory, manifest] of WORKSPACE_MANIFESTS) {
    if (manifest.name === name) return { directory, manifest };
  }
  return null;
}

/* The suite walks the same directories and re-reads the same files from
   many tests; the tree does not change mid-run, so both walks memoize. */
const sourceFilesCache = new Map<string, string[]>();
const importSpecifiersCache = new Map<string, string[]>();

function sourceFiles(dir: string): string[] {
  let files = sourceFilesCache.get(dir);
  if (files === undefined) {
    files = [];
    for (const entry of readdirSync(join(ROOT, dir))) {
      const rel = join(dir, entry);
      if (statSync(join(ROOT, rel)).isDirectory()) {
        if (SKIPPED_DIRECTORIES.has(entry)) continue;
        files.push(...sourceFiles(rel));
      } else if (entry.endsWith(".ts") || entry.endsWith(".tsx")) {
        files.push(rel);
      }
    }
    sourceFilesCache.set(dir, files);
  }
  return files;
}

function stripComments(source: string): string {
  /* Walk string/template literals and comments in one pass so URLs inside
     strings stay intact while prose in comments never produces false matches. */
  return source.replace(
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (match) => (match.startsWith("//") || match.startsWith("/*") ? " " : match),
  );
}

function extractImportSpecifiers(source: string): string[] {
  const cleaned = stripComments(source);
  const specifiers = new Set<string>();
  /* Static `import ... from "..."` and `export ... from "..."` (including multiline). */
  for (const match of cleaned.matchAll(/\b(?:import|export)\b[^"';]*?\bfrom\s+["']([^"']+)["']/g)) {
    specifiers.add(match[1]);
  }
  /* Side-effect imports: `import "./register.js"`, `import "../styles.css"`. */
  for (const match of cleaned.matchAll(/(?:^|[;{}\n])\s*import\s+["']([^"']+)["']/g)) {
    specifiers.add(match[1]);
  }
  /* Dynamic imports: `import("node:fs")`, `import("./chunk.js", { ... })`. */
  for (const match of cleaned.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*(?:,|\))/g)) {
    specifiers.add(match[1]);
  }
  return [...specifiers];
}

function importSpecifiers(relPath: string): string[] {
  let specifiers = importSpecifiersCache.get(relPath);
  if (specifiers === undefined) {
    const source = readFileSync(join(ROOT, relPath), "utf-8");
    specifiers = extractImportSpecifiers(source);
    importSpecifiersCache.set(relPath, specifiers);
  }
  return specifiers;
}

function sourceEntries(entries: readonly string[]): string[] {
  const files: string[] = [];
  for (const entry of entries) {
    const abs = join(ROOT, entry);
    expect(existsSync(abs), `expected source path ${entry} to exist`).toBe(true);
    if (statSync(abs).isDirectory()) {
      files.push(...sourceFiles(entry));
    } else {
      files.push(entry);
    }
  }
  return files;
}

function distJsFiles(entry: string): string[] {
  const abs = join(ROOT, entry);
  expect(existsSync(abs), `expected built artifact ${entry} to exist`).toBe(true);
  if (!statSync(abs).isDirectory()) {
    return [entry];
  }
  const files: string[] = [];
  for (const name of readdirSync(abs)) {
    const rel = posix.join(entry, name);
    const childAbs = join(ROOT, rel);
    if (statSync(childAbs).isDirectory()) {
      files.push(...distJsFiles(rel));
    } else if (name.endsWith(".js")) {
      files.push(rel);
    }
  }
  return files;
}

function findTransitiveImport(
  entryRelPath: string,
  predicate: (specifier: string) => boolean,
): string[] | null {
  const visited = new Set<string>();
  const queue: Array<[string, string[]]> = [[entryRelPath, [entryRelPath]]];
  while (queue.length > 0) {
    const [current, chain] = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);
    const abs = join(ROOT, current);
    if (!existsSync(abs)) continue;
    for (const specifier of importSpecifiers(current)) {
      if (predicate(specifier)) return [...chain, specifier];
      if (!specifier.startsWith(".")) continue;
      const next = resolveRelative(current, specifier);
      if (!visited.has(next)) {
        queue.push([next, [...chain, next]]);
      }
    }
  }
  return null;
}

const isZodSpecifier = (specifier: string): boolean =>
  specifier === "zod" || specifier.startsWith("zod/");

function resolveRelative(fromFile: string, specifier: string): string {
  return posix.normalize(posix.join(dirname(fromFile).split("\\").join("/"), specifier));
}

function capabilityHasSchemaArtifacts(capability: CapabilityDeclaration): boolean {
  return existsSync(join(ROOT, capability.directory, "src", "internal", "schema-artifacts.ts"));
}

function publicSpecifiers(packageName: string): {
  exact: Set<string>;
  prefixes: string[];
} {
  const member = memberByPackageName(packageName);
  const exact = new Set<string>();
  const prefixes: string[] = [];
  for (const key of Object.keys(member?.manifest.exports ?? {})) {
    if (key.includes("*")) {
      prefixes.push(`${packageName}/${key.slice(2, key.indexOf("*"))}`);
    } else {
      exact.add(key === "." ? packageName : `${packageName}/${key.slice(2)}`);
    }
  }
  return { exact, prefixes };
}

const publicSpecifiersCache = new Map<string, ReturnType<typeof publicSpecifiers>>();

function isPublicImport(specifier: string, packageName: string): boolean {
  let specifiers = publicSpecifiersCache.get(packageName);
  if (specifiers === undefined) {
    specifiers = publicSpecifiers(packageName);
    publicSpecifiersCache.set(packageName, specifiers);
  }
  const { exact, prefixes } = specifiers;
  return exact.has(specifier) || prefixes.some((prefix) => specifier.startsWith(prefix));
}

function scopedPackageName(specifier: string): string | null {
  const match = specifier.match(/^(@azohra\/[^/]+)(\/|$)/);
  return match ? match[1] : null;
}

describe("import extraction", () => {
  it("catches static, side-effect, and dynamic imports while ignoring comments", () => {
    const sample = [
      'import { a, b } from "./a.js";',
      'export * from "./reexport.js";',
      'import "./register.js";',
      'import "../styles.css";',
      'const fs = await import("node:fs");',
      'const mod = await import(\n  "./lazy.js",\n  { with: { type: "json" } }\n);',
      '// import "commented-line.js";',
      '/* import("commented-block.js") */',
    ].join("\n");
    expect(extractImportSpecifiers(sample).sort()).toEqual([
      "../styles.css",
      "./a.js",
      "./lazy.js",
      "./reexport.js",
      "./register.js",
      "node:fs",
    ]);
  });
});

describe("package surfaces (derived from the manifest)", () => {
  it("the foundation exports exactly its one curated surface", () => {
    const manifest = readManifest(FOUNDATION.directory);
    expect(manifest.name).toBe(FOUNDATION.package);
    expect(Object.keys(manifest.exports ?? {}).sort()).toEqual(expectedFoundationExportSubpaths());
  });

  for (const capability of CAPABILITIES) {
    it(`${capability.package} exports exactly the subpaths the manifest declares — an exports entry appearing by accident is a compatibility promise nobody decided to make`, () => {
      const manifest = readManifest(capability.directory);
      expect(manifest.name).toBe(capability.package);
      expect(Object.keys(manifest.exports ?? {}).sort()).toEqual(
        expectedExportSubpaths(capability, capabilityHasSchemaArtifacts(capability)),
      );
    });

    it(`${capability.package} depends on the foundation (and it is the workspace's)`, () => {
      const manifest = readManifest(capability.directory);
      expect(manifest.dependencies?.[FOUNDATION.package]).toBe("workspace:*");
    });
  }

  it("every declared platform package exists in the workspace under its declared directory", () => {
    for (const home of platformPackages()) {
      const member = memberByPackageName(home.package);
      expect(member?.directory, `${home.package} missing from the workspace`).toBe(home.directory);
    }
  });
});

describe("manifest parity (the publishable seven and the shell)", () => {
  const shell = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf-8")) as MemberManifest;
  const publishable = [...WORKSPACE_MANIFESTS].filter(([, m]) => m.private !== true);

  it("exactly seven packages publish from the workspace", () => {
    expect(publishable.map(([directory]) => directory).sort()).toEqual([
      "briefing",
      "core",
      "forecast",
      "grib",
      "j2k",
      "skysight",
      "station",
    ]);
  });

  it("the shell pins a Node engine floor", () => {
    expect(shell.engines?.node).toBeTruthy();
  });

  it("pnpm ignores private workspaces during versioning and commits package changelogs", () => {
    const versioning = JSON.parse(
      execFileSync("pnpm", ["config", "get", "versioning", "--json"], {
        cwd: ROOT,
        encoding: "utf-8",
      }),
    ) as { ignore?: string[]; changelog?: { storage?: string } };
    expect(versioning.ignore).toEqual(["meteo-platform", "meteo-site"]);
    expect(versioning.changelog?.storage).toBe("repository");
  });

  for (const [directory, manifest] of publishable) {
    describe(`${manifest.name} (${directory}/)`, () => {
      it("declares the same engines as the shell — one Node floor for the platform", () => {
        expect(manifest.engines).toEqual(shell.engines);
      });

      it("carries the publishable identity fields: license MIT, author, homepage", () => {
        expect(manifest.license).toBe("MIT");
        expect(manifest.author).toBeTruthy();
        expect(manifest.homepage).toBeTruthy();
      });

      it("points repository at the platform repo and its own directory", () => {
        expect(manifest.repository?.url).toBe(shell.repository?.url);
        expect(manifest.repository?.directory).toBe(directory);
      });

      it("carries no publishConfig — the release command declares public access once for the workspace", () => {
        expect(manifest.publishConfig).toBeUndefined();
      });

      it("keeps every JS exports entry object-form with types and default conditions — an entry without types hands TypeScript consumers `any` (non-JS assets pass through as strings)", () => {
        for (const [key, value] of Object.entries(manifest.exports ?? {})) {
          if (typeof value === "string") {
            expect(
              /\.(json|css)$/.test(value),
              `${manifest.name} exports ${key} as a bare string (${value})`,
            ).toBe(true);
            continue;
          }
          expect(value, `${manifest.name} exports ${key}`).toBeTypeOf("object");
          const conditions = Object.keys(value as Record<string, unknown>);
          expect(conditions, `${manifest.name} exports ${key} without types`).toContain("types");
          expect(conditions, `${manifest.name} exports ${key} without default`).toContain(
            "default",
          );
        }
      });
    });
  }
});

describe("dependency direction (derived from the manifest)", () => {
  for (const capability of CAPABILITIES) {
    const allowedPackages = new Set(
      capability.edges
        .map((edge) => CAPABILITIES.find((entry) => entry.name === edge)?.package)
        .filter((name): name is string => name !== undefined),
    );

    it(`${capability.name} imports the foundation only as ${FOUNDATION.package}, siblings only along declared edges (${
      capability.edges.join(", ") || "none"
    }) and only through their public subpaths, and never reaches relatively outside its own directory`, () => {
      for (const file of sourceFiles(capability.directory)) {
        for (const specifier of importSpecifiers(file)) {
          const scoped = scopedPackageName(specifier);
          if (scoped === FOUNDATION.package) {
            expect(
              isPublicImport(specifier, FOUNDATION.package),
              `${file} imports ${specifier}`,
            ).toBe(true);
            continue;
          }
          if (scoped !== null && CAPABILITY_PACKAGES.has(scoped)) {
            expect(allowedPackages.has(scoped), `${file} imports ${specifier}`).toBe(true);
            expect(isPublicImport(specifier, scoped), `${file} imports ${specifier}`).toBe(true);
            continue;
          }
          if (!specifier.startsWith(".")) continue;
          const [target] = resolveRelative(file, specifier).split("/");
          expect(target, `${file} imports ${specifier} (escapes the package)`).toBe(
            capability.directory,
          );
        }
      }
    });
  }

  it("the foundation imports no capability (an import from any @azohra package here is a dependency cycle) and never reaches relatively outside its own directory", () => {
    for (const file of sourceFiles(FOUNDATION.directory)) {
      for (const specifier of importSpecifiers(file)) {
        expect(scopedPackageName(specifier), `${file} imports ${specifier}`).toBeNull();
        if (!specifier.startsWith(".")) continue;
        const [target] = resolveRelative(file, specifier).split("/");
        expect(target, `${file} imports ${specifier} (escapes the package)`).toBe(
          FOUNDATION.directory,
        );
      }
    }
  });

  it("nothing in the platform or the shell tooling imports from site/ — the site is a consumer, not a dependency", () => {
    for (const directory of [...platformPackages().map((home) => home.directory), "internal"]) {
      for (const file of sourceFiles(directory)) {
        for (const specifier of importSpecifiers(file)) {
          if (!specifier.startsWith(".")) continue;
          const [target] = resolveRelative(file, specifier).split("/");
          expect(target, `${file} imports ${specifier}`).not.toBe("site");
        }
      }
    }
  });

  it("the site reaches the packages only through their names — no relative escapes into a workspace member", () => {
    // Repo-level data directories (the scenarios/ registry) stay reachable
    // relatively; package sources do not.
    const memberDirectories = workspaceMemberDirectories().filter(
      (directory) => directory !== "site",
    );
    for (const file of sourceFiles("site")) {
      for (const specifier of importSpecifiers(file)) {
        if (!specifier.startsWith(".")) continue;
        const [target] = resolveRelative(file, specifier).split("/");
        expect(
          memberDirectories,
          `${file} imports ${specifier} (reaches into a package)`,
        ).not.toContain(target);
      }
    }
  });
});

describe("external companions (derived from the manifest)", () => {
  for (const capability of CAPABILITIES) {
    for (const [role, packageName] of Object.entries(capability.external ?? {})) {
      describe(`${capability.name}'s ${role} (${packageName})`, () => {
        const member = memberByPackageName(packageName);

        it("exists in the workspace — presence is asserted, publishability is not (it may stay private until it publishes)", () => {
          expect(member, `${packageName} is not a workspace member`).not.toBeNull();
        });

        it(`depends on ${capability.package}`, () => {
          expect(member?.manifest.dependencies?.[capability.package]).toBe("workspace:*");
        });

        it("imports the platform only through public subpaths — the same surface any npm consumer gets", () => {
          for (const file of sourceFiles(member!.directory)) {
            for (const specifier of importSpecifiers(file)) {
              const scoped = scopedPackageName(specifier);
              if (scoped === null || memberByPackageName(scoped) === null) continue;
              expect(isPublicImport(specifier, scoped), `${file} imports ${specifier}`).toBe(true);
            }
          }
        });
      });
    }
  }
});

describe("internal layering (derived from the manifest)", () => {
  for (const capability of CAPABILITIES) {
    if (capability.views.length === 0) continue;
    it(`${capability.name}: data modules never import its views (${capability.views.join(", ")}) — science and wire code must never compile a renderer; only the root surface and the view surfaces themselves may curate views`, () => {
      /* A view lives at src/<view>/ (a directory) or src/<view>.ts (a flat
         curation surface such as briefing's meteogram.ts); both forms are
         view code and both are off-limits to data modules. */
      const isViewFile = (file: string) =>
        capability.views.some(
          (view) =>
            file.startsWith(`${capability.directory}/src/${view}/`) ||
            file === `${capability.directory}/src/${view}.ts`,
        );
      const files = sourceFiles(capability.directory).filter(
        (file) => !isViewFile(file) && file !== `${capability.directory}/src/index.ts`,
      );
      for (const file of files) {
        for (const specifier of importSpecifiers(file)) {
          if (!specifier.startsWith(".")) continue;
          const resolved = resolveRelative(file, specifier);
          for (const view of capability.views) {
            expect(resolved, `${file} imports ${specifier}`).not.toMatch(
              new RegExp(`^${capability.directory}/src/${view}[/.]`),
            );
          }
        }
      }
    });
  }
});

describe("capability profiles", () => {
  it("briefing's non-binding subpaths stay free of React, element registration, and stylesheets — those stay behind ./react, ./elements, and ./styles.css", () => {
    const coreFiles = sourceFiles("briefing").filter(
      (file) => !file.includes("briefing/src/react") && !file.includes("briefing/src/elements"),
    );
    for (const file of coreFiles) {
      for (const specifier of importSpecifiers(file)) {
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(
          /^(react|react-dom|svelte|vue)(\/|$)/,
        );
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(/register\.js$/);
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(/\.css$/);
      }
    }
  });

  it("briefing/scene stays renderer-independent: no svg imports (tooltips and pixels must not drift apart), no node builtins (scene/ ships in browser bundles)", () => {
    for (const file of sourceFiles("briefing/src/scene")) {
      for (const specifier of importSpecifiers(file)) {
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(/(^|\/)svg\//);
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(/^node:/);
      }
    }
  });

  it("briefing/compare-board's data shapes stay renderer-independent: only the subpath's own serializer files touch svg or theme code, and nothing pulls node builtins (the board ships in browser bundles)", () => {
    const serializerFiles = new Set([
      "briefing/src/compare-board/svg.ts",
      "briefing/src/compare-board/theme.ts",
      "briefing/src/compare-board/index.ts",
    ]);
    for (const file of sourceFiles("briefing/src/compare-board")) {
      for (const specifier of importSpecifiers(file)) {
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(/^node:/);
        if (serializerFiles.has(file)) continue;
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(
          /(^|\/)(svg|theme)(\/|\.js$)/,
        );
      }
    }
  });

  it("briefing/sounding/scene stays renderer-independent under the same law as the Meteogram's scene tier", () => {
    for (const file of sourceFiles("briefing/src/sounding/scene")) {
      for (const specifier of importSpecifiers(file)) {
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(/(^|\/)svg\//);
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(/^node:/);
      }
    }
  });

  it("briefing/hodograph/scene stays renderer-independent under the same law as the Meteogram's scene tier", () => {
    for (const file of sourceFiles("briefing/src/hodograph/scene")) {
      for (const specifier of importSpecifiers(file)) {
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(/(^|\/)svg\//);
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(/^node:/);
      }
    }
  });

  it("station's root and client never pull in server code, React, element registration, or stylesheets — those stay behind their subpaths", () => {
    const rootAndClient = [
      ...sourceFiles("station").filter(
        (file) =>
          !file.includes("station/src/server") &&
          !file.includes("station/src/react") &&
          !file.includes("station/src/elements"),
      ),
    ];
    for (const file of rootAndClient) {
      for (const specifier of importSpecifiers(file)) {
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(/(^|\/)server\//);
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(/^react(\/|$)/);
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(/register\.js$/);
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(/\.css$/);
      }
    }
  });

  it("briefing's browser subpaths never pull in node builtins (static or dynamic)", () => {
    const browserEntries = [
      "briefing/src/react",
      "briefing/src/elements",
      "briefing/src/client",
      "briefing/src/derive",
      "briefing/src/analyze",
      "briefing/src/transport.ts",
      "briefing/src/scene",
      "briefing/src/svg",
      "briefing/src/compare-board",
      "briefing/src/sounding",
      "briefing/src/hodograph",
      "briefing/src/meteogram.ts",
      "briefing/src/sounding.ts",
      "briefing/src/compare.ts",
      "briefing/src/contract.ts",
    ];
    for (const file of sourceEntries(browserEntries)) {
      for (const specifier of importSpecifiers(file)) {
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(/^node:/);
      }
    }
  });

  it("station's browser subpaths never pull in node builtins (static or dynamic)", () => {
    const browserEntries = [
      "station/src/client",
      "station/src/react",
      "station/src/elements",
      "station/src/scene",
      "station/src/derive.ts",
      "station/src/display.ts",
      "station/src/strings.ts",
      "station/src/geometry.ts",
      "station/src/instruments.ts",
    ];
    for (const file of sourceEntries(browserEntries)) {
      for (const specifier of importSpecifiers(file)) {
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(/^node:/);
      }
    }
  });

  it("built briefing/dist scene, derive, and analyze bundles carry zero zod imports (direct or transitive)", () => {
    const entries = [
      "briefing/dist/scene",
      "briefing/dist/sounding/scene",
      "briefing/dist/hodograph/scene",
      "briefing/dist/compare-board",
      "briefing/dist/derive",
      "briefing/dist/analyze",
      "briefing/dist/meteogram.js",
      "briefing/dist/sounding.js",
      "briefing/dist/hodograph/index.js",
    ];
    for (const entry of entries) {
      const files = distJsFiles(entry);
      expect(files.length, `${entry} contains built JS files`).toBeGreaterThan(0);
      for (const file of files) {
        const chain = findTransitiveImport(file, isZodSpecifier);
        expect(chain, `${file} pulls in zod via ${chain?.join(" -> ")}`).toBeNull();
      }
    }
  });

  it("skysight's sources carry zero node builtins and zero React/framework imports (universal browser, Worker, and Node 22+ client)", () => {
    const files = sourceFiles("skysight/src");
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      for (const specifier of importSpecifiers(file)) {
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(/^node:/);
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(
          /^(react|react-dom|svelte|vue)(\/|$)/,
        );
      }
    }
  });

  it("built station/dist display components and scene/derive modules carry zero zod imports (direct or transitive)", () => {
    /* StationFeedElement wraps the polling feed store decoder, so only the
       pure display components and rendering/derivation modules stay zod-free. */
    const pollingWrappers = new Set(["station/dist/elements/elements/StationFeedElement.js"]);
    const entries = [
      "station/dist/scene",
      "station/dist/react/components",
      "station/dist/elements/elements",
      "station/dist/display.js",
      "station/dist/derive.js",
      "station/dist/strings.js",
      "station/dist/geometry.js",
      "station/dist/instruments.js",
    ];
    for (const entry of entries) {
      const files = distJsFiles(entry).filter((file) => !pollingWrappers.has(file));
      expect(files.length, `${entry} contains built JS files`).toBeGreaterThan(0);
      for (const file of files) {
        const chain = findTransitiveImport(file, isZodSpecifier);
        expect(chain, `${file} pulls in zod via ${chain?.join(" -> ")}`).toBeNull();
      }
    }
  });
});
