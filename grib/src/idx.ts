/** One .idx record; `length` is undefined for the file's last record,
 * which is read to end of file. */
export interface IdxRecord {
  variable: string;
  level: string;
  forecast: string;
  /** NCEP's extra idx tokens past the forecast field, colon-joined (e.g.
   * RRFS-SD's `aerosol=Dust dry:aerosol_size <2.5e-06`); "" for ordinary
   * records. Same-variable records can differ only here, so a caller that
   * ignores it gets whichever species the file lists first. */
  qualifier?: string;
  offset: number;
  length: number | undefined;
}

/** The .idx has no such record — distinct from transport failures. */
export class MissingRecordError extends Error {}

export function parseIdx(text: string): IdxRecord[] {
  const rows: Array<[number, string, string, string, string]> = [];
  let previousOffset = 0;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trimEnd();
    if (line === "") continue;
    const parts = line.split(":");
    if (parts.length < 6) continue;
    if (!/^\d+(?:\.\d+)?$/.test(parts[0]!) || !/^\d+$/.test(parts[1]!)) continue;
    const offset = Number(parts[1]!);
    if (!Number.isFinite(offset) || !Number.isSafeInteger(offset)) continue;
    if (rows.length > 0 && offset < previousOffset) {
      throw new Error(
        `non-monotonic .idx byte offset ${offset} after ${previousOffset} in line "${line}"`,
      );
    }
    previousOffset = offset;
    rows.push([offset, parts[3]!, parts[4]!, parts[5]!, parts.slice(6).join(":")]);
  }
  return rows.map(([offset, variable, level, forecast, qualifier], index) => ({
    variable,
    level,
    forecast,
    qualifier,
    offset,
    length: index + 1 < rows.length ? rows[index + 1]![0] - offset : undefined,
  }));
}

export function findRecord(
  records: IdxRecord[],
  variable: string,
  level: string,
  forecast: string,
  qualifier?: string,
): IdxRecord {
  for (const record of records) {
    if (record.variable === variable && record.level === level && record.forecast === forecast) {
      if (qualifier !== undefined && (record.qualifier ?? "") !== qualifier) {
        continue;
      }
      return record;
    }
  }
  const wanted =
    qualifier === undefined || qualifier === ""
      ? `${variable}:${level}:${forecast}`
      : `${variable}:${level}:${forecast}:${qualifier}`;
  throw new MissingRecordError(`${wanted} is not in the GRIB index`);
}

/** Inclusive HTTP Range header value; open-ended for the last record. */
export function byteRange(record: IdxRecord): string {
  if (record.length === undefined) return `bytes=${record.offset}-`;
  return `bytes=${record.offset}-${record.offset + record.length - 1}`;
}

/**
 * Of a paired U/V message's two idx records at a shared offset, the one
 * spanning the whole two-submessage message.
 */
export function pairSpan(uRecord: IdxRecord, vRecord: IdxRecord): IdxRecord {
  if (uRecord.length === undefined || vRecord.length === undefined) {
    return uRecord.length === undefined ? uRecord : vRecord;
  }
  return uRecord.length > vRecord.length ? uRecord : vRecord;
}

export interface CoalesceOptions {
  /** Maximum byte gap between adjacent records still merged into one Range
   * request (default 0: contiguous or overlapping records only). */
  maxGapBytes?: number;
  /** Maximum total byte span of a single coalesced Range request; records
   * wider than this still emit in their own span (default Infinity). */
  maxSpanBytes?: number;
}

/** One coalesced byte range covering one or more .idx records. */
export interface CoalescedRange {
  offset: number;
  length: number | undefined;
  /** HTTP Range header value (e.g. `bytes=0-1023` or `bytes=1024-`), or `""`
   * when length is 0. */
  range: string;
  /** Records covered by this span, ordered by ascending byte offset. */
  records: IdxRecord[];
}

/**
 * Groups .idx records into minimal HTTP byte ranges by merging adjacent,
 * overlapping, or within-`maxGapBytes` spans up to `maxSpanBytes`.
 */
