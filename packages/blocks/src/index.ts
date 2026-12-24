/**
 * WD01: the file format the watch writes and the server stores.
 *
 *   4 bytes   "WD01"
 *   4 bytes   header length, uint32 little-endian
 *   n bytes   header, UTF-8 JSON (see BlockHeader)
 *   ...       every column of every stream, in header order, packed little-endian
 *
 * The whole thing is gzipped. The Kotlin writer is apps/watch/core/.../BlockWriter.kt, and both
 * sides are tested against fixtures/golden.wd1.
 */
export const COLUMN_WIDTH = { i64: 8, i32: 4, f32: 4 } as const;
export type ColumnType = keyof typeof COLUMN_WIDTH;

export interface StreamHeader {
  name: string;
  count: number;
  /** [name, type]. The first column is always ["t", "i64"]: Unix time in milliseconds. */
  columns: [string, ColumnType][];
}

export interface BlockHeader {
  streams: StreamHeader[];
}

export interface Stream extends StreamHeader {
  data: Record<string, number[]>;
}

export interface StreamStats {
  name: string;
  count: number;
  from: number;
  to: number;
}

export class BlockFormatError extends Error {}

const MAGIC = 'WD01';
const MAX_STREAMS = 32;
const MAX_COLUMNS = 32;
const EARLIEST = Date.UTC(2020, 0);
const LATEST = Date.UTC(2100, 0);
const NAME = /^[a-z][a-z0-9_]{0,31}$/;

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new BlockFormatError(message);
}

function parseHeader(bytes: Uint8Array): { header: BlockHeader; offset: number } {
  check(bytes.byteLength >= 8, 'too short');
  check(new TextDecoder('latin1').decode(bytes.subarray(0, 4)) === MAGIC, 'not a WD01 block');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offset = 8 + view.getUint32(4, true);
  check(offset <= bytes.byteLength, 'header is cut off');

  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(8, offset)));
  } catch {
    throw new BlockFormatError('header is not JSON');
  }
  const streams = (json as BlockHeader | null)?.streams;
  check(Array.isArray(streams), 'header has no streams');
  check(streams.length > 0 && streams.length <= MAX_STREAMS, 'bad number of streams');

  let size = offset;
  const names = new Set<string>();
  for (const s of streams) {
    check(typeof s?.name === 'string' && NAME.test(s.name), 'bad stream name');
    check(!names.has(s.name), `stream ${s.name} appears twice`);
    names.add(s.name);
    check(Number.isSafeInteger(s.count) && s.count > 0, `bad count in ${s.name}`);
    check(
      Array.isArray(s.columns) && s.columns.length >= 2 && s.columns.length <= MAX_COLUMNS,
      `bad columns in ${s.name}`,
    );
    for (const c of s.columns) {
      check(
        Array.isArray(c) &&
          typeof c[0] === 'string' &&
          NAME.test(c[0]) &&
          Object.hasOwn(COLUMN_WIDTH, c[1]),
        `bad column in ${s.name}`,
      );
      size += s.count * COLUMN_WIDTH[c[1]];
    }
    check(s.columns[0]![0] === 't' && s.columns[0]![1] === 'i64', `${s.name} has no time column`);
  }
  check(size === bytes.byteLength, 'data length does not match the header');
  return { header: { streams }, offset };
}

function readColumn(view: DataView, offset: number, type: ColumnType, count: number): number[] {
  const width = COLUMN_WIDTH[type];
  return Array.from({ length: count }, (_, i) => {
    const at = offset + i * width;
    if (type === 'i64') return Number(view.getBigInt64(at, true));
    return type === 'i32' ? view.getInt32(at, true) : view.getFloat32(at, true);
  });
}

/** Checks a block and says what is in it, without unpacking the samples. */
export function inspectBlock(bytes: Uint8Array): StreamStats[] {
  const { header, offset } = parseHeader(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = offset;
  return header.streams.map(({ name, count, columns }) => {
    let from = Infinity;
    let to = -Infinity;
    for (let i = 0; i < count; i++) {
      const t = Number(view.getBigInt64(at + i * 8, true));
      if (t < from) from = t;
      if (t > to) to = t;
    }
    check(from >= EARLIEST && to < LATEST, `${name} has an impossible time`);
    for (const [, type] of columns) at += count * COLUMN_WIDTH[type];
    return { name, count, from, to };
  });
}

export function decodeBlock(bytes: Uint8Array): Stream[] {
  const { header, offset } = parseHeader(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = offset;
  return header.streams.map((s) => {
    const data: Record<string, number[]> = {};
    for (const [name, type] of s.columns) {
      data[name] = readColumn(view, at, type, s.count);
      at += s.count * COLUMN_WIDTH[type];
    }
    return { ...s, data };
  });
}

/** Used by tests and the demo sender. The watch has its own writer in Kotlin. */
export function encodeBlock(streams: Omit<Stream, 'count'>[]): Uint8Array {
  const headers: StreamHeader[] = streams.map(({ name, columns, data }) => ({
    name,
    count: data['t']?.length ?? 0,
    columns,
  }));
  const header = new TextEncoder().encode(JSON.stringify({ streams: headers }));
  const size = headers.reduce(
    (sum, s) => sum + s.count * s.columns.reduce((w, [, type]) => w + COLUMN_WIDTH[type], 0),
    8 + header.byteLength,
  );
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode(MAGIC));
  view.setUint32(4, header.byteLength, true);
  bytes.set(header, 8);

  let at = 8 + header.byteLength;
  streams.forEach((s, i) => {
    for (const [name, type] of s.columns) {
      const values = s.data[name] ?? [];
      check(values.length === headers[i]!.count, `column ${name} has the wrong length`);
      for (const v of values) {
        if (type === 'i64') view.setBigInt64(at, BigInt(v), true);
        else if (type === 'i32') view.setInt32(at, v, true);
        else view.setFloat32(at, v, true);
        at += COLUMN_WIDTH[type];
      }
    }
  });
  return bytes;
}
