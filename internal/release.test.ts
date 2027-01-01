import { execFileSync, spawn } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

interface SpawnResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function spawnAsync(
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
): Promise<SpawnResult> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (status) => resolvePromise({ status, stdout, stderr }));
  });
}

const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
const notes = "### Minor Changes\n\n- Keep **Markdown** and `code`.\n\n```md\n## 9.9.9\n```";
const templateRoots: string[] = [];
const templates = new Map<boolean, { root: string; head: string }>();

function getTemplate(firstRelease: boolean): { root: string; head: string } {
  const cached = templates.get(firstRelease);
  if (cached) return cached;

  const root = mkdtempSync(join(tmpdir(), "meteo-release-tpl-"));
  templateRoots.push(root);
  const repo = join(root, "repo");
  const remote = join(root, "origin.git");
  mkdirSync(repo);
  mkdirSync(join(repo, "internal"));
  const git = (...args: string[]) =>
    execFileSync(realGit, args, {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "--bare", remote);
  git("init", "-b", "main");
  git("config", "user.name", "Release test");
  git("config", "user.email", "release@example.invalid");
  git("config", "core.hooksPath", ".git/no-hooks");
  git("config", "commit.gpgsign", "false");
  git("config", "tag.gpgsign", "false");
  git("remote", "add", "origin", "../origin.git");
  copyFileSync(resolve("internal/release.mjs"), join(repo, "internal/release.mjs"));
  copyFileSync(resolve("internal/check-changes.mjs"), join(repo, "internal/check-changes.mjs"));
  function manifest(version: string) {
    mkdirSync(join(repo, "core"), { recursive: true });
    writeFileSync(
      join(repo, "core/package.json"),
      JSON.stringify({ name: "@azohra/meteo.core", version }),
    );
  }
  manifest(firstRelease ? "1.1.0" : "1.0.0");
  git("add", ".");
  git("commit", "-m", "Initial package");
  manifest("1.1.0");
  writeFileSync(
    join(repo, "core/CHANGELOG.md"),
    `# Core\n\n## 1.1.0\n\n${notes}\n\n## 1.0.0\n\nOld notes.\n`,
  );
  mkdirSync(join(repo, ".changeset"));
  writeFileSync(
    join(repo, ".changeset/ledger.yaml"),
    JSON.stringify({
      "@azohra/meteo.core@1.1.0": { dir: "core", intents: ["change"] },
    }),
  );
  git("add", ".");
  git("commit", "-m", "chore: version packages");
  // A custom init.templateDir can leave a new repository without .git/info.
  mkdirSync(join(repo, ".git/info"), { recursive: true });
  writeFileSync(join(repo, ".git/info/exclude"), "node_modules\n");
  git("push", "-u", "origin", "main");
  const head = git("rev-parse", "HEAD");
  expect(git("status", "--porcelain")).toBe("");
  const entry = { root, head };
  templates.set(firstRelease, entry);
  return entry;
}

afterAll(() => {
  for (const root of templateRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const FLAG_NAMES = [
  "dirtyBuild",
  "failBuild",
  "failPublish",
  "failPush",
  "failRelease",
  "lostReply",
  "githubError",
] as const;

type FlagName = (typeof FLAG_NAMES)[number];

interface FixtureState {
  versions: string[];
  calls: string[];
  origin: string;
  scanSeconds: number;
  slept: number;
  dirtyBuild: boolean;
  failBuild: boolean;
  failPublish: boolean;
  failPush: boolean;
  failRelease: boolean;
  lostReply: boolean;
  githubError: boolean;
  release: null | { tag_name: string; body: string; draft: boolean };
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

let sharedBinDir: string | null = null;

function getSharedBin(): string {
  if (sharedBinDir) return sharedBinDir;
  const bin = mkdtempSync(join(tmpdir(), "meteo-release-bin-"));
  templateRoots.push(bin);
  const g = shellQuote(realGit);
  const n = shellQuote(process.execPath);

  const shims: Record<string, string> = {
    git: `#!/bin/sh
s="$METEO_TEST_STATE_DIR"
printf 'git %s\\n' "$*" >> "$s/calls.log"
if [ "$1" = "remote" ] && [ "$2" = "get-url" ]; then
  cat "$s/origin"
  printf '\\n'
  exit 0
fi
if [ "$1" = "push" ] && [ -f "$s/flag.failPush" ]; then
  exit 1
fi
exec ${g} "$@"
`,
    sleep: `#!/bin/sh
s="$METEO_TEST_STATE_DIR"
printf 'sleep %s\\n' "$*" >> "$s/calls.log"
cur=$(cat "$s/slept")
printf '%s' $((cur + $1)) > "$s/slept"
`,
    npm: `#!/bin/sh
s="$METEO_TEST_STATE_DIR"
printf 'npm %s\\n' "$*" >> "$s/calls.log"
ver=\${2##*@}
slept=$(cat "$s/slept")
scan=$(cat "$s/scanSeconds")
if grep -qxF "$ver" "$s/versions" && [ "$slept" -ge "$scan" ]; then
  printf '"%s"\\n' "$ver"
else
  printf 'E404' >&2
  exit 1
fi
`,
    mise: `#!/bin/sh
s="$METEO_TEST_STATE_DIR"
printf 'mise %s\\n' "$*" >> "$s/calls.log"
[ -f "$s/flag.failBuild" ] && exit 1
[ -f "$s/flag.dirtyBuild" ] && printf 'changed by build' > unexpected.txt
exit 0
`,
    pnpm: `#!/bin/sh
s="$METEO_TEST_STATE_DIR"
printf 'pnpm %s\\n' "$*" >> "$s/calls.log"
case "$1" in
  list)
    ver=$(sed -n 's/.*"version":"\\([^"]*\\)".*/\\1/p' core/package.json)
    printf '[{"name":"@azohra/meteo.core","version":"%s","path":"%s/core"}]\\n' "$ver" "$(pwd)"
    ;;
  version)
    exit 0
    ;;
  publish)
    printf '1.1.0\\n' >> "$s/versions"
    [ -f "$s/flag.failPublish" ] && exit 1
    exit 0
    ;;
  *)
    exit 1
    ;;
esac
`,
    gh: `#!/bin/sh
s="$METEO_TEST_STATE_DIR"
printf 'gh %s\\n' "$*" >> "$s/calls.log"
if [ "$1" = "api" ]; then
  if [ -f "$s/flag.githubError" ]; then
    printf 'HTTP 500' >&2
    exit 1
  fi
  if [ ! -f "$s/release.json" ]; then
    printf 'HTTP 404' >&2
    exit 1
  fi
  cat "$s/release.json"
  exit 0
elif [ "$1" = "release" ] && [ "$2" = "create" ]; then
  [ -f "$s/flag.failRelease" ] && exit 1
  ${n} -e 'const fs=require("node:fs");fs.writeFileSync(process.argv[1],JSON.stringify({tag_name:process.argv[2],body:fs.readFileSync(0,"utf8"),draft:false}))' "$s/release.json" "$3"
  [ -f "$s/flag.lostReply" ] && exit 1
  exit 0
fi
exit 1
`,
  };

  for (const [command, script] of Object.entries(shims)) {
    writeFileSync(join(bin, command), script, { mode: 0o755 });
  }
  sharedBinDir = bin;
  return bin;
}

function fixture({ firstRelease = false } = {}) {
  const template = getTemplate(firstRelease);
  const bin = getSharedBin();
  const root = mkdtempSync(join(tmpdir(), "meteo-release-"));
  templateRoots.push(root);

  cpSync(template.root, root, { recursive: true });
  const repo = join(root, "repo");
  const stateDir = join(root, "state");
  mkdirSync(stateDir);
  symlinkSync(resolve("node_modules"), join(repo, "node_modules"), "dir");

  const git = (...args: string[]) =>
    execFileSync(realGit, args, {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();

  writeFileSync(join(stateDir, "calls.log"), "");
  writeFileSync(join(stateDir, "origin"), "https://github.com/azohra/meteo.git");
  writeFileSync(join(stateDir, "versions"), firstRelease ? "" : "1.0.0\n");
  writeFileSync(join(stateDir, "scanSeconds"), "0");
  writeFileSync(join(stateDir, "slept"), "0");

  const state = (): FixtureState => {
    const readStr = (name: string) => readFileSync(join(stateDir, name), "utf8");
    const calls = readStr("calls.log").split("\n").filter(Boolean);
    const versions = readStr("versions").split("\n").filter(Boolean);
    const releasePath = join(stateDir, "release.json");
    const release = existsSync(releasePath)
      ? (JSON.parse(readFileSync(releasePath, "utf8")) as FixtureState["release"])
      : null;
    const flags = Object.fromEntries(
      FLAG_NAMES.map((name) => [name, existsSync(join(stateDir, `flag.${name}`))]),
    ) as Record<FlagName, boolean>;
    return {
      versions,
      calls,
      origin: readStr("origin"),
      scanSeconds: Number(readStr("scanSeconds")),
      slept: Number(readStr("slept")),
      ...flags,
      release,
    };
  };

  const configure = (patch: Partial<FixtureState>) => {
    if (patch.origin !== undefined) writeFileSync(join(stateDir, "origin"), patch.origin);
    if (patch.versions !== undefined)
      writeFileSync(
        join(stateDir, "versions"),
        patch.versions.length ? `${patch.versions.join("\n")}\n` : "",
      );
    if (patch.scanSeconds !== undefined)
      writeFileSync(join(stateDir, "scanSeconds"), String(patch.scanSeconds));
    if (patch.slept !== undefined) writeFileSync(join(stateDir, "slept"), String(patch.slept));
    for (const name of FLAG_NAMES) {
      if (patch[name] === undefined) continue;
      const flagPath = join(stateDir, `flag.${name}`);
      if (patch[name]) writeFileSync(flagPath, "");
      else if (existsSync(flagPath)) unlinkSync(flagPath);
    }
    if ("release" in patch) {
      const releasePath = join(stateDir, "release.json");
      if (patch.release === null) {
        if (existsSync(releasePath)) unlinkSync(releasePath);
      } else {
        writeFileSync(releasePath, JSON.stringify(patch.release));
      }
    }
  };

  const run = (...args: string[]) =>
    spawnAsync(process.execPath, ["internal/release.mjs", ...args], {
      cwd: repo,
      env: {
        ...process.env,
        GITHUB_ACTIONS: "true",
        ACTIONS_ID_TOKEN_REQUEST_URL: "https://token.actions.example.invalid",
        METEO_TEST_STATE_DIR: stateDir,
        PATH: `${bin}:${process.env.PATH}`,
      },
    });

  const runOutsideWorkflow = () => {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      METEO_TEST_STATE_DIR: stateDir,
      PATH: `${bin}:${process.env.PATH}`,
    };
    delete env.GITHUB_ACTIONS;
    delete env.ACTIONS_ID_TOKEN_REQUEST_URL;
    return spawnAsync(process.execPath, ["internal/release.mjs"], { cwd: repo, env });
  };

  const tag = "@azohra/meteo.core@1.1.0";
  const check = (base = "origin/main") =>
    spawnAsync(process.execPath, ["internal/check-changes.mjs"], {
      cwd: repo,
      env: {
        ...process.env,
        CHANGE_BASE: base,
        METEO_TEST_STATE_DIR: stateDir,
        PATH: `${bin}:${process.env.PATH}`,
      },
    });

  return {
    repo,
    git,
    head: template.head,
    state,
    configure,
    run,
    runOutsideWorkflow,
    tag,
    check,
    notes,
  };
}

function expectNoPublication(f: ReturnType<typeof fixture>) {
  expect(
    f.state().calls.some((call) => call.startsWith("pnpm publish") || call.startsWith("git push")),
  ).toBe(false);
}

describe.concurrent("release boundaries", () => {
  it("refuses to run outside the Release workflow before touching git or npm", async () => {
    const f = fixture();
    const result = await f.runOutsideWorkflow();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("only in the Release workflow");
    expect(f.state().calls).toEqual([]);
  });

  it("publishes the merged versions and only its tags, preserving main and unrelated local tags", async () => {
    const f = fixture();
    f.git("tag", "-a", "unrelated", "-m", "Unrelated");
    f.git("config", "push.followTags", "true");
    const result = await f.run();
    expect(result.status, result.stderr).toBe(0);
    expect(f.git("ls-remote", "origin", "refs/heads/main")).toContain(f.head);
    expect(f.git("ls-remote", "origin", `refs/tags/${f.tag}^{}`)).toContain(f.head);
    expect(f.git("ls-remote", "origin", "refs/tags/unrelated")).toBe("");
    expect(f.git("status", "--porcelain")).toBe("");
    const publish = f.state().calls.find((call) => call.startsWith("pnpm publish"));
    expect(publish).toContain("--filter @azohra/meteo.core");
    expect(publish).toContain("--access public");
    expect(publish).toContain("--registry=https://registry.npmjs.org/");
    expect(f.state().release).toEqual({ tag_name: f.tag, body: f.notes, draft: false });
    expect(f.state().calls.find((call) => call.startsWith("gh release create"))).toContain(
      "--verify-tag",
    );
  });

  it.each([
    "https://github.com/azohra/meteo",
    "https://github.com/azohra/meteo.git",
    "git@github.com:azohra/meteo",
    "git@github.com:azohra/meteo.git",
  ])("accepts origin %s", async (origin) => {
    const f = fixture();
    f.configure({ origin });
    const result = await f.run();
    expect(result.status, result.stderr).toBe(0);
  });

  it.each([
    "https://github.com/someone/else.git",
    "https://github.com/azohra/meteo-fork",
    "https://github.com/azohra/meteo.git.git",
    "https://example.com/azohra/meteo.git",
    "https://github.com/azohra/meteo.git\nhttps://github.com/someone/else.git",
  ])("refuses origin %j before publication", async (origin) => {
    const f = fixture();
    f.configure({ origin });
    expect((await f.run()).stderr).toContain("origin must point to azohra/meteo");
    expectNoPublication(f);
  });

  it.each(["dirtyBuild", "failBuild"] as const)("refuses %s before publication", async (flag) => {
    const f = fixture();
    f.configure({ [flag]: true });
    expect((await f.run()).status).not.toBe(0);
    expectNoPublication(f);
  });

  it("waits out npm's scan of a version it has just accepted before tagging", async () => {
    const f = fixture();
    f.configure({ scanSeconds: 10 * 60 });
    const result = await f.run();
    expect(result.status, result.stderr).toBe(0);
    expect(f.state().calls.filter((call) => call.startsWith("pnpm publish"))).toHaveLength(1);
    expect(f.git("ls-remote", "origin", `refs/tags/${f.tag}^{}`)).toContain(f.head);
    expect(f.state().release).toEqual({ tag_name: f.tag, body: f.notes, draft: false });
  }, 20_000);

  it("refuses to tag a version npm does not serve, and a retry finishes once it does", async () => {
    const f = fixture();
    f.configure({ scanSeconds: 24 * 60 * 60 });
    expect((await f.run()).stderr).toContain(`${f.tag} is not available from npm`);
    expect(f.git("ls-remote", "origin", `refs/tags/${f.tag}`)).toBe("");
    expect(f.state().release).toBeNull();
    f.configure({ scanSeconds: 0 });
    const retry = await f.run();
    expect(retry.status, retry.stderr).toBe(0);
    expect(f.state().calls.filter((call) => call.startsWith("pnpm publish"))).toHaveLength(1);
    expect(f.git("ls-remote", "origin", `refs/tags/${f.tag}^{}`)).toContain(f.head);
    expect(f.state().release).toEqual({ tag_name: f.tag, body: f.notes, draft: false });
  }, 20_000);

  it("refuses an unmerged release commit", async () => {
    const f = fixture();
    f.git("reset", "--hard", "HEAD^");
    f.git("push", "--force", "origin", "main");
    f.git("checkout", "--detach", f.head);
    expect((await f.run()).status).not.toBe(0);
    expectNoPublication(f);
  });

  it("refuses a later code commit, but allows retrying the original release after main advances", async () => {
    const f = fixture();
    f.git("commit", "--allow-empty", "-m", "Later change");
    f.git("push", "origin", "main");
    expect((await f.run()).status).not.toBe(0);
    expectNoPublication(f);
    f.git("checkout", "--detach", f.head);
    const result = await f.run();
    expect(result.status, result.stderr).toBe(0);
  });

  it.each(["local conflict", "remote conflict"])(
    "refuses a %s before publication",
    async (kind) => {
      const f = fixture();
      f.git("tag", "-a", f.tag, "HEAD^", "-m", "Existing tag");
      if (kind.startsWith("remote")) {
        f.git("push", "origin", `refs/tags/${f.tag}`);
        f.git("tag", "-d", f.tag);
      }
      expect((await f.run()).status).not.toBe(0);
      expectNoPublication(f);
    },
  );

  it.each(["failPublish", "failPush"] as const)(
    "recovers %s without reuploading or moving tags, including a first release",
    async (flag) => {
      const f = fixture({ firstRelease: true });
      f.configure({ [flag]: true });
      expect((await f.run()).status).not.toBe(0);
      f.configure({ [flag]: false });
      const result = await f.run();
      expect(result.status, result.stderr).toBe(0);
      expect(f.state().calls.filter((call) => call.startsWith("pnpm publish"))).toHaveLength(1);
      expect(f.git("ls-remote", "origin", `refs/tags/${f.tag}^{}`)).toContain(f.head);
    },
  );

  it("refuses a ledger entry that does not match the workspace", async () => {
    const f = fixture();
    writeFileSync(
      join(f.repo, ".changeset/ledger.yaml"),
      JSON.stringify({
        "@other/package@1.0.0": { dir: "core", intents: ["change"] },
      }),
    );
    f.git("add", ".");
    f.git("commit", "--amend", "--no-edit");
    f.git("push", "--force", "origin", "main");
    expect((await f.run()).status).not.toBe(0);
    expectNoPublication(f);
  });

  it("includes a dependency-only version bump absent from the ledger", async () => {
    const f = fixture();
    writeFileSync(join(f.repo, ".changeset/ledger.yaml"), "{}\n");
    f.git("add", ".");
    f.git("commit", "--amend", "--no-edit");
    f.git("push", "--force", "origin", "main");
    const result = await f.run();
    expect(result.status, result.stderr).toBe(0);
    expect(f.git("ls-remote", "origin", `refs/tags/${f.tag}^{}`)).toContain(
      f.git("rev-parse", "HEAD"),
    );
  });

  it("refuses pending intents alongside prepared versions", async () => {
    const f = fixture();
    mkdirSync(join(f.repo, ".changeset"), { recursive: true });
    writeFileSync(join(f.repo, ".changeset/pending.md"), "Pending change");
    f.git("add", ".");
    f.git("commit", "--amend", "--no-edit");
    f.git("push", "--force", "origin", "main");
    expect((await f.run()).status).not.toBe(0);
    expectNoPublication(f);
  });
});

describe.concurrent("GitHub Releases", () => {
  it.each(["failRelease", "lostReply"] as const)(
    "recovers %s without republishing packages or duplicating releases",
    async (flag) => {
      const f = fixture();
      f.configure({ [flag]: true });
      expect((await f.run()).status).not.toBe(0);
      f.configure({ [flag]: false });
      const retry = await f.run();
      expect(retry.status, retry.stderr).toBe(0);
      expect(f.state().release?.body).toBe(f.notes);
      expect(f.state().calls.filter((call) => call.startsWith("pnpm publish"))).toHaveLength(1);
      expect(f.state().calls.filter((call) => call.startsWith("gh release create"))).toHaveLength(
        flag === "lostReply" ? 1 : 2,
      );
    },
  );

  it("refuses conflicting notes and API failures before npm publication", async () => {
    const f = fixture();
    f.configure({ release: { tag_name: f.tag, body: "Different notes", draft: false } });
    expect((await f.run()).status).not.toBe(0);
    expectNoPublication(f);
    f.configure({ release: null, githubError: true });
    expect((await f.run()).status).not.toBe(0);
    expectNoPublication(f);
  });

  it("refuses a missing changelog section before npm publication", async () => {
    const f = fixture();
    writeFileSync(join(f.repo, "core/CHANGELOG.md"), "# Core\n\n## 1.0.0\n\nOld notes.\n");
    f.git("add", ".");
    f.git("commit", "--amend", "--no-edit");
    f.git("push", "--force", "origin", "main");
    expect((await f.run()).status).not.toBe(0);
    expectNoPublication(f);
  });
});

describe.concurrent("PR package impacts", () => {
  it("requires an intent for package changes and accepts an untracked explicit decline", async () => {
    const f = fixture();
    writeFileSync(join(f.repo, "core/example.ts"), "export const example = true;\n");
    expect((await f.check()).status).not.toBe(0);
    writeFileSync(
      join(f.repo, ".changeset/example.md"),
      '---\n"@azohra/meteo.core": none\n---\nTest fixture only.\n',
    );
    expect((await f.check()).status).toBe(0);
  });

  it("rejects unknown packages and empty summaries", async () => {
    const f = fixture();
    for (const text of [
      '---\n"@other/package": patch\n---\nFix.\n',
      '---\n"@azohra/meteo.core": patch\n---\n',
    ]) {
      writeFileSync(join(f.repo, ".changeset/example.md"), text);
      expect((await f.check()).status).not.toBe(0);
    }
  });

  it("accepts generated release records but rejects code mixed into a release PR", async () => {
    const f = fixture();
    expect((await f.check("HEAD^")).status).toBe(0);
    writeFileSync(join(f.repo, "core/example.ts"), "export const example = true;\n");
    expect((await f.check("HEAD^")).status).not.toBe(0);
  });
});
