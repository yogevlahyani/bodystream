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
  Redirect,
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
  'pose.bin': [ours('public/body/pose.bin'), DATA],
  'skin.bin': [ours('public/body/skin.bin'), DATA],
  'sample.json': [ours('public/body/sample.json'), 'application/json'],
  ...Object.fromEntries(
    [
      ...['page', 'scene', 'bones', 'shape', 'pose', 'muscles'],
      ...['signals', 'source', 'touch', 'demo'],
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

/** The page's own files, by their version, and where the browser finds what they import by name. */
const page = version.then(async (version) => {
  const at = `/body/${version}/`;
  const imports = JSON.stringify({
    imports: {
      three: `${at}three.module.js`,
      'three/addons/controls/OrbitControls.js': `${at}OrbitControls.js`,
      '@bodystream/live': `${at}live.js`,
      '@bodystream/breathing': `${at}breathing.js`,
    },
  });
  const html = (await readFile(FILES['index.html']![0], 'utf8'))
    .replace('<head>', `<head>\n    <base href="${at}" />`)
    .replace('<script', `<script type="importmap">${imports}</script>\n    <script`);
  const security = helmet.contentSecurityPolicy({
    directives: {
      scriptSrc: ["'self'", `'sha256-${createHash('sha256').update(imports).digest('base64')}'`],
    },
  });
  return { html: await pack(Buffer.from(html)), security };
});
// Whoever asks for the page gets the error.
page.catch(() => undefined);

const pack = (file: Buffer) => promisify(gzip)(file, { level: 9 });

/** Packed once, and then kept. All of them together take about 5 MB. */
const ready = new Map<string, Promise<Buffer>>();

/** The page with the 3D body. In a browser it asks /v1 as the person who is signed in there. */
@Controller('body')
export class BodyPageController {
  /** Where a test of the moving body was. */
  @Get('moving')
  @Redirect('/body/')
  moving() {}

  @Get()
  async page(@Req() request: Request, @Res() response: Response) {
    const [path, query] = request.originalUrl.split('?');
    if (!path!.endsWith('/')) return response.redirect(301, `/body/${query ? `?${query}` : ''}`);
    const { html, security } = await page;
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
