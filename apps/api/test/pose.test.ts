import { readFileSync } from 'node:fs';
import { Samples } from '@bodystream/live';
import { expect, test } from 'vitest';
import {
  asLearned,
  Follower,
  Poser,
  postureOf,
  readPoseModel,
  turnsOf,
  type Worn,
} from '../browser/pose.js';

const read = (path: string) => readFileSync(new URL(path, import.meta.url));
const model = readPoseModel(new Uint8Array(read('../public/body/pose.bin')).buffer);
const sample = JSON.parse(read('../public/body/sample.json').toString()) as number[][];
const right = JSON.parse(read('./fixtures/pose.json').toString()) as {
  at: number[];
  columns: number[][];
};
const inUnits = ([x, y, z, ...turning]: number[]) => [
  ...[x!, y!, z!].map((v) => (v / 4_096) * 9.81),
  ...turning.map((v) => v / 1_000),
];

/** The most that two lists of numbers differ. */
const apart = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  Math.max(...Array.from(a, (v, i) => Math.abs(v - b[i]!)));

test('gives the same poses as PyTorch', () => {
  const poser = new Poser(model);
  const poses: Float32Array[] = [];
  for (let i = 0; i < sample.length; i += 2)
    poses.push(...poser.step(inUnits(sample[i]!), inUnits(sample[i + 1]!)));
  expect(right.at.length).toBeGreaterThan(8);
  right.at.forEach((at, i) => expect(apart(poses[at]!, right.columns[i]!)).toBeLessThan(0.002));
});

/** Plays the sample as a watch that is worn like this, and gives the pose on the screen. */
function play(worn: Worn, change: (s: number[]) => number[], gyroscope = true) {
  const [samples, follower] = [new Samples(), new Follower(model)];
  const start = 1_766_600_000_000;
  let pose: Float32Array | null = null;
  for (let i = 0; i < 500; i += 5) {
    const now = start + (i + 5) * 40;
    const five = sample
      .slice(i, i + 5)
      .map((s, k) => [start + (i + k) * 40, ...change(s)] as [number, ...number[]]);
    const turning = five.map(
      ([t, , , , ...g]) => [t, ...g.map((v) => v / 1_000)] as [number, ...number[]],
    );
    const streams = {
      accelerometer: five.map(([t, x, y, z]) => [t, x!, y!, z!] as [number, ...number[]]),
      ...(gyroscope && { gyroscope: turning }),
    };
    samples.add({ watch: 'w', sentAt: now, clock: 0, streams }, now);
    pose = follower.follow(samples, worn, now);
  }
  return turnsOf(model, pose!, worn.wrist);
}
const same = (s: number[]) => s;
const usual = play({ wrist: 'left', crown: 'hand' }, same);

test('follows the live samples of a watch', () => {
  expect(usual).toHaveLength(23);
  expect(postureOf(model, usual)).toBe('upright');
  for (const [ax, ay, az, bx, by, bz] of usual) {
    expect(Math.hypot(ax, ay, az)).toBeCloseTo(1, 5);
    expect(ax * bx + ay * by + az * bz).toBeCloseTo(0, 5);
  }
});

test('a watch turned round on the same wrist gives the same pose', () => {
  // Half a turn about the axis out of the screen.
  const round = ([x, y, z, a, b, c]: number[]) => [-x!, -y!, z!, -a!, -b!, c!];
  const turned = play({ wrist: 'left', crown: 'elbow' }, round);
  expect(apart(turned.flat(), usual.flat())).toBeLessThan(1e-4);
});

test('the same movement on the other wrist gives the mirrored pose', () => {
  // In a mirror a push along an axis stays and a spin about it turns over. On the right wrist the
  // crown usually points to the elbow, so x turns over once more.
  const mirrored = ([x, y, z, a, b, c]: number[]) => [-x!, y!, z!, a!, -b!, -c!];
  const other = play({ wrist: 'right', crown: 'elbow' }, mirrored);
  const at = (name: string) => model.joints.indexOf(name);
  const [left, mirror] = [usual[at('LeftForeArm')]!, other[at('RightForeArm')]!];
  // The bone runs along x: how far it points up is the same, and sideways it is the opposite.
  expect(mirror[1]).toBeCloseTo(-left[1], 4);
  expect(mirror[0]).toBeCloseTo(left[0], 4);
});

test('at rest, down is down however the watch is worn', () => {
  // The arm hangs, so the pull shows on x, towards or away from the crown.
  const hanging = (x: number) => [x, 0, 0, 0, 0, 0];
  expect(asLearned({ wrist: 'left', crown: 'hand' }, hanging(-9.81))[0]).toBeCloseTo(-9.81);
  expect(asLearned({ wrist: 'left', crown: 'elbow' }, hanging(9.81))[0]).toBeCloseTo(-9.81);
  expect(asLearned({ wrist: 'right', crown: 'elbow' }, hanging(9.81))[0]).toBeCloseTo(-9.81);
  expect(asLearned({ wrist: 'right', crown: 'hand' }, hanging(-9.81))[0]).toBeCloseTo(-9.81);
});

test('goes on without the gyroscope, and starts again after a gap', () => {
  const without = play({ wrist: 'left', crown: 'hand' }, same, false);
  expect(postureOf(model, without)).toBe('upright');
  const [samples, follower] = [new Samples(), new Follower(model)];
  const worn: Worn = { wrist: 'left', crown: 'hand' };
  expect(follower.follow(samples, worn)).toBeNull();
  let poses = 0;
  for (let i = 0; i < 400; i++) {
    if (i > 150 && i < 250) continue;
    const at = 1_766_600_000_000 + i * 40;
    const [x, y, z] = sample[i]!;
    const accelerometer = [[at, x!, y!, z!] as [number, ...number[]]];
    samples.add({ watch: 'w', sentAt: at, clock: 0, streams: { accelerometer } }, at);
    if (follower.follow(samples, worn, at)) poses++;
  }
  expect(poses).toBeGreaterThan(150);
});