export function coalesceRecords(
  records: readonly IdxRecord[],
  options: CoalesceOptions = {},
): CoalescedRange[] {
  const maxGapBytes = options.maxGapBytes ?? 0;
  const maxSpanBytes = options.maxSpanBytes ?? Number.POSITIVE_INFINITY;
  if (!(maxGapBytes >= 0)) {
    throw new RangeError(`maxGapBytes must be >= 0, got ${maxGapBytes}`);
  }
  if (!(maxSpanBytes > 0)) {
    throw new RangeError(`maxSpanBytes must be > 0, got ${maxSpanBytes}`);
  }
  if (records.length === 0) return [];

  const sorted = [...records].sort((a, b) => {
    if (a.offset !== b.offset) return a.offset - b.offset;
    const lenA = a.length ?? Number.POSITIVE_INFINITY;
    const lenB = b.length ?? Number.POSITIVE_INFINITY;
    return lenA - lenB;
  });

  const spans: CoalescedRange[] = [];
  let curOffset = sorted[0]!.offset;
  let curEnd: number | undefined =
    sorted[0]!.length === undefined ? undefined : curOffset + sorted[0]!.length;
  let curRecords: IdxRecord[] = [sorted[0]!];

  const flush = (): void => {
    const length = curEnd === undefined ? undefined : curEnd - curOffset;
    const range =
      length === undefined
        ? `bytes=${curOffset}-`
        : length === 0
          ? ""
          : `bytes=${curOffset}-${curOffset + length - 1}`;
    spans.push({ offset: curOffset, length, range, records: curRecords });
  };

  for (let i = 1; i < sorted.length; i++) {
    const rec = sorted[i]!;
    if (curEnd === undefined) {
      curRecords.push(rec);
      continue;
    }

    const gap = rec.offset - curEnd;
    if (gap > maxGapBytes) {
      flush();
      curOffset = rec.offset;
      curEnd = rec.length === undefined ? undefined : rec.offset + rec.length;
      curRecords = [rec];
      continue;
    }

    if (rec.length === undefined) {
      if (Number.isFinite(maxSpanBytes) && rec.offset > curOffset) {
        flush();
        curOffset = rec.offset;
        curEnd = undefined;
        curRecords = [rec];
      } else {
        curEnd = undefined;
        curRecords.push(rec);
      }
      continue;
    }

    const recEnd = rec.offset + rec.length;
    const nextEnd = recEnd > curEnd ? recEnd : curEnd;
    const nextSpanBytes = nextEnd - curOffset;
    if (nextEnd > curEnd && nextSpanBytes > maxSpanBytes && rec.offset > curOffset) {
      flush();
      curOffset = rec.offset;
      curEnd = recEnd;
      curRecords = [rec];
    } else {
      curEnd = nextEnd;
      curRecords.push(rec);
    }
  }
  flush();
  return spans;
}

/** The subset of a WHATWG Response these helpers read. */
export interface IdxResponse {
  status: number;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** The injected fetch. */
export type IdxFetch = (
  url: string,
  init?: { headers?: Record<string, string> },
) => Promise<IdxResponse>;

/** Fetches and parses a .idx sidecar (a plain, unranged GET). */
export async function fetchIndex(fetchImpl: IdxFetch, url: string): Promise<IdxRecord[]> {
  const response = await fetchImpl(url);
  if (response.status !== 200) {
    throw new Error(`${url} answered ${response.status}`);
  }
  return parseIdx(await response.text());
}

/**
 * Fetches one record's bytes with an HTTP Range request; only 206 Partial
 * Content is success — a 200 means the server ignored Range and sent the
 * whole file.
 */
export async function fetchRecord(
  fetchImpl: IdxFetch,
  url: string,
  record: IdxRecord,
): Promise<Uint8Array> {
  const response = await fetchImpl(url, { headers: { Range: byteRange(record) } });
  if (response.status !== 206) {
    throw new Error(`${url} answered ${response.status} to a Range request`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

export interface FetchRecordBatchOptions extends CoalesceOptions {
  /** Maximum number of coalesced HTTP Range requests in flight concurrently
   * (default: all coalesced spans in parallel). */
  concurrency?: number;
}

/**
 * Fetches a set of .idx records using minimal coalesced HTTP Range 206
 * requests and slices each record's bytes back out, keyed by the input
 * IdxRecord reference.
 */
export async function fetchRecordBatch(
  fetchImpl: IdxFetch,
  url: string,
  records: readonly IdxRecord[],
  options: FetchRecordBatchOptions = {},
): Promise<Map<IdxRecord, Uint8Array>> {
  const result = new Map<IdxRecord, Uint8Array>();
  if (records.length === 0) return result;

  const spans = coalesceRecords(records, options);
  const fetchSpan = async (span: CoalescedRange): Promise<void> => {
    if (span.length === 0) {
      for (const record of span.records) result.set(record, new Uint8Array(0));
      return;
    }
    const response = await fetchImpl(url, { headers: { Range: span.range } });
    if (response.status !== 206) {
      throw new Error(`${url} answered ${response.status} to a Range request`);
    }
    const body = new Uint8Array(await response.arrayBuffer());
    for (const record of span.records) {
      const relStart = record.offset - span.offset;
      if (record.length === undefined) {
        if (relStart > body.byteLength) {
          throw new Error(
            `${url} returned ${body.byteLength} bytes for ${span.range}, needed at least ${relStart}`,
          );
        }
        result.set(record, body.subarray(relStart));
      } else {
        const relEnd = relStart + record.length;
        if (relEnd > body.byteLength) {
          throw new Error(
            `${url} returned ${body.byteLength} bytes for ${span.range}, needed at least ${relEnd}`,
          );
        }
        result.set(record, body.subarray(relStart, relEnd));
      }
    }
  };

  if (options.concurrency !== undefined) {
    const concurrency = options.concurrency;
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new RangeError(
        `fetchRecordBatch concurrency must be a positive integer, got ${concurrency}`,
      );
    }
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < spans.length) {
        const span = spans[next++]!;
        await fetchSpan(span);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, spans.length) }, worker));
  } else {
    await Promise.all(spans.map(fetchSpan));
  }
  return result;
}
