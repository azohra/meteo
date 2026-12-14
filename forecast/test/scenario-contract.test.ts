import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  SCENARIO_INDEX_SCHEMA_PATH,
  renderScenarioIndexSchema,
} from "../src/internal/schema-artifacts.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

describe("scenario index schema artifact", () => {
  it("emits scenarios/index.schema.json byte-identically — regenerate with mise run schemas", () => {
    const onDisk = readFileSync(join(ROOT, SCENARIO_INDEX_SCHEMA_PATH), "utf-8");
    expect(onDisk).toBe(renderScenarioIndexSchema());
  });
});
