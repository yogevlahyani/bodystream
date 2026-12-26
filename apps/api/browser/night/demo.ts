import type { Sample } from '@bodystream/live';
import type { Source } from './watch.js';

const MINUTE = 60_000;
/** A made-up night takes about half a minute. */
const MINUTE_TAKES = 60;

/** Dream sleep comes every hour and a half, and lasts longer each time. */
export const dreams = (minute: number) => {
  const cycle = Math.floor(minute / 90);
  return minute % 90 > 82 - cycle * 7;
};
const noise = (at: number) => {
  const x = Math.sin(at * 12.9898) * 43758.5453;
  return x - Math.floor(x) - 0.5;
};

/** One made-up minute, in the same form as the watch's samples. */
export function madeUp(minute: number, start: number) {
  const dream = dreams(minute);
  const turns = minute % 90 === 40 || minute < 12;
  const pulse = 56 - Math.min(5, minute / 60) + (dream ? 6 + 5 * Math.sin(minute * 1.7) : 0);
  const heart_rate: Sample[] = [];
  const accelerometer: Sample[] = [];
  for (let second = 0; second < 60; second++) {
    const at = start + minute * MINUTE + second * 1_000;
    const wave = (dream ? 4 : 1.5) * Math.sin(second / 7 + minute) + noise(at / 1_000);
    heart_rate.push([at, Math.round(pulse + wave + (turns ? 12 : 0)), 1]);
    for (let i = 0; i < 5; i++) {
      const force = 4_096 + noise(minute * 301 + second * 5 + i) * (turns ? 900 : 14);
      accelerometer.push([at + i * 200, 0, 0, Math.round(force)]);
    }
  }
  return { heart_rate, accelerometer };
}

/** For `/night/?demo`, without a watch or a login. */
export function demo(): Source {
  const start = Math.floor(Date.now() / MINUTE) * MINUTE;
  let minute = 0;
  return {
    now: () => start + minute * MINUTE,
    listen(take) {
      const timer = setInterval(() => {
        const streams = madeUp(minute++, start);
        take({ watch: 'demo', sentAt: start + minute * MINUTE, clock: 0, streams });
      }, MINUTE_TAKES);
      return () => clearInterval(timer);
    },
    ask: () => Promise.resolve({ recording: true, battery: 80, charging: false }),
    vibrate: () => Promise.resolve(true),
  };
}
