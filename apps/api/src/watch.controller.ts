import { Body, Controller, Get, HttpCode, Inject, Post, UseGuards } from '@nestjs/common';
import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, type Db } from './db.js';
import { type Caller, DeviceGuard, UserGuard, Who } from './guards.js';
import { labelBody } from './labels.controller.js';
import { device, label } from './schema.js';
import { ZodPipe } from './zod.pipe.js';

const report = z.object({
  recording: z.boolean(),
  problem: z.string().max(300).nullable(),
  values: z
    .record(z.string().max(32), z.array(z.number()).max(32))
    .refine((values) => Object.keys(values).length <= 32, 'Too many streams'),
  labels: z.array(labelBody.and(z.object({ id: z.uuid() }))).max(100),
});

/** How long after the phone last asked the watch keeps reporting every few seconds. */
const WATCHED_SECONDS = 10;
const NAMES = 12;

@Controller('v1')
export class WatchController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** From the watch: how it is doing, and the labels made on it. Safe to send twice. */
  @Post('watch/:device')
  @HttpCode(200)
  @UseGuards(DeviceGuard)
  async report(
    @Who() { userId, deviceId }: Caller,
    @Body(new ZodPipe(report)) { labels, ...live }: z.infer<typeof report>,
  ) {
    for (const made of labels) {
      await this.db
        .insert(label)
        .values({ ...made, userId })
        .onConflictDoUpdate({
          target: label.id,
          // What was changed on the phone stays. The watch only adds the end.
          set: { endsAt: sql`coalesce(${label.endsAt}, excluded.ends_at)` },
          setWhere: and(
            eq(label.userId, userId),
            sql`(excluded.ends_at is null or excluded.ends_at > ${label.startsAt})`,
          ),
        });
    }
    const [row] = await this.db
      .update(device)
      .set({ live, liveAt: new Date() })
      .where(eq(device.id, deviceId!))
      .returning({ watchedUntil: device.watchedUntil });
    const names = await this.db
      .select({ name: label.name })
      .from(label)
      .where(and(eq(label.userId, userId), isNotNull(label.name)))
      .groupBy(label.name)
      .orderBy(desc(sql`max(${label.startsAt})`))
      .limit(NAMES);
    return {
      watched: (row?.watchedUntil?.getTime() ?? 0) > Date.now(),
      names: names.map(({ name }) => name),
    };
  }

  /** For the phone, every few seconds while it is open. Asking is what makes the watch hurry. */
  @Get('live')
  @UseGuards(UserGuard)
  async live(@Who() { userId }: Caller) {
    const watches = await this.db
      .update(device)
      .set({ watchedUntil: sql`now() + make_interval(secs => ${WATCHED_SECONDS})` })
      .where(and(eq(device.userId, userId), isNull(device.revokedAt)))
      .returning({ id: device.id, at: device.liveAt, live: device.live });
    return {
      now: new Date(),
      watches: watches.flatMap(({ id, at, live }) => (live ? [{ id, at, ...live }] : [])),
    };
  }
}
