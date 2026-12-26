import type { Read, Samples } from '@bodystream/live';
import type { Worn } from './pose.js';

/** What the watch measured, as it is now. Anything it didn't measure is null. */
export interface Signals {
  /** Seconds since the last heartbeats, newest first. */
  beats: number[];
  /** -1 to 1, the wave of the light signal. */
  wave: number | null;
  /** °C at the wrist. */
  skin: number | null;
  /** How much the wrist moves, in g, without the pull of the earth. */
  movement: number | null;
  /** How far the forearm points up, in radians. Straight down is -π/2. */
  lift: number | null;
  /** Lux around the watch. */
  light: number | null;
}

/** Samsung counts 4,096 for the pull of the earth. */
const PULL = 4_096;
/** Without a new beat for this long, the heart goes on at the measured rate. */
const BEAT_IS_OLD = 2_500;
/** Milliseconds. */
const SHORTEST_BEAT = 250;

const green: Read = ([, value]) => value ?? null;
const axis =
  (i: 1 | 2 | 3): Read =>
  (sample) =>
    sample[i] ?? null;
const force: Read = ([, x, y, z]) =>
  x == null || y == null || z == null ? null : Math.hypot(x, y, z) / PULL;

const known = (line: (number | null)[]) => line.filter((value) => value !== null);
const mean = (line: number[]) => line.reduce((a, b) => a + b, 0) / line.length;

export interface Values {
  bpm: number | null;
  skin: number | null;
  movement: number | null;
  /** Degrees above level. */
  forearm: number | null;
  rotation: number | null;
  light: number | null;
  pressure: number | null;
}

/** Turns the samples of one watch into what the body shows. Never makes up a value. */
export class Reader {
  private phase = 0;
  private drawnAt = 0;

  /** Asks which way the watch is worn. */
  constructor(private readonly crown: () => Worn['crown']) {}

  read(
    samples: Samples,
    now: number,
  ): { signals: Signals; values: Values; wave: (number | null)[] } {
    const newest = samples.newest(now);
    const [pulse, status] = newest['heart_rate'] ?? [];
    // 1 is a good reading. On the charger, for example, the watch still says some number.
    const bpm = (status === 1 && pulse) || null;
    const skin = newest['skin_temperature']?.[0] || null;
    const light = newest['light']?.[0] ?? null;

    // The heart and the wave show the same moment.
    const moment = samples.moment(['ppg', 'beats'], now);
    const wave = samples.line('ppg', green, 4_000, 160, now, moment);
    const lately = known(wave);
    const [low, high] = [Math.min(...lately), Math.max(...lately)];
    const last = wave.at(-1) ?? null;

    const forces = known(samples.line('accelerometer', force, 1_000, 25, now));
    const movement =
      forces.length > 1
        ? Math.max(...forces) - Math.min(...forces)
        : newest['accelerometer']
          ? Math.abs(Math.hypot(...newest['accelerometer']) / PULL - 1)
          : null;

    // Which way is down, from the pull of the earth. The crown is on the side where x points.
    const pull = ([1, 2, 3] as const).map((i) => {
      const line = known(samples.line('accelerometer', axis(i), 400, 10, now));
      return line.length > 0 ? mean(line) : (newest['accelerometer']?.[i - 1] ?? 0);
    });
    const size = Math.hypot(...pull);
    const along = (this.crown() === 'hand' ? 1 : -1) * (pull[0] ?? 0);
    // A hard swing drowns the pull of the earth.
    const lift = size > PULL * 0.6 && size < PULL * 1.5 ? Math.asin(along / size) : null;

    const gyroscope = newest['gyroscope'];
    return {
      signals: {
        beats: this.beats(samples, bpm, now, moment),
        wave: last !== null && high > low ? ((last - low) / (high - low)) * 2 - 1 : null,
        skin,
        movement,
        lift,
        light,
      },
      values: {
        bpm,
        skin,
        movement,
        forearm: lift === null ? null : Math.round((lift * 180) / Math.PI),
        rotation: gyroscope ? Math.round((Math.hypot(...gyroscope) * 180) / Math.PI) : null,
        light: light === null ? null : Math.round(light),
        pressure: newest['pressure']?.[0] ? Math.round(newest['pressure'][0]) : null,
      },
      wave,
    };
  }

  /** The watch's own beats if it sends them, else a steady beat at the measured rate. */
  private beats(samples: Samples, bpm: number | null, now: number, moment: number | null) {
    const passed = now - (this.drawnAt || now);
    this.drawnAt = now;
    // With its screen off, the watch gives several beats the same time.
    const real = (moment === null ? [] : samples.ages('beats', moment))
      .filter((age, i, all) => i === 0 || age - all[i - 1]! > SHORTEST_BEAT)
      .slice(0, 6);
    if (real[0] !== undefined && real[0] < BEAT_IS_OLD) {
      this.phase = 0;
      return real.map((age) => age / 1_000);
    }
    if (!bpm) return [];
    this.phase = (this.phase + (passed / 60_000) * bpm) % 1;
    return [0, 1, 2, 3].map((i) => ((this.phase + i) * 60) / bpm);
  }
}
