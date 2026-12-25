import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { makeBody, type Measures, readModel, volume } from '../browser/shape.js';

const read = (sex: string) => {
  const file = readFileSync(new URL(`../public/body/${sex}.bin`, import.meta.url));
  return readModel(file.buffer.slice(file.byteOffset, file.byteOffset + file.length));
};
const models = { female: read('female'), male: read('male') };
const make = (measures: Measures) => {
  const model = models[measures.gender === 'female' ? 'female' : 'male'];
  const body = makeBody(model, measures);
  const heights = body.positions.filter((_, i) => i % 3 === 1);
  /** How far apart the hips are from front to back and side to side is a stand-in for the waist. */
  const belly = body.joints['spine-3']![1];
  const slice = Array.from({ length: model.vertices }, (_, i) => i * 3)
    .filter((i) => Math.abs(body.positions[i + 1]! - belly) < 0.02)
    .map((i) => body.positions[i + 2]!);
  return {
    ...body,
    tall: heights.reduce((a, b) => Math.max(a, b)),
    low: heights.reduce((a, b) => Math.min(a, b)),
    litres: volume(body.positions, model.index),
    belly: Math.max(...slice) - Math.min(...slice),
  };
};
const person = { gender: 'male', height: 178, weight: 76, bodyFat: 18, age: 30 } as const;

test.each([
  person,
  { gender: 'male', height: 190, weight: 80, bodyFat: 10, age: 20 },
  { gender: 'male', height: 175, weight: 120, bodyFat: 40, age: 50 },
  { gender: 'female', height: 160, weight: 50, bodyFat: 24, age: 25 },
  { gender: 'female', height: 175, weight: 70, bodyFat: 30, age: 65 },
] satisfies Measures[])('has the height and the weight of $height cm, $weight kg', (measures) => {
  const body = make(measures);
  expect(body.exact).toBe(true);
  expect(body.low).toBeCloseTo(0, 4);
  expect(body.tall).toBeCloseTo(measures.height / 100, 3);
  const kilograms = body.litres * (495 / (measures.bodyFat + 450));
  expect(Math.abs(kilograms / measures.weight - 1)).toBeLessThan(0.01);
});

test('more fat at the same weight makes the belly bigger', () => {
  const [lean, soft] = [make({ ...person, bodyFat: 10 }), make({ ...person, bodyFat: 28 })];
  expect(soft.belly).toBeGreaterThan(lean.belly * 1.05);
});

test('estimates body fat when nobody measured it', () => {
  const body = make({ ...person, bodyFat: null });
  // 1.2 × 23.99 + 0.23 × 30 − 16.2
  expect(body.bodyFat).toBeCloseTo(19.5, 1);
  expect(body.exact).toBe(true);
  expect(make({ ...person, gender: 'other', bodyFat: null }).positions).toEqual(body.positions);
  expect(make({ ...person, gender: 'female', bodyFat: null }).bodyFat).toBeCloseTo(30.3, 1);
});

test('says so when it can only draw the nearest body', () => {
  expect(make({ gender: 'female', height: 140, weight: 120, bodyFat: 55, age: 40 }).exact).toBe(
    false,
  );
});
