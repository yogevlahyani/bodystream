import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, desc, eq, gte, isNull, lt, or, sql } from 'drizzle-orm';
import { keyOf } from './blocks.service.js';
import { DB, type Db } from './db.js';
import {
  add,
  addRow,
  type Metric,
  metricInfo,
  type MinuteRow,
  SLOTS,
  summarize,
} from './minutes.js';
import { block, device } from './schema.js';
import { STORAGE, type Storage } from './storage.js';

const unzip = promisify(gunzip);
const MINUTE = 60_000;
/** How far back to look for the step counter's last value before a period. */
const STEPS_BEFORE = 2 * 60 * MINUTE;

export interface Summary {
  /** Null if there was nothing to average. */
  average: number | null;
  min: number | null;
  max: number | null;
  /** For steps only. */
  total?: number;
  /** Share of the time that has data, 0 to 1. Not there for metrics that report only changes. */
  coverage?: number;
}

/** Files without averages, or with those from before the server knew about breathing. */
const unfinished = or(
  isNull(block.minutes),
  sql`(${block.streams} @> '[{"name":"ppg"}]' and not jsonb_exists(${block.minutes}, 'breathing_rate'))`,
);

const round = (value: number, digits: number) => Number(value.toFixed(digits));
const DIGITS: Partial<Record<Metric, number>> = { rotation: 3 };

const spread = ([, , , used, sum, , , squares]: MinuteRow) =>
  Math.sqrt(Math.max(0, squares / used - (sum / used) ** 2));

/** The minutes of one person for a few metrics, and what can be asked of them. */
export class Timeline {
  constructor(
    private readonly rows: Map<Metric, Map<number, MinuteRow>>,
    private readonly steps: Map<number, number>,
    /** Files in this time whose averages aren't made yet. */
    readonly waiting: number,
  ) {}

  /** From one time up to another, in whole minutes: a minute counts if any of it is inside. */
  summarize(metric: Metric, from: number, to: number): Summary {
    const first = Math.floor(from / MINUTE);
    const end = Math.max(first + 1, Math.ceil(to / MINUTE));
    if (metric === 'steps') return this.countSteps(first, end);

    const rows = this.rows.get(metric);
    const total: MinuteRow = [first, 0, 0, 0, 0, 0, 0, 0];
    let slots = 0;
    const values: number[] = [];
    for (let minute = first; minute < end; minute++) {
      const row = rows?.get(minute);
      if (!row || row[3] === 0) continue;
      for (let bits = row[1]; bits; bits &= bits - 1) slots++;
      if (metric === 'movement') values.push(spread(row));
      else add(total, row);
    }
    const { steady } = metricInfo(metric);
    const coverage = steady ? { coverage: round(slots / (SLOTS * (end - first)), 2) } : {};
    let result: [number, number, number] | undefined;
    if (metric === 'movement') {
      if (values.length > 0) {
        const sum = values.reduce((a, b) => a + b, 0);
        values.sort((a, b) => a - b);
        result = [sum / values.length, values[0]!, values.at(-1)!];
      }
    } else if (total[3] > 0) {
      result = [total[4] / total[3], total[5], total[6]];
    }
    if (metric === 'heart_rate_variability') {
      const rmssd = total[3] >= 20 ? round(Math.sqrt(total[7] / total[3]), 1) : null;
      return { average: rmssd, min: null, max: null, ...coverage };
    }
    if (!result) return { average: null, min: null, max: null, ...coverage };
    const [average, min, max] = result.map((v) => round(v, DIGITS[metric] ?? 1));
    return { average: average!, min: min!, max: max!, ...coverage };
  }

  private countSteps(first: number, end: number): Summary {
    let total: number | undefined;
    for (let minute = first; minute < end; minute++) {
      const taken = this.steps.get(minute);
      if (taken !== undefined) total = (total ?? 0) + taken;
    }
    return { average: null, min: null, max: null, ...(total === undefined ? {} : { total }) };
  }
}

