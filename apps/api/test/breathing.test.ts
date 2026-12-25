import { gzipSync } from 'node:zlib';
import { encodeBlock } from '@bodystream/blocks';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { Timeline } from '../src/averages.service.js';
import { summarize } from '../src/minutes.js';
import { newDevice, newUser, startApp, type TestApp, upload } from './helpers.js';

const MINUTE = 60_000;
const RATE = 16;
/** Whole minutes, two hours ago. */
const START = Math.floor(Date.now() / MINUTE) * MINUTE - 120 * MINUTE;
const NO_INT = -2147483648;

/** Five made-up minutes of a still arm: a pulse, and sixteen breaths a minute that change it. */
function block({ motion = true, bad = false } = {}) {
  const t = Array.from({ length: 5 * 60 * 25 }, (_, i) => START + i * 40);
  const breath = t.map((_, i) => Math.sin((2 * Math.PI * RATE * i) / 25 / 60));
  const pulse = (i: number) => Math.max(0, Math.sin((2 * Math.PI * i) / 25)) ** 2;
  const green = breath.map((b, i) =>
    Math.round(2_000_000 + 600 * b + 4_000 * (1 - 0.15 * b) * pulse(i) + 40 * Math.sin(i * i)),
  );
  return encodeBlock([
    {
      name: 'ppg',
      columns: [
        ['t', 'i64'],
        ['green', 'i32'],
        ['green_status', 'i32'],
      ],
      data: { t, green: bad ? green.map(() => NO_INT) : green, green_status: t.map(() => 0) },
    },
    ...(motion
      ? [
          {
            name: 'accelerometer',
            columns: [
              ['t', 'i64'],
              ['x', 'i32'],
              ['y', 'i32'],
              ['z', 'i32'],
            ] as ['t' | 'x' | 'y' | 'z', 'i64' | 'i32'][],
            data: {
              t,
              x: breath.map((b) => Math.round(8 * b)),
              y: breath.map((b) => Math.round(-5 * b)),
              z: t.map((_, i) => 4096 + (i % 3)),
            },
          },
        ]
      : []),
  ]);
}

const ask = (bytes: Uint8Array) => {
  const rows = summarize(bytes).breathing_rate!;
  return new Timeline(
    new Map([['breathing_rate', new Map(rows.map((row) => [row[0], row]))]]),
    new Map(),
    0,
  ).summarize('breathing_rate', START, START + 5 * MINUTE);
};

test('reads the breathing from the light signal and the wrist', () => {
  const { average, coverage } = ask(block());
  expect(average).toBeCloseTo(RATE, 0);
  expect(coverage).toBe(1);
});

test('nothing without the light signal, or without knowing whether the arm is still', () => {
  const nothing = { average: null, min: null, max: null, coverage: 0 };
  expect(ask(block({ bad: true }))).toEqual(nothing);
  expect(ask(block({ motion: false }))).toEqual(nothing);
});

let app: TestApp;
beforeAll(async () => {
  app = await startApp();
});
afterAll(() => app.stop());

test('files from before it knew about breathing get it too, and keep the rest meanwhile', async () => {
  const user = await newUser(app, 'ana@example.com');
  const device = await newDevice(app, user);
  await upload(app, device, 0, gzipSync(block())).expect(201);
  const get = async () => {
    const [from, to] = [START, START + 5 * MINUTE].map((at) => new Date(at).toISOString());
    const { body } = await app.http
      .get(`/v1/averages?from=${from}&to=${to}&every=5`)
      .set(user)
      .expect(200);
    return body as { waiting: number; metrics: Record<string, { whole: number[] | null }> };
  };
  expect((await get()).metrics['breathing_rate']!.whole![0]).toBeCloseTo(RATE, 0);

  const read = app.storage.get;
  app.storage.get = () => Promise.reject(new Error('bucket is down'));
  await app.db.execute(sql`update block set minutes = minutes - 'breathing_rate'`);
  const early = await get();
  expect(early.waiting).toBe(1);
  expect(early.metrics['breathing_rate']!.whole).toBeNull();
  expect(early.metrics['movement']!.whole).not.toBeNull();
  await app.averages.fillIn();
  app.storage.get = read;
  await app.averages.fillIn();
  const late = await get();
  expect(late.waiting).toBe(0);
  expect(late.metrics['breathing_rate']!.whole![0]).toBeCloseTo(RATE, 0);
});
