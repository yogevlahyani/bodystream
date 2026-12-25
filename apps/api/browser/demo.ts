import type { LiveMessage } from '@bodystream/live';
import type { Sets } from './muscles.js';
import type { Shape } from './source.js';

/** An invented person, for `/body?demo` and the tests. */
export const DEMO_SHAPE: Shape = {
  gender: 'male',
  height: 178,
  weight: 76,
  bodyFat: null,
  age: 30,
  wrist: 'left',
  crown: 'hand',
};

export const DEMO_SETS: Sets = {
  chest: 10,
  lats: 8,
  quadriceps: 8,
  shoulders: 6,
  glutes: 5,
  triceps: 4,
  calves: 3,
};

/** Milliseconds between two samples. */
const STEP = 40;

/** Made-up samples, in the same form as the watch's. The movement is from recordings of a person. */
export async function demo(take: (message: LiveMessage, breathing: number) => void) {
  const moves = (await (await fetch('sample.json')).json()) as number[][];
  const start = Math.ceil(Date.now() / STEP) * STEP - 1_000;
  let from = start;
  let nextBeat = from;
  const send = () => {
    const to = Date.now();
    const streams: Record<string, [number, ...number[]][]> = {
      beats: [],
      ppg: [],
      accelerometer: [],
      gyroscope: [],
    };
    for (; nextBeat <= to; nextBeat += 60_000 / 64 + 40 * Math.sin(nextBeat / 1_600))
      streams['beats']!.push([nextBeat, 937, 0]);
    for (let t = Math.ceil(from / STEP) * STEP; t < to; t += STEP) {
      const beat = ((t % 937) / 937) * Math.PI * 2;
      streams['ppg']!.push([
        t,
        2_000_000 + 900 * Math.sin(beat) + 350 * Math.sin(2 * beat + 0.8),
        0,
        0,
      ]);
      const [x, y, z, ...turning] = moves[((t - start) / STEP) % moves.length]!;
      streams['accelerometer']!.push([t, x!, y!, z!]);
      streams['gyroscope']!.push([t, ...turning.map((v) => v / 1_000)]);
    }
    streams['heart_rate'] = [[to, Math.round(64 + 2 * Math.sin(to / 5_000)), 1]];
    streams['skin_temperature'] = [[to, 33.4 + 0.2 * Math.sin(to / 9_000), 29, 0]];
    streams['light'] = [[to, 320 + 40 * Math.sin(to / 4_000)]];
    streams['pressure'] = [[to, 1_011]];
    from = to;
    take({ watch: 'demo', sentAt: to, clock: 0, streams }, 12);
  };
  send();
  setInterval(send, 200);
}
