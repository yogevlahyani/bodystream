import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';

/** The command that starts Chrome or Chromium. CI has one. */
export const chrome = process.env['CHROME'];

export const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

/** Steers a real browser through its debugging port. */
export async function openBrowser(command: string) {
  const profile = await mkdtemp(join(tmpdir(), 'chrome-'));
  const child = spawn(command, [
    '--headless=new',
    '--no-sandbox',
    // Draws 3D without a graphics card.
    '--enable-unsafe-swiftshader',
    '--window-size=390,844',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    'about:blank',
  ]);
  const port = await new Promise<string>((resolve, reject) => {
    child.once('error', reject);
    child.stderr.on('data', (text) => {
      const found = /ws:\/\/127\.0\.0\.1:(\d+)/.exec(String(text));
      if (found) resolve(found[1]!);
    });
  });
  const tabs = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as {
    type: string;
    webSocketDebuggerUrl: string;
  }[];
  const socket = new WebSocket(tabs.find((t) => t.type === 'page')!.webSocketDebuggerUrl);
  await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));
  let id = 0;
  const send = (method: string, params: object = {}) =>
    new Promise<Record<string, unknown>>((resolve) => {
      const mine = ++id;
      const listen = ({ data }: MessageEvent) => {
        const message = JSON.parse(String(data));
        if (message.id !== mine) return;
        socket.removeEventListener('message', listen);
        resolve(message.result ?? {});
      };
      socket.addEventListener('message', listen);
      socket.send(JSON.stringify({ id: mine, method, params }));
    });
  const run = async (expression: string) => {
    const { result } = (await send('Runtime.evaluate', { expression })) as {
      result?: { value?: unknown };
    };
    return result?.value;
  };
  return {
    open: (url: string) => send('Page.navigate', { url }),
    /** Runs in every page before its own scripts. */
    before: async (source: string) => {
      await send('Page.enable');
      await send('Page.addScriptToEvaluateOnNewDocument', { source });
    },
    run,
    /** As a person does it, which a page needs before it may play sound. */
    press: (id: string) =>
      send('Runtime.evaluate', {
        expression: `document.getElementById('${id}').click()`,
        userGesture: true,
      }),
    /** One finger, from one place on the page to another. */
    drag: async (from: [number, number], to: [number, number]) => {
      const touch = (type: string, touchPoints: object[]) =>
        send('Input.dispatchTouchEvent', { type, touchPoints });
      const at = (part: number) => ({
        x: from[0] + (to[0] - from[0]) * part,
        y: from[1] + (to[1] - from[1]) * part,
      });
      await touch('touchStart', [at(0)]);
      for (let i = 1; i <= 8; i++) await touch('touchMove', [at(i / 8)]);
      await touch('touchEnd', []);
    },
    until: (expression: string) =>
      expect.poll(() => run(expression), { timeout: 20_000 }).toBeTruthy(),
    close: async () => {
      socket.close();
      const gone = new Promise((resolve) => child.once('exit', resolve));
      child.kill();
      await gone;
      await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}
