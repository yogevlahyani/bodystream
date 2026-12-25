import { type Read, type Samples } from '@bodystream/live';

/**
 * Guesses the whole body's pose from the watch: a small network that scripts/make-pose trained on
 * Carnegie Mellon's motion recordings. It reads two samples at a time, 25 a second, and remembers.
 */
export interface PoseModel {
  size: number;
  /** How many samples later the answer comes, so that it can look a little ahead. */
  late: number;
  joints: string[];
  parents: number[];
  /** Where each joint is in a T-pose, from the hips, in metres. */
  rest: [number, number, number][];
  mean: Float32Array;
  scale: number[];
  table: Record<string, Table>;
  bias: Record<string, Float32Array>;
}

interface Table {
  rows: number;
  columns: number;
  values: Float32Array;
}

/** Of each joint's turn, the first two columns of its matrix. */
export const NUMBERS = 6;

export function readPoseModel(file: ArrayBuffer): PoseModel {
  const size = new DataView(file).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, size))) as {
    size: number;
    late: number;
    joints: string[];
    parents: number[];
    rest: PoseModel['rest'];
    mean: number[];
    scale: number[];
    bias: Record<string, number[]>;
    tables: { name: string; rows: number; columns: number }[];
  };
  let at = 4 + size;
  const table: PoseModel['table'] = {};
  for (const { name, rows, columns } of head.tables) {
    // One scale for each row, then a byte for each value.
    const scale = new Float32Array(file, at, rows);
    const small = new Int8Array(file, at + rows * 4, rows * columns);
    table[name] = {
      rows,
      columns,
      values: Float32Array.from(small, (value, i) => value * scale[Math.floor(i / columns)]!),
    };
    at += rows * 4 + Math.ceil((rows * columns) / 4) * 4;
  }
  const bias = Object.entries(head.bias).map(([name, line]) => [name, Float32Array.from(line)]);
  return {
    ...head,
    table,
    mean: Float32Array.from(head.mean),
    bias: Object.fromEntries(bias) as PoseModel['bias'],
  };
}

function multiply({ rows, columns, values }: Table, by: Float32Array, plus: Float32Array) {
  const out = new Float32Array(rows);
  for (let row = 0; row < rows; row++) {
    let sum = plus[row]!;
    const from = row * columns;
    for (let i = 0; i < columns; i++) sum += values[from + i]! * by[i]!;
    out[row] = sum;
  }
  return out;
}

const share = (x: number) => 1 / (1 + Math.exp(-x));

/** The network with its memory. */
export class Poser {
  private memory: [Float32Array, Float32Array];

  constructor(private readonly model: PoseModel) {
    this.memory = this.empty();
  }

  private empty(): [Float32Array, Float32Array] {
    return [new Float32Array(this.model.size), new Float32Array(this.model.size)];
  }

  forget() {
    this.memory = this.empty();
  }

  /**
   * Two samples of acceleration in m/s² and turning in rad/s, six numbers each. Gives the pose
   * [late] samples before each of them.
   */
  step(first: readonly number[], second: readonly number[]): [Float32Array, Float32Array] {
    const { table, bias, scale, mean } = this.model;
    // After the watch's numbers come those of a phone in a pocket. There is none here, so zeros.
    const input = new Float32Array(25);
    scale.forEach((by, i) => {
      input[i] = first[i]! / by;
      input[12 + i] = second[i]! / by;
    });
    let x = multiply(table['inp.weight']!, input, bias['inp.bias']!).map((v) => Math.max(0, v));
    for (const layer of [0, 1] as const) x = this.memory[layer] = this.remember(layer, x);
    const out = multiply(table['out.weight']!, x, bias['out.bias']!);
    const half = mean.length;
    return [out.slice(0, half), out.slice(half)].map((turns) =>
      turns.map((value, i) => value + mean[i]!),
    ) as [Float32Array, Float32Array];
  }

  /** A gated recurrent unit, as PyTorch writes it. */
  private remember(layer: 0 | 1, x: Float32Array) {
    const { table, bias, size } = this.model;
    const old = this.memory[layer];
    const fresh = multiply(table[`rnn.weight_ih_l${layer}`]!, x, bias[`rnn.bias_ih_l${layer}`]!);
    const known = multiply(table[`rnn.weight_hh_l${layer}`]!, old, bias[`rnn.bias_hh_l${layer}`]!);
    return old.map((before, i) => {
      const reset = share(fresh[i]! + known[i]!);
      const keep = share(fresh[size + i]! + known[size + i]!);
      const now = Math.tanh(fresh[2 * size + i]! + reset * known[2 * size + i]!);
      return keep * before + (1 - keep) * now;
    });
  }
}

/** How the watch is worn. */
export interface Worn {
  wrist: 'left' | 'right';
  /** Where the side with the buttons points. */
  crown: 'hand' | 'elbow';
}

/** The buttons of most watches point to the hand on the left wrist, and to the elbow on the right. */
export const usualCrown = (wrist: Worn['wrist']): Worn['crown'] =>
  wrist === 'left' ? 'hand' : 'elbow';

/**
 * The model only knows a watch on the left wrist with its crown towards the hand. This turns, and for
 * the right wrist mirrors, the axes of any other. A mirror turns acceleration and rotation differently.
 */
