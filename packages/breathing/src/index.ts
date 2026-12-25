/**
 * Breathing rate from the light sensor and the accelerometer of a watch, while the arm is still.
 *
 * Breathing shows in six places: the light signal goes up and down with it, each pulse gets stronger
 * and weaker, the time between pulses changes, and the wrist moves a little along three axes. This
 * looks for one rate that these agree on. Where they don't, or the arm moves, there is no answer.
 */

/** Light sensor counts, with NaN for a sample that is no good. Times in milliseconds, in order. */
export interface Light {
  t: readonly number[];
  green: readonly number[];
}

/** Acceleration in milli-g. */
export interface Motion {
  t: readonly number[];
  x: readonly number[];
  y: readonly number[];
  z: readonly number[];
}

/** An answer for every five seconds. */
export const SLOT = 5_000;
/** What it can tell. Slower swings are often waves of blood pressure, and faster ones mostly noise. */
export const SLOWEST = 8;
export const FASTEST = 30;

/** Samples a second that everything is brought to. */
const RATE = 25;
const STEP = 1_000 / RATE;
/** A longer silence is a gap. */
const GAP = 500;
/** Samples a second of what breathing changes. */
const SLOW = 5;
/** Seconds in one look, long enough for four slow breaths. */
const LOOK = 32;
/** So many looks, five seconds apart, make one answer. */
const LOOKS = 7;
/** Milli-g that a still arm may move. */
const STILL = 15;
/** The part of all swings that has to be at the answer's rate. */
const SURE = 0.24;
/** The part of the pulses that has to come evenly. Off the wrist there are none. */
const EVEN = 0.85;

/** Breaths a minute that are compared. */
const RATES = Array.from({ length: 36 }, (_, i) => 5 + i);
/** How far around a rate still belongs to it. */
const NEAR = 1;

const mean = (list: ArrayLike<number>) => {
  let sum = 0;
  for (let i = 0; i < list.length; i++) sum += list[i]!;
  return sum / list.length;
};
const median = (list: ArrayLike<number>) =>
  Float64Array.from(list).sort()[Math.floor(list.length / 2)] ?? NaN;

/** [count] values, evenly spaced from [from] on. In a gap they stand still, and [gone] says so. */
function even(
  t: readonly number[],
  values: readonly number[],
  from: number,
  count: number,
  gone: Uint8Array,
) {
  const out = new Float64Array(count);
  let next = 0;
  let before = -1;
  for (let i = 0; i < count; i++) {
    const at = from + i * STEP;
    for (; next < t.length && t[next]! <= at; next++)
      if (Number.isFinite(values[next])) before = next;
    let after = next;
    while (after < t.length && !Number.isFinite(values[after]) && t[after]! - at < GAP) after++;
    const a = before >= 0 ? values[before]! : undefined;
    const b = after < t.length && Number.isFinite(values[after]) ? values[after]! : undefined;
    if (a !== undefined && b !== undefined && t[after]! - t[before]! <= GAP) {
      const way = t[after]! - t[before]!;
      out[i] = way > 0 ? a + ((b - a) * (at - t[before]!)) / way : a;
    } else {
      out[i] = i > 0 ? out[i - 1]! : (b ?? 0);
      if (a === undefined || at - t[before]! > 2 * STEP) gone[i] = 1;
    }
  }
  return out;
}

/** The mean of the [width] values around each one. */
function smooth(values: Float64Array, width: number) {
  const half = width >> 1;
  const sums = new Float64Array(values.length + 1);
  // Counted from the first value, or large raw counts would eat the digits.
  const zero = values[0] ?? 0;
  for (let i = 0; i < values.length; i++) sums[i + 1] = sums[i]! + values[i]! - zero;
  return values.map((_, i) => {
    const a = Math.max(0, i - half);
    const b = Math.min(values.length, i + half + 1);
    return (sums[b]! - sums[a]!) / (b - a) + zero;
  });
}

/** Five times slower. */
function slow(values: Float64Array) {
  const by = RATE / SLOW;
  return Float64Array.from({ length: Math.floor(values.length / by) }, (_, i) =>
    mean(values.subarray(i * by, (i + 1) * by)),
  );
}

interface Pulse {
  /** In samples. */
  at: number;
  height: number;
}

function pulses(light: Float64Array) {
  const slower = smooth(light, 25);
  const wave = smooth(light, 5).map((value, i) => value - slower[i]!);
  const tops: Pulse[] = [];
  for (let i = 1; i < wave.length - 1; i++) {
    const [a, b, c] = [wave[i - 1]!, wave[i]!, wave[i + 1]!];
    if (b <= 0 || b < a || b <= c) continue;
    const top = { at: i + (a - c) / (2 * (a - 2 * b + c)), height: b };
    const last = tops.at(-1);
    // Faster than 170 a minute is the second bump of the same pulse.
    if (!last || top.at - last.at >= 0.35 * RATE) tops.push(top);
    else if (top.height > last.height) tops[tops.length - 1] = top;
  }
  const real = tops.filter(
    ({ height }, i) =>
      height > 0.4 * median(tops.slice(Math.max(0, i - 5), i + 6).map((top) => top.height)),
  );
  return { wave, tops: real };
}

