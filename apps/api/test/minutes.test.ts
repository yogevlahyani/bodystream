import { encodeBlock } from '@bodystream/blocks';
import { describe, expect, test } from 'vitest';
import { stepsPerMinute, Timeline } from '../src/averages.service.js';
import { type Metric, type MinuteRow, summarize } from '../src/minutes.js';

const START = Date.UTC(2026, 0, 5, 12);
const MINUTE = START / 60_000;
const NO_INT = -2147483648;

type Column = [string, 'i64' | 'i32' | 'f32'];
const stream = (name: string, columns: Record<string, ['i32' | 'f32', number[]]>, t: number[]) => ({
  name,
  columns: [['t', 'i64'], ...Object.entries(columns).map(([n, [type]]) => [n, type])] as Column[],
  data: { t, ...Object.fromEntries(Object.entries(columns).map(([n, [, v]]) => [n, v])) },
});
const every = (ms: number, count: number, from = START) =>
  Array.from({ length: count }, (_, i) => from + i * ms);
const timeline = (metric: Metric, rows: MinuteRow[]) =>
  new Timeline(new Map([[metric, new Map(rows.map((r) => [r[0], r]))]]), new Map(), 0);

describe('one block', () => {
  test('heart rate leaves out what the sensor calls bad, and knows how much is missing', () => {
    // 30 good seconds, 10 bad ones, then nothing.
    const t = every(1_000, 40);
    const bpm = t.map((_, i) => (i < 30 ? 60 + (i % 2) * 20 : i % 2 ? 200 : NO_INT));
    const status = t.map((_, i) => (i < 30 ? 1 : -3));
    const block = encodeBlock([
      stream('heart_rate', { bpm: ['i32', bpm], status: ['i32', status] }, t),
    ]);
    const { heart_rate } = summarize(block);
    expect(heart_rate).toEqual([[MINUTE, 0b111111, 40, 30, 2100, 60, 80, 0]]);
    expect(
      timeline('heart_rate', heart_rate!).summarize('heart_rate', START, START + 120_000),
    ).toEqual({ average: 70, min: 60, max: 80, coverage: 0.25 });
  });

  test('movement is nothing for a still wrist, whichever way it points', () => {
    const t = every(40, 1500);
    const still = (x: number, z: number) =>
      stream(
        'accelerometer',
        { x: ['i32', t.map(() => x)], y: ['i32', t.map(() => 0)], z: ['i32', t.map(() => z)] },
        t,
      );
    for (const block of [still(4096, 0), still(0, -4096)]) {
      const rows = summarize(encodeBlock([block])).movement!;
      const { average, coverage } = timeline('movement', rows).summarize(
        'movement',
        START,
        START + 60_000,
      );
      expect(average).toBeCloseTo(0, 0);
      expect(coverage).toBe(1);
    }
    const shaken = t.map((_, i) => (i % 2 ? 4506 : 3686));
    const zero = t.map(() => 0);
    const block = stream(
      'accelerometer',
      { x: ['i32', shaken], y: ['i32', zero], z: ['i32', zero] },
      t,
    );
    const rows = summarize(encodeBlock([block])).movement!;
    // A tenth of the pull of the earth, up and down.
    expect(
      timeline('movement', rows).summarize('movement', START, START + 60_000).average,
    ).toBeCloseTo(100, 0);
  });

  test('heart rate variability lays out a batch that came with one time, and skips missed beats', () => {
    // Beats of 1000 and 1040 ms in turn: every difference is 40.
    const intervals = Array.from({ length: 50 }, (_, i) => (i % 2 ? 1040 : 1000));
    const read = (list: number[], status = list.map(() => 0)) =>
      summarize(
        encodeBlock([
          stream(
            'beats',
            { interval_ms: ['i32', list], status: ['i32', status] },
            list.map(() => START),
          ),
        ]),
      ).heart_rate_variability!;
    const ask = (rows: MinuteRow[]) =>
      timeline('heart_rate_variability', rows).summarize(
        'heart_rate_variability',
        START,
        START + 60_000,
      );
    expect(ask(read(intervals))).toMatchObject({ average: 40, coverage: expect.closeTo(0.92, 1) });
    // One beat was missed, and one is marked bad.
    const holes = intervals.map((ms, i) => (i === 10 ? 2000 : ms));
    expect(
      ask(
        read(
          holes,
          holes.map((_, i) => (i === 30 ? -1 : 0)),
        ),
      ).average,
    ).toBe(40);
    expect(ask(read(intervals.slice(0, 10))).average).toBeNull();
  });

  test('streams it does not know, or that miss a column, are left out', () => {
    const t = every(1_000, 3);
    const block = encodeBlock([
      stream('co2', { ppm: ['f32', [1, 2, 3]] }, t),
      stream('heart_rate', { bpm: ['i32', [60, 60, 60]] }, t),
    ]);
    expect(summarize(block)).toEqual({ heart_rate: [[MINUTE, 0, 3, 0, 0, 0, 0, 0]] });
  });
});

test('steps are what the counter grew by, also over a gap and a restart', () => {
  const at = (minute: number, min: number, max: number): [number, MinuteRow] => [
    minute,
    [minute, 1, 2, 2, 0, min, max, 0],
  ];
  const readings = new Map([at(12, 150, 150), at(10, 100, 110), at(11, 120, 130), at(20, 5, 9)]);
  expect([...stepsPerMinute(readings)]).toEqual([
    [10, 10],
    [11, 20],
    [12, 20],
    [20, 9],
  ]);
});