export function asLearned({ wrist, crown }: Worn, sample: readonly number[]) {
  const along = crown === 'hand' ? 1 : -1;
  const across = (wrist === 'left') === (crown === 'hand') ? 1 : -1;
  const mirror = along * across;
  const [ax, ay, az, gx, gy, gz] = sample as [number, number, number, number, number, number];
  return [along * ax, across * ay, az, mirror * along * gx, mirror * across * gy, mirror * gz];
}

/** Milliseconds between two samples. */
const STEP = 40;
const PAIR = 2 * STEP;
/** Samsung counts 4,096 for the pull of the earth. */
const PULL = 9.81 / 4_096;
/** What it gets from the past when it starts. */
const WARM = 2_000;
/** Behind by more than this, it starts again. */
const LOST = 3_000;

const axis =
  (i: 1 | 2 | 3): Read =>
  (sample) =>
    sample[i] ?? null;

/** Feeds the network from the live samples of one watch, and gives the pose for the screen. */
export class Follower {
  private readonly poser: Poser;
  /** The time of the newest sample that the network has seen. */
  private at: number | null = null;
  private poses: { at: number; turns: Float32Array }[] = [];

  constructor(private readonly model: PoseModel) {
    this.poser = new Poser(model);
  }

  /** The watch was changed, or is worn differently. */
  forget() {
    this.poser.forget();
    this.at = null;
    this.poses = [];
  }

  /** The turns that belong on the screen now. Null until there are enough samples. */
  follow(samples: Samples, worn: Worn, now = Date.now()): Float32Array | null {
    const moment = samples.moment(['accelerometer'], now);
    if (moment === null) return null;
    if (this.at === null || Math.abs(moment - this.at) > LOST) {
      this.forget();
      this.at = moment - WARM;
    }
    while (this.at + PAIR <= moment) {
      this.at += PAIR;
      const pair = this.read(samples, now, this.at);
      if (!pair) {
        // A gap. What was before it says nothing about what comes after.
        this.poser.forget();
        this.poses = [];
        continue;
      }
      const [first, second] = pair.map((sample) => asLearned(worn, sample));
      const late = this.model.late * STEP;
      this.poser.step(first!, second!).forEach((turns, i) => {
        this.poses.push({ at: this.at! - late - (1 - i) * STEP, turns });
      });
    }
    const shown = moment - this.model.late * STEP - PAIR;
    const next = this.poses.findIndex(({ at }) => at >= shown);
    if (next < 0) return this.poses.at(-1)?.turns ?? null;
    if (next === 0) return null;
    const [a, b] = [this.poses[next - 1]!, this.poses[next]!];
    this.poses = this.poses.slice(next - 1);
    const part = (shown - a.at) / (b.at - a.at);
    return a.turns.map((value, i) => value + (b.turns[i]! - value) * part);
  }

  private read(samples: Samples, now: number, until: number) {
    const lines = (name: string, scale: number) =>
      ([1, 2, 3] as const).map((i) =>
        samples
          .line(name, axis(i), STEP, 2, now, until)
          .map((v) => (v === null ? null : v * scale)),
      );
    const pull = lines('accelerometer', PULL);
    // Android's gyroscope is silent while the watch sleeps. The model has learned to do without.
    const turning = lines('gyroscope', 1);
    const pair = [0, 1].map((i) => pull.map((line) => line[i] ?? null));
    if (pair.flat().includes(null)) return null;
    return pair.map((sample, i) => {
      const turn = turning.map((line) => line[i] ?? null);
      return [...(sample as number[]), ...(turn.includes(null) ? [0, 0, 0] : (turn as number[]))];
    });
  }
}

/** A turn as three columns of three. */
export type Turn = [number, number, number, number, number, number, number, number, number];

/** The model's numbers as clean turns, one for each joint. For the right wrist, mirrored back. */
export function turnsOf(model: PoseModel, numbers: Float32Array, wrist: Worn['wrist']): Turn[] {
  const all = model.joints.map((_, i): Turn => {
    const at = i * NUMBERS;
    // PyTorch keeps rows together: x of both columns, then y, then z.
    let [ax, bx, ay, by, az, bz] = numbers.subarray(at, at + NUMBERS) as unknown as number[];
    const a = Math.hypot(ax!, ay!, az!);
    [ax, ay, az] = [ax! / a, ay! / a, az! / a];
    const along = ax * bx! + ay * by! + az * bz!;
    [bx, by, bz] = [bx! - along * ax, by! - along * ay, bz! - along * az];
    const b = Math.hypot(bx, by, bz);
    [bx, by, bz] = [bx / b, by / b, bz / b];
    return [ax, ay, az, bx, by, bz, ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
  });
  if (wrist === 'left') return all;
  return model.joints.map((name) => {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = all[model.joints.indexOf(otherSide(name))]!;
    return [ax, -ay, -az, -bx, by, bz, -cx, cy, cz];
  });
}

const otherSide = (name: string) =>
  name.startsWith('Left')
    ? name.replace('Left', 'Right')
    : name.startsWith('Right')
      ? name.replace('Right', 'Left')
      : name;

export type Posture = 'upright' | 'sitting' | 'low';

/** What the guessed pose looks like: sitting or squatting, or bent over or lying. */
export function postureOf(model: PoseModel, turns: Turn[]): Posture {
  // Degrees between a bone and upright.
  const off = (name: string) =>
    (Math.acos(Math.max(-1, Math.min(1, turns[model.joints.indexOf(name)]![4]))) * 180) / Math.PI;
  if (off('Hips') > 60) return 'low';
  return (off('LeftUpLeg') + off('RightUpLeg')) / 2 > 50 ? 'sitting' : 'upright';
}
