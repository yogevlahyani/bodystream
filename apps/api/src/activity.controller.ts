import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { and, asc, eq, gte, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, type Db } from './db.js';
import { type Caller, UserGuard, Who } from './guards.js';
import { activity, ACTIVITY_KINDS } from './schema.js';
import { ZodPipe } from './zod.pipe.js';

const PAGE_SIZE = 5_000;
const moment = z.coerce.date().min(new Date('2020-01-01')).max(new Date('2100-01-01'));
const kind = z.enum(ACTIVITY_KINDS);
const items = z.object({
  items: z
    .array(
      z
        .object({
          kind,
          name: z.string().trim().min(1).max(1_000),
          startsAt: moment,
          endsAt: moment.nullable(),
        })
        .refine(
          ({ startsAt, endsAt }) => !endsAt || endsAt >= startsAt,
          'It ends before it starts',
        ),
    )
    .max(1_000),
});
const listQuery = z.object({
  kind: kind.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
const deleteQuery = z.object({ kind, at: z.coerce.date().optional() });

@Controller('v1/activity')
@UseGuards(UserGuard)
export class ActivityController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Safe to send twice. Something that starts at the same moment is replaced. */
  @Post()
  @HttpCode(204)
  async save(@Who() { userId }: Caller, @Body(new ZodPipe(items)) body: z.infer<typeof items>) {
    const unique = new Map(
      body.items.map((item) => [`${item.kind} ${item.startsAt.getTime()}`, { userId, ...item }]),
    );
    if (unique.size === 0) return;
    await this.db
      .insert(activity)
      .values([...unique.values()])
      .onConflictDoUpdate({
        target: [activity.userId, activity.kind, activity.startsAt],
        set: { name: sql`excluded.name`, endsAt: sql`excluded.ends_at` },
      });
    if (body.items.some((item) => item.kind === 'place')) await this.endOldVisits(userId);
  }

  /**
   * Someone is at one place at a time, so an open visit ends when the next one starts. The phone
   * can't always send that end, for example after signing out.
   */
  private async endOldVisits(userId: string) {
    await this.db.execute(sql`
      update activity as old
      set ends_at = (
        select min(next.starts_at) from activity as next
        where next.user_id = old.user_id and next.kind = 'place' and next.starts_at > old.starts_at
      )
      where old.user_id = ${userId} and old.kind = 'place' and old.ends_at is null
    `);
  }

  /** Oldest first, at most 5,000. For more, ask again from the last start. */
  @Get()
  async list(
    @Who() { userId }: Caller,
    @Query(new ZodPipe(listQuery)) query: z.infer<typeof listQuery>,
  ) {
    const found = await this.db
      .select({
        kind: activity.kind,
        name: activity.name,
        startsAt: activity.startsAt,
        endsAt: activity.endsAt,
      })
      .from(activity)
      .where(
        and(
          eq(activity.userId, userId),
          query.kind && eq(activity.kind, query.kind),
          query.from && gte(activity.startsAt, query.from),
          query.to && lt(activity.startsAt, query.to),
        ),
      )
      .orderBy(asc(activity.startsAt), asc(activity.kind))
      .limit(PAGE_SIZE);
    return { activity: found };
  }

  /** Everything of one kind, or with `at` only what started at that moment. */
  @Delete()
  @HttpCode(204)
  async remove(
    @Who() { userId }: Caller,
    @Query(new ZodPipe(deleteQuery)) query: z.infer<typeof deleteQuery>,
  ) {
    await this.db
      .delete(activity)
      .where(
        and(
          eq(activity.userId, userId),
          eq(activity.kind, query.kind),
          query.at && eq(activity.startsAt, query.at),
        ),
      );
  }
}
