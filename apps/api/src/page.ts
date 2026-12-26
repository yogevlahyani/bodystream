import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { NotFoundException } from '@nestjs/common';
import type { Request, Response } from 'express';
import helmet from 'helmet';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.bin': 'application/octet-stream',
};

/** Files of this app, by their name. */
export const files = (folder: string, names: string[]) =>
  Object.fromEntries(names.map((name) => [name, new URL(`../${folder}/${name}`, import.meta.url)]));
/** A package's file, as an import finds it. */
export const resolved = (name: string) => new URL(import.meta.resolve(name));

const pack = (file: Buffer) => promisify(gzip)(file, { level: 9 });

/** A page of its own, with everything it loads. Nothing here belongs to a person. */
export class Page {
  /**
   * A part of the address that is new whenever one of the files is. A phone or a network in between
   * may keep files for hours, whatever we tell it, and then a new page would run with old files.
   */
  private readonly version: Promise<string>;
  private readonly html: Promise<{ html: Buffer; security: ReturnType<typeof helmet> }>;
  /** Packed once, and then kept. */
  private readonly ready = new Map<string, Promise<Buffer>>();

  /** [imports] says which of the files the browser gets for what the scripts import by name. */
  constructor(
    private readonly path: string,
    private readonly files: Record<string, URL>,
    imports: Record<string, string>,
  ) {
    this.version = this.hash();
    this.html = this.build(imports);
    // Whoever asks for the page gets the error.
    this.html.catch(() => undefined);
  }

  async index(request: Request, response: Response) {
    const [path, query] = request.originalUrl.split('?');
    if (!path!.endsWith('/'))
      return response.redirect(301, `${this.path}${query ? `?${query}` : ''}`);
    const { html, security } = await this.html;
    security(request, response, () => {
      // The browser keeps it, and asks each time whether it has changed.
      this.send(html, 'index.html', 'no-cache', response);
    });
  }

  async file(asked: string, name: string, response: Response) {
    if (!Object.hasOwn(this.files, name)) throw new NotFoundException();
    let packed = this.ready.get(name);
    if (!packed) this.ready.set(name, (packed = readFile(this.files[name]!).then(pack)));
    // While a new version starts, someone can ask for a file of the other one.
    const current = asked === (await this.version);
    const keep = current ? 'public, max-age=31536000, immutable' : 'no-store';
    this.send(await packed, name, keep, response);
  }

  private async hash() {
    const hash = createHash('sha256');
    for (const file of Object.values(this.files)) hash.update(await readFile(file));
    return hash.digest('hex').slice(0, 16);
  }

  private async build(imports: Record<string, string>) {
    const at = `${this.path}${await this.version}/`;
    const map = JSON.stringify({
      imports: Object.fromEntries(Object.entries(imports).map(([name, file]) => [name, at + file])),
    });
    const html = (await readFile(this.files['index.html']!, 'utf8'))
      .replace('<head>', `<head>\n    <base href="${at}" />`)
      .replace('<script', `<script type="importmap">${map}</script>\n    <script`);
    const allowed = `'sha256-${createHash('sha256').update(map).digest('base64')}'`;
    const security = helmet.contentSecurityPolicy({
      directives: { scriptSrc: ["'self'", allowed] },
    });
    return { html: await pack(Buffer.from(html)), security };
  }

  private send(packed: Buffer, name: string, keep: string, response: Response) {
    response.set({
      'Content-Type': TYPES[extname(name)]!,
      'Content-Encoding': 'gzip',
      'Cache-Control': keep,
    });
    response.send(packed);
  }
}
