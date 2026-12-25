import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Request, Response } from 'express';
import helmet from 'helmet';
import { z } from 'zod';
import { DB, type Db } from './db.js';
import { type Caller, UserGuard, Who } from './guards.js';
import { body } from './schema.js';
import { ZodPipe } from './zod.pipe.js';

const shape = z.object({
  gender: z.enum(['female', 'male', 'other']),
  height: z.number().min(130).max(230),
  weight: z.number().min(30).max(250),
  bodyFat: z.number().min(3).max(60).nullable(),
  age: z.int().min(18).max(110),
  wrist: z.enum(['left', 'right']),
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
      .values({ userId, ...next })
      .onConflictDoUpdate({ target: body.userId, set: { ...next, updatedAt: new Date() } });
  }
}

const JS = 'text/javascript; charset=utf-8';
const DATA = 'application/octet-stream';
const ours = (path: string) => new URL(`../${path}`, import.meta.url);
const theirs = (name: string) => new URL(import.meta.resolve(name));

/** Everything the page loads. Nothing here belongs to a person. */
const FILES: Record<string, [file: URL, type: string]> = {
  'index.html': [ours('public/body/index.html'), 'text/html; charset=utf-8'],
  'style.css': [ours('public/body/style.css'), 'text/css; charset=utf-8'],
  'female.bin': [ours('public/body/female.bin'), DATA],
  'male.bin': [ours('public/body/male.bin'), DATA],
  'organs.bin': [ours('public/body/organs.bin'), DATA],
  ...Object.fromEntries(
    ['page', 'scene', 'shape', 'muscles', 'signals', 'source', 'demo'].map((name) => [
      `${name}.js`,
      [ours(`dist/browser/${name}.js`), JS],
    ]),
  ),
  'live.js': [theirs('@bodystream/live'), JS],
  'three.module.js': [new URL('three.module.js', import.meta.resolve('three')), JS],
  'three.core.js': [new URL('three.core.js', import.meta.resolve('three')), JS],
  'OrbitControls.js': [theirs('three/addons/controls/OrbitControls.js'), JS],
};

/** So that the browser finds what our own files import by name. */
const IMPORTS = JSON.stringify({
  imports: {
    three: '/body/three.module.js',
    'three/addons/controls/OrbitControls.js': '/body/OrbitControls.js',
    '@bodystream/live': '/body/live.js',
  },
});
const security = helmet.contentSecurityPolicy({
  directives: {
    scriptSrc: ["'self'", `'sha256-${createHash('sha256').update(IMPORTS).digest('base64')}'`],
  },
});

const ready = new Map<string, Promise<Buffer>>();

/** Packed once, and then kept. All of them together take about 3 MB. */
async function pack(name: string) {
  let file = await readFile(FILES[name]![0]);
  if (name === 'index.html')
    file = Buffer.from(
      file
        .toString()
        .replace('<script', `<script type="importmap">${IMPORTS}</script>\n    <script`),
    );
  return promisify(gzip)(file, { level: 9 });
}

/** The page with the 3D body. In a browser it asks /v1 as the person who is signed in there. */
@Controller('body')
export class BodyPageController {
  @Get()
  page(@Req() request: Request, @Res() response: Response) {
    // The page's own files are next to it, so its address has to end with a slash.
    const [path, query] = request.originalUrl.split('?');
    if (!path!.endsWith('/')) return response.redirect(301, `/body/${query ? `?${query}` : ''}`);
    return security(request, response, () => void this.send('index.html', response));
  }

  @Get(':name')
  file(@Param('name') name: string, @Res() response: Response) {
    if (!Object.hasOwn(FILES, name)) throw new NotFoundException();
    return this.send(name, response);
  }

  private async send(name: string, response: Response) {
    let file = ready.get(name);
    if (!file) ready.set(name, (file = pack(name)));
    response.set({
      'Content-Type': FILES[name]![1],
      'Content-Encoding': 'gzip',
      // The browser keeps it, and asks each time whether it has changed.
      'Cache-Control': 'no-cache',
    });
    response.send(await file);
  }
}
