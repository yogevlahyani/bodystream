import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BlockFormatError, inspectBlock, type StreamStats } from '@bodystream/blocks';
import { and, eq, gt, gte, inArray, lt, type SQL, sql } from 'drizzle-orm';
import { sha256, userPrefix } from './auth.js';
import { DB, type Db } from './db.js';
import { type Minutes, summarize } from './minutes.js';
import { block, device } from './schema.js';
import { STORAGE, type Storage } from './storage.js';

const unzip = promisify(gunzip);
const MAX_UNZIPPED = 32 * 1024 * 1024;
const PAGE_SIZE = 500;

/** Two blocks with less than this between them are one recording. */
const SAME_RECORDING = 3 * 60_000;

interface Day {
  day: string;
  bytes: number;
  streams: Record<string, number>;
  /** Newest first. */
  recordings: Record<string, { from: number; to: number; count: number }[]>;
}

export interface BlockName {
  deviceId: string;
  boot: string;
  seq: number;
}

/** Where a block's file is in the bucket. */
export const keyOf = (userId: string, { deviceId, boot, seq }: BlockName) =>
  `${userPrefix(userId)}${deviceId}/${boot}-${seq}.wd1.gz`;

async function inspect(body: Buffer): Promise<{ streams: StreamStats[]; minutes: Minutes | null }> {
  let bytes: Buffer;
  try {
    bytes = await unzip(body, { maxOutputLength: MAX_UNZIPPED });
  } catch {
    throw new BadRequestException('Not gzip, or too big when unpacked');
  }
  let streams: StreamStats[];
  try {
    streams = inspectBlock(bytes);
  } catch (error) {
    if (error instanceof BlockFormatError) throw new BadRequestException(error.message);
    throw error;
  }
  try {
    return { streams, minutes: summarize(bytes) };
  } catch {
    // The samples matter more. AveragesService tries again later and says what is wrong.
    return { streams, minutes: null };
  }
}

@Injectable()
export class BlocksService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(STORAGE) private readonly storage: Storage,
  ) {}

  /** Returns only once the block is safely stored, because the device then deletes its copy. */
  async save(userId: string, name: BlockName, body: Buffer): Promise<{ created: boolean }> {
    const hash = sha256(body);
    const known = await this.checkRepeat(name, hash);
    if (known) return { created: false };

    const { streams, minutes } = await inspect(body);
    await this.storage.put(keyOf(userId, name), body);
    const inserted = await this.db
      .insert(block)
      .values({
        userId,
        ...name,
        sha256: hash,
        bytes: body.byteLength,
        streams,
        minutes,
        startsAt: new Date(Math.min(...streams.map((s) => s.from))),
        endsAt: new Date(Math.max(...streams.map((s) => s.to))),
      })
      .onConflictDoNothing()
      .returning({ id: block.id });
    if (inserted.length > 0) return { created: true };
    // The same block arrived twice at once.
    await this.checkRepeat(name, hash);
    return { created: false };
  }

  /** True if this exact block is stored. Throws if another one has its name. */
  private async checkRepeat({ deviceId, boot, seq }: BlockName, hash: Buffer): Promise<boolean> {
    const [old] = await this.db
      .select({ sha256: block.sha256 })
      .from(block)
      .where(and(eq(block.deviceId, deviceId), eq(block.boot, boot), eq(block.seq, seq)));
    if (!old) return false;
    if (!old.sha256.equals(hash)) throw new ConflictException('Another block has this name');
    return true;
  }

  /** At most 500, oldest upload first. For more, ask again with the last id as `after`. */
  list(
    userId: string,
    {
      from,
      to,
      after,
    }: { from?: Date | undefined; to?: Date | undefined; after?: number | undefined },
  ) {
    const where: (SQL | undefined)[] = [
      eq(block.userId, userId),
      from && gte(block.endsAt, from),
      to && lt(block.startsAt, to),
      after === undefined ? undefined : gt(block.id, after),
    ];
    return this.db
      .select({
        id: block.id,
        deviceId: block.deviceId,
        boot: block.boot,
        seq: block.seq,
        bytes: block.bytes,
        startsAt: block.startsAt,
        endsAt: block.endsAt,
        streams: block.streams,
      })
      .from(block)
      .where(and(...where))
      .orderBy(block.id)
      .limit(PAGE_SIZE);
  }

  async read(userId: string, id: number): Promise<Buffer> {
    const [found] = await this.db
      .select({ deviceId: block.deviceId, boot: block.boot, seq: block.seq })
      .from(block)
      .where(and(eq(block.id, id), eq(block.userId, userId)));
    if (!found) throw new NotFoundException();
    return this.storage.get(keyOf(userId, found));
  }

  /** Deletes what devices of one kind recorded. What arrives meanwhile stays. */
  async remove(userId: string, kind: 'watch' | 'phone') {
    for (;;) {
      const found = await this.db
        .select({ id: block.id, deviceId: block.deviceId, boot: block.boot, seq: block.seq })
        .from(block)
        .innerJoin(device, eq(device.id, block.deviceId))
        .where(and(eq(block.userId, userId), eq(device.kind, kind)))
        .limit(PAGE_SIZE);
      if (found.length === 0) return;
      // The files first: if that fails, the rows still say what there is to delete.
      await this.storage.delete(found.map((name) => keyOf(userId, name)));
      await this.db.delete(block).where(
        inArray(
          block.id,
          found.map(({ id }) => id),
        ),
      );
    }
  }

  /**
   * What arrived per day, newest day first: samples per stream, and when each stream recorded.
   * A block counts for the day it ends in: a watch can deliver a sample of one sensor an hour late,
   * with the right time, and then its block seems to start back then.
   */
  async days(userId: string, timeZone: string, limit: number) {
    const { rows } = await this.db.execute<{
      day: string;
      bytes: number;
      streams: StreamStats[];
    }>(sql`
      select to_char(ends_at at time zone ${timeZone}, 'YYYY-MM-DD') as day, bytes, streams
      from block
      where user_id = ${userId} and ends_at > now() - make_interval(days => ${limit + 1})
      order by ends_at desc
    `);
    const days = new Map<string, Day>();
    for (const { day, bytes, streams } of rows) {
      const seen = days.get(day) ?? { day, bytes: 0, streams: {}, recordings: {} };
      days.set(day, seen);
      seen.bytes += bytes;
      for (const { name, count, from, to } of streams) {
        seen.streams[name] = (seen.streams[name] ?? 0) + count;
        const recordings = (seen.recordings[name] ??= []);
        const later = recordings.at(-1);
        if (later && later.from - to < SAME_RECORDING) {
          later.from = Math.min(later.from, from);
          later.to = Math.max(later.to, to);
          later.count += count;
        } else {
          recordings.push({ from, to, count });
        }
      }
    }
    return [...days.values()].slice(0, limit);
  }
}
