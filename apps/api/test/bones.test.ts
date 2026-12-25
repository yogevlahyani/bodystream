import { readFileSync } from 'node:fs';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { expect, test } from 'vitest';
import { Bones, readGrip } from '../browser/bones.js';
import { DEMO_SHAPE } from '../browser/demo.js';
import { readPoseModel, type Turn, turnsOf } from '../browser/pose.js';
import { makeBody, readModel } from '../browser/shape.js';

const read = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../public/body/${name}`, import.meta.url))).buffer;
const model = readPoseModel(read('pose.bin'));
const grip = readGrip(read('skin.bin'));
const body = makeBody(readModel(read('male.bin')), DEMO_SHAPE);
const bones = new Bones(model, grip);
bones.setBody(body);
const none = new Quaternion();

const joint = (name: string) => new Vector3(...body.joints[name]!);
/** Where a joint is now, as this bone carries it. */
const now = (name: string, bone: string) => joint(name).applyMatrix4(bones.carry(bones.only(bone)));
const skin = () => {
  const at = new Matrix4();
  return Array.from({ length: body.positions.length / 3 }, (_, i) =>
    new Vector3().fromArray(body.positions, i * 3).applyMatrix4(bones.carry(grip, i, at)),
  );
};
const T_POSE = model.joints.map((): Turn => [1, 0, 0, 0, 1, 0, 0, 0, 1]);

test('just standing changes nothing', () => {
  bones.move(0, 'left', none);
  const most = Math.max(
    ...skin().map((at, i) => at.distanceTo(new Vector3().fromArray(body.positions, i * 3))),
  );
  expect(most).toBeLessThan(1e-5);
});

test('without a pose only the forearm with the watch goes up', () => {
  const up = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 1);
  bones.move(0, 'left', up);
  expect(now('l-hand', 'LeftForeArm').y).toBeGreaterThan(joint('l-hand').y + 0.1);
  expect(now('l-elbow', 'LeftForeArm').distanceTo(joint('l-elbow'))).toBeLessThan(1e-6);
  expect(now('r-hand', 'RightForeArm').distanceTo(joint('r-hand'))).toBeLessThan(1e-6);
});

test('a T-pose stretches the arms, and each bone keeps its length', () => {
  bones.setPose(T_POSE);
  bones.move(1, 'left', none);
  const [shoulder, elbow, hand] = [
    now('l-shoulder', 'LeftArm'),
    now('l-elbow', 'LeftForeArm'),
    now('l-hand', 'LeftHand'),
  ];
  expect(Math.abs(hand.y - shoulder.y)).toBeLessThan(0.08);
  expect(hand.x).toBeGreaterThan(0.6);
  expect(hand.distanceTo(elbow)).toBeCloseTo(joint('l-hand').distanceTo(joint('l-elbow')), 5);
  expect(elbow.distanceTo(now('l-elbow', 'LeftArm'))).toBeLessThan(1e-5);
});

test('whatever the pose, the body stands on the floor', () => {
  // Bent at the hips and the knees, and the usual stance of the recordings.
  const sitting = T_POSE.map((turn, i): Turn =>
    /UpLeg/.test(model.joints[i]!) ? [1, 0, 0, 0, 0, -1, 0, 1, 0] : turn,
  );
  for (const pose of [T_POSE, sitting, turnsOf(model, model.mean, 'right')]) {
    bones.setPose(pose);
    bones.move(1, 'left', none);
    const low = Math.min(...skin().map(({ y }) => y));
    expect(Math.abs(low)).toBeLessThan(0.05);
  }
});

test('what lies in the trunk goes with the spine, and in a limb with its bones', () => {
  const [heart, thigh] = [
    joint('neck').lerp(joint('pelvis'), 0.35),
    joint('l-upper-leg').lerp(joint('l-knee'), 0.6),
  ];
  const mostly = ({ bones, shares }: ReturnType<Bones['hold']>) => {
    expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
    return model.joints[bones[0]!]!;
  };
  expect(mostly(bones.hold([heart]))).toMatch(/^Spine/);
  expect(mostly(bones.hold([thigh], () => 1))).toBe('LeftUpLeg');
  expect(mostly(bones.hold([joint('head-2')]))).toBe('Head');
});