/** A line through points, read [SLOW] times a second. */
function through(at: number[], values: number[], count: number) {
  const out = new Float64Array(count);
  let next = 0;
  for (let i = 0; i < count; i++) {
    const now = (i * RATE) / SLOW;
    while (next < at.length && at[next]! < now) next++;
    const [a, b] = [Math.max(0, next - 1), Math.min(at.length - 1, next)];
    const way = at[b]! - at[a]!;
    out[i] = values[a]! + (way > 0 ? ((values[b]! - values[a]!) * (now - at[a]!)) / way : 0);
  }
  return out;
}

/** Without what is slower than breathing, and with jumps cut off. */
function steady(values: Float64Array) {
  const drift = smooth(values, 5 * SLOW + 1);
  const swing = values.map((value, i) => value - drift[i]!);
  const limit = 4 * 1.4826 * median(swing.map(Math.abs));
  return swing.map((value) => Math.max(-limit, Math.min(limit, value)));
}

const N = LOOK * SLOW;
/** Fades each look in and out. */
const HANN = Float64Array.from(
  { length: N },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N),
);
const WAVES = RATES.map((rate) => {
  const turn = (2 * Math.PI * rate) / 60 / SLOW;
  return {
    cos: HANN.map((fade, i) => fade * Math.cos(turn * i)),
    sin: HANN.map((fade, i) => fade * Math.sin(turn * i)),
  };
});

/** How strongly each rate swings, as parts of one. Fast rates count more, as slow drifts are larger. */
function strengths(values: Float64Array) {
  const middle = mean(values);
  let sum = 0;
  const all = WAVES.map(({ cos, sin }, k) => {
    let [a, b] = [0, 0];
    for (let i = 0; i < N; i++) {
      const value = values[i]! - middle;
      a += value * cos[i]!;
      b += value * sin[i]!;
    }
    const strength = (a * a + b * b) * RATES[k]!;
    sum += strength;
    return strength;
  });
  return sum > 0 ? all.map((value) => value / sum) : all;
}

/** The strongest rate, and the part of all swings around it. */
function strongest(all: number[]) {
  let top = 0;
  for (let k = 1; k < all.length; k++) if (all[k]! > all[top]!) top = k;
  let [part, sum] = [0, 0];
  for (let k = 0; k < all.length; k++) {
    sum += all[k]!;
    if (Math.abs(k - top) <= NEAR) part += all[k]!;
  }
  return { top, part: sum > 0 ? part / sum : 0 };
}

/** One look: how strong each rate is in all six together, or null if it can't be used. */
type Look = number[] | null;

function looksAt(light: Light, motion: Motion, from: number, count: number): Look[] {
  const gone = new Uint8Array(count);
  const green = even(light.t, light.green, from, count, gone);
  const axes = [motion.x, motion.y, motion.z].map((axis) =>
    even(motion.t, axis, from, count, gone),
  );
  const force = green.map((_, i) => Math.hypot(axes[0]![i]!, axes[1]![i]!, axes[2]![i]!));
  const { wave, tops } = pulses(green);
  if (tops.length < 8) return [];
  const between = tops.slice(1).map((top, i) => top.at - tops[i]!.at);
  const heights = tops.slice(1).map((top, i) => {
    let low = 0;
    for (let k = Math.ceil(tops[i]!.at); k < top.at; k++) low = Math.min(low, wave[k]!);
    return top.height - low;
  });
  const ends = tops.slice(1).map(({ at }) => at);
  const slowCount = Math.floor((count * SLOW) / RATE);
  const places = [
    slow(green),
    through(ends, heights, slowCount),
    through(ends, between, slowCount),
    ...axes.map(slow),
  ].map(steady);

  const hop = (SLOT / 1_000) * RATE;
  const size = LOOK * RATE;
  return Array.from({ length: Math.floor((count - size) / hop) + 1 }, (_, i) => {
    const start = i * hop;
    if (gone.subarray(start, start + size).includes(1)) return null;
    const part = force.subarray(start, start + size);
    const middle = mean(part);
    if (Math.sqrt(mean(part.map((value) => (value - middle) ** 2))) >= STILL) return null;
    const near = between.filter((_, k) => ends[k]! >= start && ends[k]! < start + size);
    const usual = median(near);
    const evenly = near.filter((gap) => Math.abs(gap - usual) <= usual / 4).length;
    if (near.length < LOOK / 2 || evenly < EVEN * near.length) return null;
    const at = (start * SLOW) / RATE;
    const sum = new Array<number>(RATES.length).fill(0);
    for (const place of places) {
      const all = strengths(place.subarray(at, at + N));
      // A place with one clear rate says more than one with many.
      const { part } = strongest(all);
      for (let k = 0; k < all.length; k++) sum[k]! += all[k]! * part;
    }
    return sum;
  });
}

