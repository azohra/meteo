// Anchored linear-time parser for vendor ISO-like timestamps that may omit a
// "T" separator or timezone designator (defaulting to UTC when omitted).
const ISO_LIKE_TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(?: ?(Z|[+-]\d{2}:?\d{2}))?$/i;

export function parseVendorTimestampMs(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed === "") return Number.NaN;
  const match = ISO_LIKE_TIMESTAMP.exec(trimmed);
  if (match) {
    const tz = match[3] ? match[3].toUpperCase() : "Z";
    return Date.parse(`${match[1]}T${match[2]}${tz}`);
  }
  return Date.parse(trimmed);
}
