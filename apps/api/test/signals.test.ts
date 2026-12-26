import { Samples, type Sample } from '@bodystream/live';
import { expect, test } from 'vitest';
import { Reader } from '../browser/signals.js';

const NOW = 1_766_600_000_000;
const G = 4_096;

function read(streams: Record<string, Sample[]>, crown: 'hand' | 'elbow' = 'hand') {
  const samples = new Samples();
  samples.add({ watch: 'w', sentAt: NOW, clock: 0, streams }, NOW);
  return new Reader(() => crown).read(samples, NOW);
}
const every = (millis: number, count: number, values: (i: number) => number[]): Sample[] =>
  Array.from({ length: count }, (_, i) => [NOW - (count - 1 - i) * millis, ...values(i)]);

test('a missing sensor stays missing', () => {
  const { signals, values } = read({ light: [[NOW, 120]] });
  expect(signals).toEqual({
    beats: [],
    wave: null,
    skin: null,
    movement: null,
    lift: null,
    light: 120,
  });
  expect(values).toMatchObject({
    bpm: null,
    skin: null,
    movement: null,
    forearm: null,
    light: 120,
  });
});

test('a pulse counts only if the watch calls it good', () => {
  expect(read({ heart_rate: [[NOW, 61, 1]] }).values.bpm).toBe(61);
  expect(read({ heart_rate: [[NOW, 84, -3]] }).values.bpm).toBeNull();
});

test("reads the forearm's tilt from the pull of the earth", () => {
  const hanging = every(40, 30, () => [-G, 0, 0]);
  expect(read({ accelerometer: hanging }).values).toMatchObject({ forearm: -90, movement: 0 });
  expect(read({ accelerometer: hanging }, 'elbow').values.forearm).toBe(90);
  expect(read({ accelerometer: every(40, 30, () => [0, 0, G]) }).values.forearm).toBe(0);
  // One value every few seconds, as from an older watch app.
  expect(read({ accelerometer: [[NOW, G / 2, 0, (G * Math.sqrt(3)) / 2]] }).values.forearm).toBe(
    30,
  );
});

test('beats when the watch says so, and at the measured rate when it says nothing', () => {
  const samples = new Samples();
  const reader = new Reader(() => 'hand');
  const beats: Sample[] = [2_000, 1_000, 0, 0].map((ago) => [NOW - ago, 1_000, 0]);
  samples.add(
    { watch: 'w', sentAt: NOW, clock: 0, streams: { beats, heart_rate: [[NOW, 60, 1]] } },
    NOW,
  );
  const ages = reader.read(samples, NOW + 2_100).signals.beats;
  // Two of them have the same time, as when the screen is off.
  expect(ages).toHaveLength(3);
  expect(ages[1]! - ages[0]!).toBeCloseTo(1, 3);

  const quiet = new Samples();
  quiet.add({ watch: 'w', sentAt: NOW, clock: 0, streams: { heart_rate: [[NOW, 60, 1]] } }, NOW);
  const steady = new Reader(() => 'hand');
  steady.read(quiet, NOW);
  expect(steady.read(quiet, NOW + 1_250).signals.beats[0]).toBeCloseTo(0.25, 3);
});
