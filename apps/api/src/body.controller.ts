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
  'moving.html': [ours('public/body/moving.html'), 'text/html; charset=utf-8'],
  'moving.css': [ours('public/body/moving.css'), 'text/css; charset=utf-8'],
  'pose.bin': [ours('public/body/pose.bin'), DATA],
  'skin.bin': [ours('public/body/skin.bin'), DATA],
  'sample.json': [ours('public/body/sample.json'), 'application/json'],
  ...Object.fromEntries(
    [
      ...['page', 'scene', 'shape', 'muscles', 'signals', 'source', 'touch', 'demo'],
      ...['moving', 'pose', 'figure'],
    ].map((name) => [`${name}.js`, [ours(`dist/browser/${name}.js`), JS]]),
  ),
  'live.js': [theirs('@bodystream/live'), JS],
  'breathing.js': [theirs('@bodystream/breathing'), JS],
  'three.module.js': [new URL('three.module.js', import.meta.resolve('three')), JS],
  'three.core.js': [new URL('three.core.js', import.meta.resolve('three')), JS],
  'OrbitControls.js': [theirs('three/addons/controls/OrbitControls.js'), JS],
};

/**
 * A part of the address that is new whenever one of the files is. A phone or a network in between may
 * keep files for hours, whatever we tell it, and then a new page would run with old files.
 */
const version = Promise.all(Object.values(FILES).map(([file]) => readFile(file))).then((files) => {
  const hash = createHash('sha256');
  for (const file of files) hash.update(file);
  return hash.digest('hex').slice(0, 16);
});

/** A page's own files, by their version, and where the browser finds what they import by name. */
async function makePage(name: 'index.html' | 'moving.html') {
  const at = `/body/${await version}/`;
  const imports = JSON.stringify({
    imports: {
      three: `${at}three.module.js`,
      'three/addons/controls/OrbitControls.js': `${at}OrbitControls.js`,
      '@bodystream/live': `${at}live.js`,
      '@bodystream/breathing': `${at}breathing.js`,
    },
  });
  const html = (await readFile(FILES[name]![0], 'utf8'))
    .replace('<head>', `<head>\n    <base href="${at}" />`)
    .replace('<script', `<script type="importmap">${imports}</script>\n    <script`);
  const security = helmet.contentSecurityPolicy({
    directives: {
      scriptSrc: ["'self'", `'sha256-${createHash('sha256').update(imports).digest('base64')}'`],
    },
  });
  return { html: await pack(Buffer.from(html)), security };
}

const pack = (file: Buffer) => promisify(gzip)(file, { level: 9 });

const PAGES = { body: makePage('index.html'), moving: makePage('moving.html') };
// Whoever asks for a page gets the error.
for (const page of Object.values(PAGES)) page.catch(() => undefined);

/** Packed once, and then kept. All of them together take about 5 MB. */
const ready = new Map<string, Promise<Buffer>>();

/** The page with the 3D body. In a browser it asks /v1 as the person who is signed in there. */
@Controller('body')
export class BodyPageController {
  @Get()
  page(@Req() request: Request, @Res() response: Response) {
    return this.open('body', request, response);
  }

  /** A test: a body that moves as a model guesses from the watch. */
  @Get('moving')
  moving(@Req() request: Request, @Res() response: Response) {
    return this.open('moving', request, response);
  }

  private async open(name: keyof typeof PAGES, request: Request, response: Response) {
    const [path, query] = request.originalUrl.split('?');
    if (!path!.endsWith('/')) return response.redirect(301, `${path}/${query ? `?${query}` : ''}`);
    const { html, security } = await PAGES[name];
    security(request, response, () => {
      // The browser keeps it, and asks each time whether it has changed.
      this.send(html, FILES['index.html']![1], 'no-cache', response);
    });
  }

  @Get(':version/:name')
  async file(
    @Param('version') asked: string,
    @Param('name') name: string,
    @Res() response: Response,
  ) {
    if (!Object.hasOwn(FILES, name)) throw new NotFoundException();
    const [file, type] = FILES[name]!;
    let packed = ready.get(name);
    if (!packed) ready.set(name, (packed = readFile(file).then(pack)));
    // While a new version starts, someone can ask for a file of the other one.
    const keep = asked === (await version) ? 'public, max-age=31536000, immutable' : 'no-store';
    this.send(await packed, type, keep, response);
  }

  private send(packed: Buffer, type: string, keep: string, response: Response) {
    response.set({ 'Content-Type': type, 'Content-Encoding': 'gzip', 'Cache-Control': keep });
    response.send(packed);
  }
}
