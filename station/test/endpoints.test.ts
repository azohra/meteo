import { describe, expect, it } from "vitest";
import { feedEndpoint, historyEndpoint } from "../src/endpoints.js";

describe("station endpoints", () => {
  it("drops every trailing slash from the base and no other", () => {
    expect(feedEndpoint("https://example.test//wind///")).toBe("https://example.test//wind/feed");
    expect(feedEndpoint("/wind")).toBe("/wind/feed");
    expect(feedEndpoint("/")).toBe("/feed");
    expect(
      historyEndpoint("/wind/", "test-station", { fromMs: 0, toMs: 60_000, periodMinutes: 5 }),
    ).toMatch(/^\/wind\/history\?station=test-station&/);
  });
});
