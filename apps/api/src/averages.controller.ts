import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { AveragesService, type Summary } from './averages.service.js';
import { type Caller, UserGuard, Who } from './guards.js';
import { METRIC_NAMES } from './minutes.js';
import { ZodPipe } from './zod.pipe.js';

const MINUTE = 60_000;
const MAX_ROWS = 400;
const MAX_MINUTES = 31 * 24 * 60;

const query = z
  .object({
    from: z.coerce.date(),
    to: z.coerce.date(),
    /** Minutes in a row. */
    every: z.coerce.number().int().min(1).max(1_440),
  })
  .refine(({ from, to }) => to > from, '`to` has to be after `from`')
  .refine(({ from, to }) => +to - +from <= MAX_MINUTES * MINUTE, 'At most 31 days')
  .refine(
    ({ from, to, every }) => +to - +from <= MAX_ROWS * every * MINUTE,
    `At most ${MAX_ROWS} rows`,
  );

/** The average, the lowest and the highest, or null without data. Steps are a sum. */
function short({ average, min, max, total }: Summary) {
  const value = total ?? average;
  return value === null ? null : ([value, min, max] as const);
}

@Controller('v1/averages')
@UseGuards(UserGuard)
export class AveragesController {
  constructor(@Inject(AveragesService) private readonly averages: AveragesService) {}

  /** Every metric over a time: as a whole, and in rows. */
  @Get()
  async list(
    @Who() { userId }: Caller,
    @Query(new ZodPipe(query)) { from, to, every }: z.infer<typeof query>,
  ) {
    const timeline = await this.averages.timeline(userId, METRIC_NAMES, from, to);
    const step = every * MINUTE;
    const starts = Array.from(
      { length: Math.ceil((+to - +from) / step) },
      (_, i) => +from + i * step,
    );
    const metrics = METRIC_NAMES.map((metric) => [
      metric,
      {
        whole: short(timeline.summarize(metric, +from, +to)),
        rows: starts.map((start) =>
          short(timeline.summarize(metric, start, Math.min(+to, start + step))),
        ),
      },
    ]);
    return { waiting: timeline.waiting, metrics: Object.fromEntries(metrics) as object };
  }
}
