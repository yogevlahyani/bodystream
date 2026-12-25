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

/** Made-up samples, in the same form as the watch's. */
export function demo(take: (message: LiveMessage, breathing: number) => void) {
  let from = Date.now() - 1_000;
  let nextBeat = from;
  const send = () => {
    const to = Date.now();
    const streams: Record<string, [number, ...number[]][]> = {
      beats: [],
      ppg: [],
      accelerometer: [],
    };
    for (; nextBeat <= to; nextBeat += 60_000 / 64 + 40 * Math.sin(nextBeat / 1_600))
      streams['beats']!.push([nextBeat, 937, 0]);
    for (let t = Math.ceil(from / 40) * 40; t < to; t += 40) {
      const beat = ((t % 937) / 937) * Math.PI * 2;
      streams['ppg']!.push([
        t,
        2_000_000 + 900 * Math.sin(beat) + 350 * Math.sin(2 * beat + 0.8),
        0,
        0,
      ]);
      // The arm hangs, and now and then it comes up to look at the watch.
      const up = Math.min(1, Math.max(0, 3 * Math.sin(t / 2_600) - 1.4));
      const angle = -1.25 + up * 1.7;
      const shake = 60 * Math.sin(t / 70) * (up > 0 && up < 1 ? 6 : 1);
      streams['accelerometer']!.push([
        t,
        4_096 * Math.sin(angle) + shake,
        900,
        4_096 * Math.cos(angle),
      ]);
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
