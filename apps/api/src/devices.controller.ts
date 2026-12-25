import { randomBytes } from 'node:crypto';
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
  Post,
  UseGuards,
} from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { sha256 } from './auth.js';
import { DB, type Db } from './db.js';
import { type Caller, UserGuard, Who } from './guards.js';
import { device, DEVICE_KINDS } from './schema.js';
import { ZodPipe } from './zod.pipe.js';

const newDevice = z.object({
  name: z.string().trim().min(1).max(60),
  kind: z.enum(DEVICE_KINDS).default('watch'),
});

@Controller('v1/devices')
@UseGuards(UserGuard)
export class DevicesController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** The answer is the only time the token is shown. */
  @Post()
  async create(
    @Who() { userId }: Caller,
    @Body(new ZodPipe(newDevice)) { name, kind }: z.infer<typeof newDevice>,
  ) {
    const token = randomBytes(32).toString('base64url');
    const [created] = await this.db
      .insert(device)
      .values({ userId, name, kind, tokenHash: sha256(token) })
      .returning({ id: device.id });
    return { id: created!.id, kind, token };
  }

  @Get()
  list(@Who() { userId }: Caller) {
    return this.db
      .select({
        id: device.id,
        name: device.name,
        kind: device.kind,
        createdAt: device.createdAt,
        lastSeenAt: device.lastSeenAt,
        revokedAt: device.revokedAt,
      })
      .from(device)
      .where(eq(device.userId, userId))
      .orderBy(desc(device.createdAt));
  }

  /** Ends the device's access. Its data stays. */
  @Delete(':id')
  @HttpCode(204)
  async revoke(@Who() { userId }: Caller, @Param('id', ParseUUIDPipe) id: string) {
    const revoked = await this.db
      .update(device)
      .set({ revokedAt: new Date() })
      .where(and(eq(device.id, id), eq(device.userId, userId), isNull(device.revokedAt)))
      .returning({ id: device.id });
    if (revoked.length === 0) throw new NotFoundException();
  }
}