/** The answer of a few looks one after another, or null if they don't have a clear one. */
function answer(looks: Look[]) {
  const good = looks.filter((look) => look !== null);
  if (good.length * 2 <= looks.length) return null;
  const all = RATES.map((_, k) => good.reduce((sum, look) => sum + look[k]!, 0));
  const { top, part } = strongest(all);
  if (part < SURE || top === 0 || top === all.length - 1) return null;
  const [a, b, c] = [all[top - 1]!, all[top]!, all[top + 1]!];
  const rate = RATES[top]! + (a - c) / (2 * (a - 2 * b + c));
  return rate >= SLOWEST && rate <= FASTEST ? rate : null;
}

export interface Answer {
  /** The start of these five seconds, a whole number of them since 1970. */
  t: number;
  /** Breaths a minute, or null where it can't tell. */
  rate: number | null;
}

/** Longer than any file. More means that the watch's clock was changed in between. */
const LONGEST = 60 * 60_000;

/** The breathing rate for every five seconds of a recording of up to an hour. */
export function breathing(light: Light, motion: Motion): Answer[] {
  const [first, last] = [light.t[0], light.t.at(-1)];
  if (first === undefined || last === undefined) return [];
  if (last < first || last - first > LONGEST) return [];
  const from = Math.floor(first / SLOT) * SLOT;
  const slots = Math.floor(last / SLOT) - from / SLOT + 1;
  const looks = looksAt(light, motion, from, (slots * SLOT) / STEP);
  // Each look is about its middle. At both ends the nearest one has to do.
  const middle = (LOOK * 1_000) / 2 / SLOT;
  const half = LOOKS >> 1;
  return Array.from({ length: slots }, (_, i) => {
    const near = Math.max(half, Math.min(looks.length - 1 - half, Math.round(i + 0.5 - middle)));
    const some = looks.slice(Math.max(0, near - half), near + half + 1);
    return { t: from + i * SLOT, rate: some.length < LOOKS ? null : answer(some) };
  });
}

/** Samsung counts 4,096 for the pull of the earth. */
const COUNTS_PER_MILLI_G = 4.096;
/** What one answer is made from. */
const NEEDED = LOOK * 1_000 + (LOOKS - 1) * SLOT;

/** Samples of the live stream: the time, and then the columns that the README lists. */
type Samples = readonly (readonly (number | null)[])[];

/**
 * The breathing rate of this moment, from the live stream of one watch. It has to hear every message,
 * and needs a good minute of them before its first answer.
 */
export class LiveBreathing {
  private ppg: Samples = [];
  private accelerometer: Samples = [];
  private last: { until: number; rate: number | null } = { until: 0, rate: null };

  add({ streams }: { streams: Readonly<Record<string, Samples>> }) {
    this.ppg = this.keep(this.ppg, streams['ppg']);
    this.accelerometer = this.keep(this.accelerometer, streams['accelerometer']);
  }

  private keep(old: Samples, fresh: Samples = []) {
    const newest = fresh.at(-1)?.[0];
    if (newest == null) return old;
    // The watch's clock was set back.
    if (newest < (old.at(-1)?.[0] ?? 0)) return fresh;
    return [...old.filter(([t]) => t! > newest - NEEDED - 2 * SLOT), ...fresh];
  }

  /** Breaths a minute, or null where it can't tell. It looks again every five seconds. */
  get rate() {
    const { ppg, accelerometer } = this;
    const newest = Math.min(ppg.at(-1)?.[0] ?? 0, accelerometer.at(-1)?.[0] ?? 0);
    if (newest >= this.last.until && newest < this.last.until + SLOT) return this.last.rate;
    const until = newest;
    const from = until - NEEDED;
    const column = (samples: Samples, i: number, scale = 1) =>
      samples.map((sample) => (sample[i] ?? NaN) / scale);
    const looks =
      Math.max(ppg[0]?.[0] ?? Infinity, accelerometer[0]?.[0] ?? Infinity) > from + GAP
        ? []
        : looksAt(
            {
              t: column(ppg, 0),
              green: ppg.map(([, green, status]) => (status === 0 ? (green ?? NaN) : NaN)),
            },
            {
              t: column(accelerometer, 0),
              x: column(accelerometer, 1, COUNTS_PER_MILLI_G),
              y: column(accelerometer, 2, COUNTS_PER_MILLI_G),
              z: column(accelerometer, 3, COUNTS_PER_MILLI_G),
            },
            from,
            NEEDED / STEP,
          );
    // The last look says whether the arm is still now.
    const rate = looks.length === LOOKS && looks.at(-1) ? answer(looks) : null;
    this.last = { until, rate };
    return rate;
  }
}
