import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { dreams, madeUp } from '../browser/night/demo.js';
import { type Minute, Minutes } from '../browser/night/minutes.js';
import {
  compare,
  counted,
  deal,
  kinds,
  luck,
  NEW,
  type Night,
  nextKind,
} from '../browser/night/plan.js';
import { Player, RULES } from '../browser/night/player.js';
import { features, type Model, Rem } from '../browser/night/rem.js';
import { nightLevel } from '../browser/night/sound.js';

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const model = read('../public/night/rem.json') as Model;
const START = 1_766_600_040_000;

test('looks at the same numbers as the training, and says the same', () => {
  const made = read('./fixtures/night.json') as {
    minutes: (number | null)[][];
    features: Record<string, (number | null)[]>;
    chance: Record<string, number>;
  };
  const minutes = made.minutes.map(([average, min, max, movement], minute): Minute => ({
    minute,
    heart: average == null ? null : { average, min: min!, max: max! },
    movement: movement ?? null,
  }));
  for (const [at, expected] of Object.entries(made.features)) {
    const found = features(minutes.slice(0, Number(at) + 1));
    if (expected.every((value) => value === null)) expect(found).toBeNull();
    else
      expected.forEach((value, i) => {
        if (value === null) expect(found![i]).toBeNaN();
        else expect(found![i]).toBeCloseTo(value, 4);
      });
  }
  const rem = new Rem(model);
  const chances = minutes.map((minute) => rem.add(minute));
  for (const [at, expected] of Object.entries(made.chance))
    expect(chances[Number(at)]).toBeCloseTo(expected, 4);
  expect(chances[41]).toBeNull();
});

test('makes minutes as the server does, and leaves out what the watch itself shook', () => {
  const minutes = new Minutes();
  const from = Math.floor(START / 60_000);
  const start = from * 60_000;
  const message = (at: number, mg: number) => ({
    watch: 'w',
    sentAt: at,
    clock: 0,
    streams: {
      heart_rate: [
        [at, 60 + ((at / 1_000) % 2), 1],
        [at + 1, 0, 1],
        [at + 2, 200, -3],
      ] as [number, number, number][],
      accelerometer: Array.from({ length: 25 }, (_, i): [number, number, number, number] => [
        at + i * 40,
        0,
        0,
        (1_000 + (i % 2 ? mg : -mg)) * 4.09594,
      ]),
    },
  });
  const done: Minute[] = [];
  minutes.leaveOut(start + 30_000, start + 36_000);
  for (let second = 0; second < 130; second++) {
    const shakes = second >= 30 && second < 36;
    done.push(...minutes.add(message(start + second * 1_000, shakes ? 500 : 3)));
  }
  expect(done.map((one) => one.minute)).toEqual([from, from + 1]);
  expect(done[0]!.heart).toMatchObject({ min: 60, max: 61 });
  expect(done[0]!.movement).toBeCloseTo(3, 1);
  expect(minutes.movedAt).toBe(-Infinity);
  minutes.add(message(start + 131_000, 300));
  expect(minutes.movedAt).toBeGreaterThan(start + 130_000);
  // Too little of a minute is no minute.
  const few = new Minutes();
  few.add(message(start, 3));
  expect(few.add(message(start + 70_000, 3))).toEqual([
    { minute: from, heart: null, movement: null },
  ]);
});

test('starts late, needs two minutes, and stops at once when the wrist moves', () => {
  const player = new Player(0);
  for (let at = 1; at < RULES.soundAfter; at++) expect(player.minute(at, 0.9)).toBeNull();
  expect(player.minute(RULES.soundAfter, 0.9)).toBe('start');
  expect(player.moved(152)).toBe('stop');
  expect(player.stirred).toBe(1);
  for (let at = 153; at < 157; at++) expect(player.minute(at, 0.9)).toBeNull();
  expect(player.minute(157, 0.9)).toBe('start');
  expect(player.minute(158, RULES.goOn)).toBeNull();
  expect(player.minute(159, RULES.goOn - 0.01)).toBe('stop');
  expect(player.minute(164, 0.9)).toBeNull();
  expect(player.minute(165, null)).toBeNull();
  expect(player.minute(166, 0.9)).toBeNull();
  expect(player.minute(167, 0.9)).toBe('start');
  expect(player.lost(168)).toBe('stop');
  expect(player.lost(169)).toBeNull();
});

