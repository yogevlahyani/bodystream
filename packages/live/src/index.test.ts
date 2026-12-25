import { expect, test } from 'vitest';
import { type LiveMessage, type Read, type Sample, Samples } from './index.js';

const first: Read = ([, value]) => value ?? null;
const START = 1_766_600_000_000;
/** The watch's clock runs 300 ms behind the server's, the phone's 100 ms behind. */
const WATCH = -300;
const PHONE = -100;

/** 25 samples a second, handed over every [every] ms, and [way] ms on the way. The value is the time. */
function play(samples: Samples, every: number, way: (i: number) => number, seconds: number) {
  const pieces: { at: number; message: LiveMessage }[] = [];
  for (let sent = every; sent <= seconds * 1_000; sent += every) {
    const ppg: Sample[] = [];
    for (let t = sent - every; t < sent; t += 40) ppg.push([START + t + WATCH, t]);
    const message = { watch: 'w', sentAt: START + sent + WATCH, clock: -WATCH, streams: { ppg } };
    pieces.push({ at: START + sent + way(pieces.length) + PHONE, message });
  }
  const shown: number[] = [];
  let next = 0;
  for (let now = START + PHONE; now < pieces.at(-1)!.at; now += 50) {
    while (pieces[next] && pieces[next]!.at <= now)
      samples.add(pieces[next]!.message, pieces[next++]!.at);
    const value = samples.value('ppg', first, now);
    if (value !== null) shown.push(value);
  }
  return shown;
}

test('moves evenly although the pieces arrive unevenly', () => {
  const shown = play(new Samples(), 480, (i) => [80, 200, 120][i % 3]!, 20);
  const settled = shown.slice(200);
  const steps = settled.slice(1).map((value, i) => value - settled[i]!);
  expect(steps.length).toBeGreaterThan(100);
  expect(Math.min(...steps)).toBeGreaterThanOrEqual(44.9);
  expect(Math.max(...steps)).toBeLessThanOrEqual(55.1);
});

test('measures the real delay, although the three clocks differ', () => {
  const samples = new Samples();
  play(samples, 400, () => 150, 20);
  const { delay, onTheWay, perSecond } = samples.measured('ppg', -PHONE)!;
  // A sample waits up to 440 ms for the next piece, and that takes 150 ms.
  expect(delay).toBeGreaterThan(550);
  expect(delay).toBeLessThan(600);
  expect(onTheWay).toBeCloseTo(150);
  expect(perSecond).toBeCloseTo(25);
});

test('goes on after a pause, and shows nothing during it', () => {
  const samples = new Samples();
  play(samples, 400, () => 100, 10);
  const later = START + 40_000;
  expect(samples.value('ppg', first, later)).toBeNull();
  const ppg: Sample[] = [
    [later - 400, 1],
    [later - 360, 2],
  ];
  samples.add({ watch: 'w', sentAt: later - 300, clock: null, streams: { ppg } }, later);
  expect(samples.newest(later + 100)).toEqual({ ppg: [2] });
  expect(samples.line('ppg', first, 40, 2, later + 40).every((v) => v !== null)).toBe(true);
});

test('has nothing for a stream that never came, and keeps gaps as gaps', () => {
  const samples = new Samples();
  expect(samples.line('ppg', first, 1_000, 5)).toEqual([]);
  expect(samples.value('ppg', first)).toBeNull();
  expect(samples.measured('ppg', 0)).toBeNull();
  const ppg: Sample[] = [
    [START, 1],
    [START + 40, null],
    [START + 80, 3],
  ];
  samples.add({ watch: 'w', sentAt: START + 80, clock: 0, streams: { ppg } }, START + 80);
  expect(samples.line('ppg', first, 80, 3, START + 160)).toEqual([null, null, 3]);
});

test('streams that belong together can show the same moment', () => {
  const samples = new Samples();
  const ppg: Sample[] = Array.from({ length: 50 }, (_, i) => [START + i * 40, i]);
  const beats: Sample[] = [
    [START + 500, 800],
    [START + 1_300, 800],
  ];
  samples.add(
    { watch: 'w', sentAt: START + 2_000, clock: 0, streams: { ppg, beats } },
    START + 2_000,
  );
  const now = START + 3_500;
  // The wave is 2 s behind and the beats 1.5 s.
  const moment = samples.moment(['ppg', 'beats', 'none'], now);
  expect(moment).toBe(START + 1_500);
  expect(samples.ages('beats', moment!)).toEqual([200, 1_000]);
  expect(samples.line('ppg', first, 0, 1, now, START + 400)).toEqual([10]);
  expect(samples.moment(['none'], now)).toBeNull();
});
