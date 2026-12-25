import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { BlocksService } from './blocks.service.js';
import { type Caller, DeviceGuard, UserGuard, Who } from './guards.js';
import { isTimeZone } from './time.js';
import { ZodPipe } from './zod.pipe.js';

const blockPath = z.object({
  device: z.uuid(),
  boot: z.string().regex(/^[a-z0-9]{8,32}$/),
  seq: z.coerce.number().int().min(0).max(2_147_483_647),
});
const listQuery = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  after: z.coerce.number().int().min(0).optional(),
});
/** Only this. What a watch recorded goes away with the account. */
const deleteQuery = z.object({ kind: z.literal('phone') });
const daysQuery = z.object({
  tz: z.string().max(64).refine(isTimeZone, 'Unknown time zone').default('UTC'),
  limit: z.coerce.number().int().min(1).max(366).default(14),
});

@Controller('v1')
export class BlocksController {
  constructor(@Inject(BlocksService) private readonly blocks: BlocksService) {}

  /** 201 stored, 200 already had it, 409 another block has this name. Anything else: try again. */
  @Post('blocks/:device/:boot/:seq')
  @UseGuards(DeviceGuard)
  async upload(
    @Who() { userId, deviceId }: Caller,
    @Param(new ZodPipe(blockPath)) { boot, seq }: z.infer<typeof blockPath>,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (!Buffer.isBuffer(request.body)) throw new BadRequestException('Send application/gzip');
    const name = { deviceId: deviceId!, boot, seq };
    const { created } = await this.blocks.save(userId, name, request.body);
    response.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return { stored: true };
  }

  @Get('blocks')
  @UseGuards(UserGuard)
  async list(
    @Who() { userId }: Caller,
    @Query(new ZodPipe(listQuery)) query: z.infer<typeof listQuery>,
  ) {
    return { blocks: await this.blocks.list(userId, query) };
  }

  @Get('blocks/:id')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  async download(@Who() { userId }: Caller, @Param('id', ParseIntPipe) id: number) {
    const body = await this.blocks.read(userId, id);
    return new StreamableFile(body, { type: 'application/gzip', length: body.byteLength });
  }

  /** Everything that this person's phones recorded. */
  @Delete('blocks')
  @UseGuards(UserGuard)
  @HttpCode(204)
  async remove(
    @Who() { userId }: Caller,
    @Query(new ZodPipe(deleteQuery)) { kind }: z.infer<typeof deleteQuery>,
  ) {
    await this.blocks.remove(userId, kind);
  }

  @Get('days')
  @UseGuards(UserGuard)
  days(
    @Who() { userId }: Caller,
    @Query(new ZodPipe(daysQuery)) { tz, limit }: z.infer<typeof daysQuery>,
  ) {
    return this.blocks.days(userId, tz, limit);
  }
}
