import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { BlockFormatError, decodeBlock, encodeBlock, inspectBlock, type Stream } from './index.js';

// The same numbers are in BlockWriterTest.kt. Change them in both places.
const golden: Omit<Stream, 'count'>[] = [
  {
    name: 'ppg',
    columns: [
      ['t', 'i64'],
      ['green', 'i32'],
      ['green_status', 'i32'],
    ],
    data: { t: [1766600000000, 1766600000040], green: [2097152, -5], green_status: [0, -1] },
  },
  {
    name: 'skin_temp',
    columns: [
      ['t', 'i64'],
      ['object', 'f32'],
    ],
    data: { t: [1766600001000], object: [33.5] },
  },
];

test('matches the fixture that the Kotlin writer is tested against', () => {
  const fixture = new Uint8Array(readFileSync(new URL('../fixtures/golden.wd1', import.meta.url)));
  expect(encodeBlock(golden)).toEqual(fixture);
  expect(decodeBlock(fixture)).toEqual(golden.map((s) => ({ ...s, count: s.data['t']!.length })));
});

test('inspectBlock gives counts and time range without unpacking', () => {
  expect(inspectBlock(encodeBlock(golden))).toEqual([
    { name: 'ppg', count: 2, from: 1766600000000, to: 1766600000040 },
    { name: 'skin_temp', count: 1, from: 1766600001000, to: 1766600001000 },
  ]);
});

test.each([
  ['empty', () => new Uint8Array()],
  ['wrong magic', () => new TextEncoder().encode('NOPE1234')],
  ['cut off', () => encodeBlock(golden).subarray(0, -1)],
  ['trailing bytes', () => new Uint8Array([...encodeBlock(golden), 0])],
  ['duplicate stream', () => encodeBlock([golden[0]!, golden[0]!])],
  ['no samples', () => encodeBlock([{ ...golden[1]!, data: { t: [], object: [] } }])],
  [
    'time in microseconds',
    () => encodeBlock([{ ...golden[1]!, data: { t: [1766600001000000], object: [1] } }]),
  ],
  ['bad name', () => encodeBlock([{ ...golden[1]!, name: '../x' }])],
  [
    'header longer than the file',
    () => new Uint8Array([0x57, 0x44, 0x30, 0x31, 255, 255, 255, 255]),
  ],
])('refuses a bad block: %s', (_name, make) => {
  expect(() => inspectBlock(make())).toThrow(BlockFormatError);
});