/** The counter runs from when the watch started, so steps are what it grew by since the last look. */
export function stepsPerMinute(readings: Map<number, MinuteRow>): Map<number, number> {
  const steps = new Map<number, number>();
  let last: number | undefined;
  for (const [minute, row] of [...readings].sort(([a], [b]) => a - b)) {
    const [, , , used, , min, max] = row;
    if (used === 0) continue;
    // A lower number than before: the watch was restarted.
    if (last === undefined) steps.set(minute, max - min);
    else steps.set(minute, min >= last ? max - last : max);
    last = max;
  }
  return steps;
}

@Injectable()
export class AveragesService {
  private readonly log = new Logger('Averages');
  private filling: Promise<void> | undefined;
  private stopped = false;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(STORAGE) private readonly storage: Storage,
  ) {}

  onApplicationBootstrap() {
    void this.fillIn();
  }

  async beforeApplicationShutdown() {
    this.stopped = true;
    await this.filling;
  }

  /** Makes the averages of files that lack them, newest first. Runs once at a time. */
  fillIn(): Promise<void> {
    this.filling ??= this.fill()
      .catch((error: unknown) => this.log.error(error))
      .finally(() => (this.filling = undefined));
    return this.filling;
  }

  private async fill() {
    let before: number | undefined;
    while (!this.stopped) {
      const [next] = await this.db
        .select()
        .from(block)
        .where(and(unfinished, before === undefined ? undefined : lt(block.id, before)))
        .orderBy(desc(block.id))
        .limit(1);
      if (!next) return;
      before = next.id;
      try {
        const minutes = summarize(await unzip(await this.storage.get(keyOf(next.userId, next))));
        await this.db.update(block).set({ minutes }).where(eq(block.id, next.id));
      } catch (error) {
        // Stays without averages, and answers say so. It gets another try after a restart.
        this.log.error(`No averages for block ${next.id}: ${String(error)}`);
      }
    }
  }

  async timeline(userId: string, metrics: Metric[], from: Date, to: Date): Promise<Timeline> {
    const during = (start: Date) =>
      and(eq(block.userId, userId), gte(block.endsAt, start), lt(block.startsAt, to));
    // Only the metrics that were asked for leave the database.
    const read = async (metric: Metric, start: Date) =>
      this.db
        .select({
          deviceId: block.deviceId,
          rows: sql<MinuteRow[]>`${block.minutes} -> ${metric}`,
        })
        .from(block)
        .where(and(during(start), sql`${block.minutes} -> ${metric} is not null`))
        .orderBy(asc(block.id));

    const rows = new Map<Metric, Map<number, MinuteRow>>();
    const steps = new Map<number, number>();
    for (const metric of new Set(metrics)) {
      if (metric === 'steps') {
        const devices = new Map<string, Map<number, MinuteRow>>();
        for (const part of await read(metric, new Date(from.getTime() - STEPS_BEFORE))) {
          const readings = devices.get(part.deviceId) ?? new Map<number, MinuteRow>();
          devices.set(part.deviceId, readings);
          for (const row of part.rows) addRow(readings, row);
        }
        // Two watches on the same person count the same steps.
        for (const readings of devices.values())
          for (const [minute, taken] of stepsPerMinute(readings))
            steps.set(minute, Math.max(steps.get(minute) ?? 0, taken));
      } else {
        const merged = new Map<number, MinuteRow>();
        for (const part of await read(metric, from))
          for (const row of part.rows) addRow(merged, row);
        rows.set(metric, merged);
      }
    }
    const waiting = await this.db.$count(block, and(during(from), unfinished));
    if (waiting > 0) void this.fillIn();
    return new Timeline(rows, steps, waiting);
  }

  /** The first and the last moment of what a person's watches recorded. */
  async span(userId: string) {
    const [found] = await this.db
      .select({
        from: sql<Date | null>`min(${block.startsAt})`.mapWith(block.startsAt),
        to: sql<Date | null>`max(${block.endsAt})`.mapWith(block.endsAt),
      })
      .from(block)
      .innerJoin(device, eq(device.id, block.deviceId))
      .where(and(eq(block.userId, userId), eq(device.kind, 'watch')));
    return found ?? { from: null, to: null };
  }
}
