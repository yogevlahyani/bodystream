import { expect, test } from 'vitest';
import { breathing, LiveBreathing, SLOT } from './index.js';

const START = 1_766_600_000_000;
const STATUS = 0;

/** The same numbers every time. */
function noise(seed: number) {
  let state = seed;
  return () => {
    state = (state * 16_807) % 2_147_483_647;
    return (state / 2_147_483_647 - 0.5) * 2;
  };
}

/** A made-up arm that somebody breathes on, 25 samples a second. */
function wrist(
  seconds: number,
  {
    rate = 14,
    heart = 58,
    moves = () => 0,
    worn = true,
  }: { rate?: number; heart?: number; moves?: (second: number) => number; worn?: boolean } = {},
) {
  const random = noise(7);
  const count = seconds * 25;
  const t = Array.from({ length: count }, (_, i) => START + i * 40);
  const breath = (i: number) => Math.sin((2 * Math.PI * rate * i) / 25 / 60);
  let pulse = 0;
  const green = t.map((_, i) => {
    // Breathing in makes the heart a little faster, and the pulse a little weaker.
    pulse += (heart * (1 + 0.05 * breath(i))) / 60 / 25;
    const wave = Math.max(0, Math.sin(2 * Math.PI * pulse)) ** 2;
    return worn
      ? 2_000_000 + 4_000 * (1 - 0.15 * breath(i)) * wave + 500 * breath(i) + 60 * random()
      : 30_000 + 60 * random();
  });
  const swing = (i: number) => moves(i / 25) * Math.sin(i / 3);
  return {
    light: { t, green },
    motion: {
      t,
      x: t.map((_, i) => 600 + 1.5 * breath(i) + swing(i) + random()),
      y: t.map((_, i) => 100 + 0.5 * breath(i) + random()),
      z: t.map((_, i) => 790 - breath(i) + random()),
    },
  };
}

const ratesOf = ({ light, motion }: ReturnType<typeof wrist>) =>
  breathing(light, motion).map(({ rate }) => rate);

test('finds the rate of a still arm, for every five seconds', () => {
  for (const rate of [9, 14, 21, 28]) {
    const { light, motion } = wrist(300, { rate });
    const answers = breathing(light, motion);
    expect(answers).toHaveLength(60);
    expect(answers[1]!.t - answers[0]!.t).toBe(SLOT);
    expect(answers[0]!.t % SLOT).toBe(0);
    for (const answer of answers) {
      expect(answer.rate).not.toBeNull();
      expect(Math.abs(answer.rate! - rate)).toBeLessThan(1);
    }
  }
});

test('says nothing while the arm moves, and goes on after it', () => {
  // From 2:00 to 3:00, as strong as eating.
  const rates = ratesOf(wrist(300, { moves: (s) => (s >= 120 && s < 180 ? 60 : 0) }));
  expect(rates.slice(0, 18)).not.toContain(null);
  expect(rates.slice(24, 36)).toEqual(Array(12).fill(null));
  expect(rates.slice(42)).not.toContain(null);
});

test('says nothing off the wrist, for a slow swing, or for less than a minute', () => {
  expect(ratesOf(wrist(300, { worn: false })).filter((rate) => rate !== null)).toEqual([]);
  expect(ratesOf(wrist(300, { rate: 5 })).filter((rate) => rate !== null)).toEqual([]);
  expect(ratesOf(wrist(50)).filter((rate) => rate !== null)).toEqual([]);
  const { light, motion } = wrist(100);
  // The clock was a year off, and then set.
  const jump = light.t.map((t, i) => (i < 50 ? t - 365 * 86_400_000 : t));
  expect(breathing({ t: jump, green: light.green }, motion)).toEqual([]);
  expect(breathing({ t: [], green: [] }, { t: [], x: [], y: [], z: [] })).toEqual([]);
});

test('a gap stays a gap, and one missing sample does not matter', () => {
  const { light, motion } = wrist(300);
  const holed = {
    t: light.t.filter((t) => t < START + 140_000 || t >= START + 150_000),
    green: light.green.filter((_, i) => i < 3_500 || i >= 3_750),
  };
  const rates = ratesOf({ light: holed, motion });
  expect(rates.slice(0, 20)).not.toContain(null);
  expect(rates.slice(27, 31)).toEqual(Array(4).fill(null));
  expect(rates.slice(40)).not.toContain(null);
  const marked = light.green.map((value, i) => (i % 50 === 0 ? NaN : value));
  expect(ratesOf({ light: { t: light.t, green: marked }, motion })).not.toContain(null);
});

test('live: an answer after a good minute, and none as soon as the arm moves', () => {
  const { light, motion } = wrist(120, { moves: (s) => (s >= 100 ? 60 : 0) });
  const live = new LiveBreathing();
  const at: Record<number, number | null> = {};
  // Every quarter second a piece, as the watch sends them.
  for (let i = 0; i < light.t.length; i += 6) {
    const part = light.t.slice(i, i + 6);
    live.add({
      streams: {
        ppg: part.map((t, k) => [t, light.green[i + k]!, STATUS]),
        accelerometer: part.map((t, k) => [
          t,
          ...[motion.x, motion.y, motion.z].map((axis) => axis[i + k]! * 4.096),
        ]),
      },
    });
    at[Math.floor(i / 25)] = live.rate;
  }
  expect(at[55]).toBeNull();
  expect(at[75]).toBeCloseTo(14, 0);
  expect(at[95]).toBeCloseTo(14, 0);
  expect(at[110]).toBeNull();
  live.add({ streams: { heart_rate: [[START, 60, 1]] } });
  expect(live.rate).toBeNull();
});
