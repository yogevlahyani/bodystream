import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import { DB, type Db } from './db.js';
import { type Caller, DeviceGuard, UserGuard, Who } from './guards.js';
import { labelBody } from './labels.controller.js';
import { FAST_MILLIS, LiveHub, type LiveMessage, liveSamples } from './live.js';
import { device, label } from './schema.js';
import { ZodPipe } from './zod.pipe.js';

const report = z.object({
  recording: z.boolean(),
  /** On the charger, and it goes on by itself. An older watch app doesn't say it. */
  paused: z.boolean().optional(),
  problem: z.string().max(300).nullable(),
  values: z
    .record(z.string().max(32), z.array(z.number()).max(32))
    .refine((values) => Object.keys(values).length <= 32, 'Too many streams'),
  labels: z.array(labelBody.and(z.object({ id: z.uuid() }))).max(100),
});

const reportQuery = z.object({
  /** Seconds to hold the answer back while nobody looks, so that the watch hears it at once. */
  wait: z.coerce.number().int().min(0).max(300).default(0),
});

const streamQuery = z.object({
  /** Milliseconds between two pieces. Seldom saves the watch's battery. */
  every: z.coerce.number().int().min(FAST_MILLIS).max(5_000).default(FAST_MILLIS),
});

const vibration = z.object({ strength: z.int().min(1).max(255) });

/** How long after the phone last asked the watch keeps reporting every few seconds. */
const WATCHED_SECONDS = 10;
const NAMES = 12;

/** A sign of life on the open connection, which also keeps the watch going. */
const BEAT_MILLIS = 5_000;
/** Then the phone connects again, which checks the login again. */
const STREAM_MILLIS = 10 * 60_000;
/** A phone this far behind misses live samples instead of filling the server's memory. */
const BEHIND_BYTES = 512 * 1024;

@Controller('v1')
export class WatchController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(LiveHub) private readonly hub: LiveHub,
  ) {}

  /** From the watch: how it is doing, and the labels made on it. Safe to send twice. */
  @Post('watch/:device')
  @HttpCode(200)
  @UseGuards(DeviceGuard)
  async report(
    @Who() { userId, deviceId }: Caller,
    @Body(new ZodPipe(report)) { labels, ...live }: z.infer<typeof report>,
    @Query(new ZodPipe(reportQuery)) { wait }: z.infer<typeof reportQuery>,
    @Res({ passthrough: true }) response: Response,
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
    const watched =
      (row?.watchedUntil?.getTime() ?? 0) > Date.now() ||
      (wait > 0 && (await this.hub.waitForLook(userId, wait, goneSignal(response))));
    const names = await this.db
      .select({ name: label.name })
      .from(label)
      .where(and(eq(label.userId, userId), isNotNull(label.name)))
      .groupBy(label.name)
      .orderBy(desc(sql`max(${label.startsAt})`))
      .limit(NAMES);
    return {
      watched,
      ...(watched && { every: this.hub.pace(userId) }),
      names: names.map(({ name }) => name),
    };
  }

  /** From the watch, several times a second while somebody looks. Passed on and not stored. */
  @Post('watch/:device/samples')
  @HttpCode(200)
  @UseGuards(DeviceGuard)
  samples(
    @Who() { userId, deviceId }: Caller,
    @Body(new ZodPipe(liveSamples)) { vibrates, ...samples }: z.infer<typeof liveSamples>,
  ) {
    this.hub.send(userId, { watch: deviceId!, ...samples });
    const vibrate = vibrates ? this.hub.takeVibration(userId) : null;
    return { now: Date.now(), ...(vibrate !== null && { vibrate }) };
  }

  /** Makes the watch vibrate, if it is sending live samples. Waits until it has heard. */
  @Post('live/vibrate')
  @HttpCode(200)
  @UseGuards(UserGuard)
  async vibrate(
    @Who() { userId }: Caller,
    @Body(new ZodPipe(vibration)) { strength }: z.infer<typeof vibration>,
  ) {
    return { arrived: await this.hub.vibrate(userId, strength) };
  }

  /** For the phone: stays open and brings every sample the moment it arrives. */
  @Get('live/stream')
  @UseGuards(UserGuard)
  stream(
    @Who() { userId }: Caller,
    @Query(new ZodPipe(streamQuery)) { every }: z.infer<typeof streamQuery>,
    @Res() response: Response,
  ) {
    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    });
    const pass = (message: LiveMessage) => {
      if (response.writableLength < BEHIND_BYTES)
        response.write(`data: ${JSON.stringify(message)}\n\n`);
    };
    const beat = () => {
      response.write(':\n\n');
      this.look(userId).catch(() => response.end());
    };
    const stop = this.hub.listen(userId, every, pass, () => response.end());
    const beats = setInterval(beat, BEAT_MILLIS);
    const end = setTimeout(() => response.end(), STREAM_MILLIS);
    response.on('close', () => {
      stop();
      clearInterval(beats);
      clearTimeout(end);
    });
    beat();
  }

  /** For the phone, every few seconds while it is open. Asking is what makes the watch hurry. */
  @Get('live')
  @UseGuards(UserGuard)
  async live(@Who() { userId }: Caller) {
    const watches = await this.look(userId);
    return {
      now: new Date(),
      watches: watches.flatMap(({ id, at, live }) => (live ? [{ id, at, ...live }] : [])),
    };
  }

  private async look(userId: string) {
    const watches = await this.db
      .update(device)
      .set({ watchedUntil: sql`now() + make_interval(secs => ${WATCHED_SECONDS})` })
      .where(and(eq(device.userId, userId), isNull(device.revokedAt)))
      .returning({ id: device.id, at: device.liveAt, live: device.live });
    this.hub.look(userId);
    return watches;
  }
}

function goneSignal(response: Response) {
  const gone = new AbortController();
  response.on('close', () => gone.abort());
  return gone.signal;
}
