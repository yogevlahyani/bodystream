import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BlockFormatError, inspectBlock, type StreamStats } from '@watch-data/blocks';
import { and, eq, gt, gte, lt, type SQL, sql } from 'drizzle-orm';
import { sha256, userPrefix } from './auth.js';
import { DB, type Db } from './db.js';
import { block } from './schema.js';
import { STORAGE, type Storage } from './storage.js';

const unzip = promisify(gunzip);
const MAX_UNZIPPED = 32 * 1024 * 1024;
export const PAGE_SIZE = 500;

export interface BlockName {
  deviceId: string;
  boot: string;
  seq: number;
}

const keyOf = (userId: string, { deviceId, boot, seq }: BlockName) =>
  `${userPrefix(userId)}${deviceId}/${boot}-${seq}.wd1.gz`;

async function inspect(body: Buffer): Promise<StreamStats[]> {
  let bytes: Buffer;
  try {
    bytes = await unzip(body, { maxOutputLength: MAX_UNZIPPED });
  } catch {
    throw new BadRequestException('Not gzip, or too big when unpacked');
  }
  try {
    return inspectBlock(bytes);
  } catch (error) {
    if (error instanceof BlockFormatError) throw new BadRequestException(error.message);
    throw error;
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

    const streams = await inspect(body);
    await this.storage.put(keyOf(userId, name), body);
    const inserted = await this.db
      .insert(block)
      .values({
        userId,
        ...name,
        sha256: hash,
        bytes: body.byteLength,
        streams,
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

  async list(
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
    const blocks = await this.db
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
    return { blocks, next: blocks.length === PAGE_SIZE ? blocks.at(-1)!.id : null };
  }

  async read(userId: string, id: number): Promise<Buffer> {
    const [found] = await this.db
      .select({ deviceId: block.deviceId, boot: block.boot, seq: block.seq })
      .from(block)
      .where(and(eq(block.id, id), eq(block.userId, userId)));
    if (!found) throw new NotFoundException();
    return this.storage.get(keyOf(userId, found));
  }

  /** Samples per stream per day, newest day first. A block counts for the day it starts in. */
  async days(userId: string, timeZone: string, limit: number) {
    const { rows } = await this.db.execute<{
      day: string;
      bytes: number;
      streams: Record<string, number>;
    }>(sql`
      with recent as (
        select (starts_at at time zone ${timeZone})::date as day, bytes, streams
        from block
        where user_id = ${userId} and starts_at > now() - make_interval(days => ${limit + 1})
      ), sizes as (
        select day, sum(bytes)::float8 as bytes from recent group by day
      ), counts as (
        select day, s->>'name' as name, sum((s->>'count')::int)::float8 as count
        from recent, jsonb_array_elements(streams) s
        group by day, s->>'name'
      )
      select to_char(day, 'YYYY-MM-DD') as day, bytes, jsonb_object_agg(name, count) as streams
      from sizes join counts using (day)
      group by day, bytes
      order by day desc
      limit ${limit}
    `);
    return rows;
  }
}
