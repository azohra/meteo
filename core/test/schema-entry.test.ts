import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import * as schemaSubpath from "@azohra/meteo.core/schema";
import type { ExampleArtifact, SchemaArtifact } from "@azohra/meteo.core/schema";
import * as schemaEntry from "../src/schema-entry.js";

describe("@azohra/meteo.core/schema", () => {
  it("keeps the root math entry free of zod", () => {
    const builtRoot = readFileSync(new URL("../dist/index.js", import.meta.url), "utf8");
    expect(builtRoot).not.toMatch(/from\s+["']zod["']/);
  });

  it("exposes the schema primitives and artifact renderers on the ./schema subpath", () => {
    const expectedKeys = [
      "httpUrl",
      "ianaTimeZone",
      "positionFields",
      "renderJsonArtifact",
      "renderSchemaArtifact",
      "schemaArtifactJson",
    ].sort();
    expect(Object.keys(schemaEntry).sort()).toEqual(expectedKeys);
    expect(Object.keys(schemaSubpath).sort()).toEqual(expectedKeys);

    const schema = z.object(schemaSubpath.positionFields);
    const artifact: SchemaArtifact = {
      fileName: "position.schema.json",
      title: "Position",
      schema,
    };
    const example: ExampleArtifact = {
      fileName: "position.example.json",
      document: { latitude: 0, longitude: 180 },
      schema,
    };
    expect(example.schema.safeParse(example.document).success).toBe(true);
    expect(JSON.parse(schemaSubpath.renderSchemaArtifact(artifact))).toEqual(
      schemaSubpath.schemaArtifactJson(artifact),
    );
    expect(schemaSubpath.renderJsonArtifact(example.document)).toContain('"longitude": 180');
  });
});
