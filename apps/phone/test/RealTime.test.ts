import { strokes } from '../src/RealTime';

jest.mock('../src/api');

test('draws a line from edge to edge, and leaves gaps where samples are missing', () => {
  const [up, down, gap] = strokes([0, 100, 0, null], 30, 22, 10);
  expect(up).toMatchObject({ x: 5, y: 11 });
  expect(up!.length).toBeCloseTo(Math.hypot(10, 20));
  // Up on the screen is less.
  expect(up!.angle).toBeLessThan(0);
  expect(down!.angle).toBeCloseTo(-up!.angle);
  expect(gap).toBeNull();
});

test('keeps noise small', () => {
  const [flat] = strokes([5, 6], 10, 22, 100);
  expect(flat!.length).toBeLessThan(10.01);
  expect(strokes([], 10, 22, 100)).toEqual([]);
});
