import { readFileSync } from 'node:fs';
import { BufferAttribute, BufferGeometry } from 'three';
import { expect, test } from 'vitest';
import { glow, MUSCLES } from '../browser/muscles.js';
import { makeBody, type Measures, readModel } from '../browser/shape.js';

function person(measures: Measures) {
  const sex = measures.gender === 'female' ? 'female' : 'male';
  const file = readFileSync(new URL(`../public/body/${sex}.bin`, import.meta.url));
  const model = readModel(file.buffer.slice(file.byteOffset, file.byteOffset + file.length));
  const body = makeBody(model, measures);
  const skin = new BufferGeometry();
  skin.setAttribute('position', new BufferAttribute(body.positions, 3));
  skin.setIndex(new BufferAttribute(model.index, 1));
  skin.computeVertexNormals();
  const light = (sets: Record<string, number>) =>
    glow(body, skin.getAttribute('normal').array, model, sets);
  /** The middle of what glows on the left side, and how much of the skin that is. */
  const where = (muscle: string) => {
    const lit = [...light({ [muscle]: 10 })]
      .map((strength, i) => ({ strength, at: body.positions.slice(i * 3, i * 3 + 3) }))
      .filter(({ strength, at }) => strength > 0.5 && at[0]! >= 0);
    const [x, y, z] = [0, 1, 2].map((k) => lit.reduce((t, { at }) => t + at[k]!, 0) / lit.length);
    return { x: x!, y: y!, z: z!, share: lit.length / model.vertices };
  };
  return { body, light, where };
}

test.each([
  { gender: 'male', height: 178, weight: 76, bodyFat: 18, age: 30 },
  { gender: 'female', height: 158, weight: 50, bodyFat: 25, age: 60 },
  { gender: 'male', height: 192, weight: 130, bodyFat: 38, age: 45 },
] satisfies Measures[])('every muscle is in its place at $height cm, $weight kg', (measures) => {
  const { body, where } = person(measures);
  const at = Object.fromEntries(Object.keys(MUSCLES).map((name) => [name, where(name)]));
  for (const [name, { share }] of Object.entries(at)) {
    expect(share, name).toBeGreaterThan(0.001);
    expect(share, name).toBeLessThan(0.1);
  }
  const y = (joint: string) => body.joints[joint]![1];
  const between = (name: string, low: string, high: string) => {
    expect(at[name]!.y, name).toBeGreaterThan(y(low));
    expect(at[name]!.y, name).toBeLessThan(y(high));
  };
  for (const name of ['quadriceps', 'hamstrings', 'adductors'])
    between(name, 'l-knee', 'l-upper-leg');
  for (const name of ['chest', 'middle back']) between(name, 'spine-2', 'neck');
  for (const name of ['biceps', 'triceps']) between(name, 'l-elbow', 'l-shoulder');
  between('calves', 'l-ankle', 'l-knee');
  between('abdominals', 'pelvis', 'spine-1');
  for (const [front, back] of [
    ['quadriceps', 'hamstrings'],
    ['chest', 'middle back'],
    ['abdominals', 'lower back'],
    ['biceps', 'triceps'],
  ] as const)
    expect(at[front]!.z, front).toBeGreaterThan(at[back]!.z + 0.03);
});

test('more sets glow stronger, up to ten, and an unknown name changes nothing', () => {
  const { light } = person({ gender: 'other', height: 178, weight: 76, bodyFat: 18, age: 30 });
  const most = (sets: Record<string, number>) => light(sets).reduce((a, b) => Math.max(a, b));
  expect(most({})).toBe(0);
  expect(most({ 'full body': 9 })).toBe(0);
  expect(most({ chest: 2 })).toBeCloseTo(0.48, 1);
  expect(most({ chest: 10 })).toBeCloseTo(1, 1);
  expect(most({ chest: 40 })).toBe(most({ chest: 10 }));
});