test('never plays longer than allowed', () => {
  const player = new Player(0);
  let on = false;
  let row = 0;
  let longest = 0;
  for (let at = 1; at < 700; at++) {
    const turn = player.minute(at, 0.95);
    if (on) longest = Math.max(longest, ++row);
    if (turn === 'start') [on, row] = [true, 0];
    if (turn === 'stop') on = false;
  }
  expect(longest).toBe(RULES.longest);
  expect(player.played).toBe(RULES.wholeNight);
});

test('finds the dreams of a made-up night', () => {
  const minutes = new Minutes();
  const rem = new Rem(model);
  const first = Math.floor(START / 60_000);
  const start = first * 60_000;
  const player = new Player(first);
  let right = 0;
  let wrong = 0;
  let on = false;
  let moved = -Infinity;
  for (let i = 0; i < 470; i++) {
    const streams = madeUp(i, start);
    for (const minute of minutes.add({ watch: 'w', sentAt: 0, clock: 0, streams })) {
      const dreamt = dreams(minute.minute - first);
      if (on && dreamt) right++;
      else if (on) wrong++;
      const turn = player.minute(minute.minute + 1, rem.add(minute));
      if (turn) on = turn === 'start';
    }
    if (minutes.movedAt > moved && player.moved((moved = minutes.movedAt) / 60_000)) on = false;
  }
  expect(right).toBeGreaterThan(20);
  expect(right / (right + wrong)).toBeGreaterThan(0.7);
});

const night = (kind: Night['kind'], vivid: number | null, lucid: boolean, plays = 3): Night => ({
  startedAt: 0,
  check: false,
  kind,
  plays,
  played: 20,
  stirred: 0,
  known: 300,
  listened: 300,
  battery: [80, 50],
  report: { vivid, lucid, noticed: 'no', text: '' },
});

test('deals every kind equally often, in an order nobody can guess', () => {
  const test = structuredClone(NEW);
  expect(kinds(test)).toEqual(['nothing', 'sound', 'vibration']);
  const dealt = Array.from({ length: 60 }, () => nextKind(test));
  for (const kind of kinds(test)) expect(dealt.filter((one) => one === kind)).toHaveLength(20);
  const orders = new Set(Array.from({ length: 50 }, () => deal(kinds(test)).join()));
  expect(orders.size).toBeGreaterThan(20);
});

test('compares only nights that say something, and says what luck can do', () => {
  const nights = [
    ...Array.from({ length: 20 }, (_, i) => night('nothing', i % 4 ? 3 + (i % 3) : null, false)),
    ...Array.from({ length: 20 }, (_, i) => night('sound', i % 4 ? 7 + (i % 3) : null, i < 9)),
    night('sound', 10, true, 0),
    { ...night('sound', 10, true), report: null },
    { ...night('nothing', 10, true), check: true },
  ];
  const test = { ...structuredClone(NEW), vibration: false, nights };
  expect(counted(test)).toHaveLength(40);
  const [quiet, sound] = compare(test);
  expect(quiet).toMatchObject({ kind: 'nothing', nights: 20, lucid: 0, luck: null });
  expect(sound).toMatchObject({ kind: 'sound', nights: 20, lucid: 9 });
  expect(sound!.luck!.lucid).toBeLessThan(0.01);
  expect(sound!.luck!.vivid).toBeLessThan(0.01);
  expect(luck([1, 2, 3, 4, 5, 6], [2, 1, 4, 3, 6, 5])).toBe(1);
  expect(luck([], [1, 2])).toBe(1);
});

test('the night is 15 dB above barely heard, and never louder than half', () => {
  expect(nightLevel(0.01)).toBeCloseTo(0.0562, 3);
  expect(nightLevel(0.4)).toBe(0.5);
});
