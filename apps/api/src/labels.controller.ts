import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, type Db } from './db.js';
import { type Caller, UserGuard, Who } from './guards.js';
import { label } from './schema.js';
import { ZodPipe } from './zod.pipe.js';

export const labelBody = z
  .object({
    name: z.string().trim().min(1).max(60).nullable(),
    startsAt: z.coerce.date().min(new Date('2020-01-01')).max(new Date('2100-01-01')),
    endsAt: z.coerce.date().max(new Date('2100-01-01')).nullable(),
  })
  .refine(({ startsAt, endsAt }) => !endsAt || endsAt > startsAt, 'It ends before it starts');
const listQuery = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() });

@Controller('v1/labels')
@UseGuards(UserGuard)
export class LabelsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Newest first. With `from` and `to`, those that touch that time. */
  @Get()
  async list(
    @Who() { userId }: Caller,
    @Query(new ZodPipe(listQuery)) { from, to }: z.infer<typeof listQuery>,
  ) {
    const labels = await this.db
      .select({
        id: label.id,
        name: label.name,
        startsAt: label.startsAt,
        endsAt: label.endsAt,
        place: label.place,
        strength: label.strength,
      })
      .from(label)
      .where(
        and(
          eq(label.userId, userId),
          eq(label.deleted, false),
          from && gte(sql`coalesce(${label.endsAt}, ${label.startsAt})`, from),
          to && lt(label.startsAt, to),
        ),
      )
      .orderBy(desc(label.startsAt))
      .limit(5_000);
    return { labels };
  }

  /** Makes the label, or replaces it. One that an app saved becomes the person's own by that. */
  @Put(':id')
  async save(
    @Who() { userId }: Caller,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(labelBody)) body: z.infer<typeof labelBody>,
  ) {
    const saved = await this.db
      .insert(label)
      .values({ id, userId, ...body })
      .onConflictDoUpdate({
        target: label.id,
        set: {
          ...body,
          app: null,
          // They were about the old name.
          place: sql`case when ${label.name} = excluded.name then ${label.place} end`,
          strength: sql`case when ${label.name} = excluded.name then ${label.strength} end`,
        },
        setWhere: and(eq(label.userId, userId), eq(label.deleted, false)),
      })
      .returning({ id: label.id });
    if (saved.length === 0) throw new NotFoundException();
    return { id, ...body };
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Who() { userId }: Caller, @Param('id', ParseUUIDPipe) id: string) {
    const removed = await this.db
      .update(label)
      .set({ deleted: true, name: null, place: null, strength: null })
      .where(and(eq(label.id, id), eq(label.userId, userId), eq(label.deleted, false)))
      .returning({ id: label.id });
    if (removed.length === 0) throw new NotFoundException();
  }
}
