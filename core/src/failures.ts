export const UPSTREAM_FAILURE_REASONS = [
  "upstream_error",
  "timeout",
  "rate_limited",
  "contract_break",
] as const;
export type UpstreamFailureReason = (typeof UPSTREAM_FAILURE_REASONS)[number];

/* The reasons an UpstreamError may be thrown with; contract_break is only ever the mapper's verdict, never thrown. */
export type UpstreamErrorReason = Exclude<UpstreamFailureReason, "contract_break">;

export class UpstreamError extends Error {
  readonly reason: UpstreamErrorReason;

  constructor(message: string, reason: UpstreamErrorReason = "upstream_error") {
    super(message);
    this.name = "UpstreamError";
    this.reason = reason;
  }
}

const NETWORK_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ECONNABORTED",
  "ENOTFOUND",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EAI_AGAIN",
  "EAI_FAIL",
  "EPIPE",
  "EPROTO",
]);

const NETWORK_TYPE_ERROR_MESSAGE =
  /^(?:fetch failed|failed to fetch|load failed)$|^network(?:error\b| connection lost\b)/i;

function hasNetworkErrorCode(value: unknown, depth = 0): boolean {
  if (depth > 4 || value === null || typeof value !== "object") return false;
  const record = value as { code?: unknown; cause?: unknown; errors?: unknown };
  if (
    typeof record.code === "string" &&
    (NETWORK_ERROR_CODES.has(record.code) || record.code.startsWith("UND_ERR_"))
  ) {
    return true;
  }
  if (
    Array.isArray(record.errors) &&
    record.errors.some((item) => hasNetworkErrorCode(item, depth + 1))
  ) {
    return true;
  }
  return record.cause !== undefined && hasNetworkErrorCode(record.cause, depth + 1);
}

function isNetworkTypeError(error: TypeError): boolean {
  return NETWORK_TYPE_ERROR_MESSAGE.test(error.message) || hasNetworkErrorCode(error);
}

/* Maps any thrown value onto the wire's failure reason codes. */
export function unavailableReasonForError(error: unknown): UpstreamFailureReason {
  if (error instanceof UpstreamError) return error.reason;
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return "timeout";
  }
  /* fetch rejects network refusals as TypeError; parser TypeErrors stay contract_break. */
  if (error instanceof TypeError && isNetworkTypeError(error)) return "upstream_error";
  return "contract_break";
}
