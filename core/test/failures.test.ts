import { describe, expect, it } from "vitest";
import { UpstreamError, unavailableReasonForError } from "../src/failures.js";

describe("UpstreamError", () => {
  it("defaults to upstream_error and carries a given reason", () => {
    const plain = new UpstreamError("bucket said no");
    expect(plain.name).toBe("UpstreamError");
    expect(plain.reason).toBe("upstream_error");
    expect(new UpstreamError("too slow", "timeout").reason).toBe("timeout");
  });
});

describe("unavailableReasonForError", () => {
  it("passes an UpstreamError's own reason through", () => {
    expect(unavailableReasonForError(new UpstreamError("throttled", "rate_limited"))).toBe(
      "rate_limited",
    );
  });

  it("maps abort and timeout names onto timeout", () => {
    const abort = new Error("aborted");
    abort.name = "AbortError";
    const timeout = new Error("deadline");
    timeout.name = "TimeoutError";
    expect(unavailableReasonForError(abort)).toBe("timeout");
    expect(unavailableReasonForError(timeout)).toBe("timeout");
  });

  it("maps fetch's network TypeError messages onto upstream_error", () => {
    expect(unavailableReasonForError(new TypeError("fetch failed"))).toBe("upstream_error");
    expect(unavailableReasonForError(new TypeError("Failed to fetch"))).toBe("upstream_error");
    expect(unavailableReasonForError(new TypeError("Load failed"))).toBe("upstream_error");
    expect(
      unavailableReasonForError(new TypeError("NetworkError when attempting to fetch resource.")),
    ).toBe("upstream_error");
  });

  it("maps TypeErrors with network or undici cause codes onto upstream_error", () => {
    for (const code of [
      "ECONNREFUSED",
      "ENOTFOUND",
      "ETIMEDOUT",
      "ECONNRESET",
      "UND_ERR_CONNECT_TIMEOUT",
      "UND_ERR_SOCKET",
    ]) {
      const cause = Object.assign(new Error("transport failed"), { code });
      expect(unavailableReasonForError(new TypeError("request failed", { cause }))).toBe(
        "upstream_error",
      );
    }

    const aggregate = new AggregateError([
      Object.assign(new Error("refused"), { code: "ECONNREFUSED" }),
    ]);
    expect(unavailableReasonForError(new TypeError("request failed", { cause: aggregate }))).toBe(
      "upstream_error",
    );
  });

  it("maps parser and runtime TypeErrors onto contract_break instead of upstream_error", () => {
    expect(
      unavailableReasonForError(
        new TypeError("Cannot read properties of undefined (reading 'wind')"),
      ),
    ).toBe("contract_break");
    expect(unavailableReasonForError(new TypeError("payload.observations is not iterable"))).toBe(
      "contract_break",
    );
    expect(
      unavailableReasonForError(
        Object.assign(new TypeError("Invalid URL"), { code: "ERR_INVALID_URL" }),
      ),
    ).toBe("contract_break");
  });

  it("calls everything else a contract break — thrown Errors and bare values alike", () => {
    expect(unavailableReasonForError(new Error("unexpected shape"))).toBe("contract_break");
    expect(unavailableReasonForError("a string, thrown")).toBe("contract_break");
  });
});
