import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Put,
  Redirect,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { DB, type Db } from './db.js';
import { type Caller, UserGuard, Who } from './guards.js';
import { files, Page, resolved } from './page.js';
import { body } from './schema.js';
import { ZodPipe } from './zod.pipe.js';

const shape = z.object({
  gender: z.enum(['female', 'male', 'other']),
  height: z.number().min(130).max(230),
  weight: z.number().min(30).max(250),
  bodyFat: z.number().min(3).max(60).nullable(),
  age: z.int().min(18).max(110),
  wrist: z.enum(['left', 'right']),
  // A page that opened before there was this question doesn't send it.
  crown: z.enum(['hand', 'elbow']).optional(),
});

@Controller('v1/body')
@UseGuards(UserGuard)
export class BodyController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async read(@Who() { userId }: Caller) {
    const [found] = await this.db
      .select({
        gender: body.gender,
        height: body.height,
        weight: body.weight,
        bodyFat: body.bodyFat,
        age: body.age,
        wrist: body.wrist,
        crown: body.crown,
      })
      .from(body)
      .where(eq(body.userId, userId));
    return { shape: found ?? null };
  }

  @Put()
  @HttpCode(204)
  async save(@Who() { userId }: Caller, @Body(new ZodPipe(shape)) next: z.infer<typeof shape>) {
    await this.db
      .insert(body)
      .values({ userId, crown: next.wrist === 'left' ? 'hand' : 'elbow', ...next })
      .onConflictDoUpdate({ target: body.userId, set: { ...next, updatedAt: new Date() } });
  }
}

/** Everything the page loads. Nothing here belongs to a person. */
const page = new Page(
  '/body/',
  {
    ...files('public/body', ['index.html', 'style.css', 'sample.json']),
    ...files('public/body', ['female.bin', 'male.bin', 'organs.bin', 'pose.bin', 'skin.bin']),
    ...files('dist/browser', ['page.js', 'scene.js', 'bones.js', 'shape.js', 'pose.js']),
    ...files('dist/browser', ['muscles.js', 'signals.js', 'source.js', 'touch.js', 'demo.js']),
    'live.js': resolved('@bodystream/live'),
    'breathing.js': resolved('@bodystream/breathing'),
    'three.module.js': new URL('three.module.js', resolved('three')),
    'three.core.js': new URL('three.core.js', resolved('three')),
    'OrbitControls.js': resolved('three/addons/controls/OrbitControls.js'),
  },
  {
    three: 'three.module.js',
    'three/addons/controls/OrbitControls.js': 'OrbitControls.js',
    '@bodystream/live': 'live.js',
    '@bodystream/breathing': 'breathing.js',
  },
);

/** The page with the 3D body. In a browser it asks /v1 as the person who is signed in there. */
@Controller('body')
export class BodyPageController {
  /** Where a test of the moving body was. */
  @Get('moving')
  @Redirect('/body/')
  moving() {}

  @Get()
  index(@Req() request: Request, @Res() response: Response) {
    return page.index(request, response);
  }

  @Get(':version/:name')
  file(@Param('version') version: string, @Param('name') name: string, @Res() response: Response) {
    return page.file(version, name, response);
  }
}
