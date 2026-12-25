import { closer, momentAt, moved, placeOf, rowMinutes } from '../src/range';

const day = { from: Date.UTC(2026, 11, 20), to: Date.UTC(2026, 11, 21) };
const at = (hours: number, minutes = 0, seconds = 0) =>
  Date.UTC(2026, 11, 20, hours, minutes, seconds);

test('a finger lands on round times, and finer ones up close', () => {
  expect(momentAt(145.2, 290, day)).toBe(at(12));
  expect(momentAt(146, 290, day)).toBe(at(12, 5));
  expect(momentAt(-20, 290, day)).toBe(day.from);
  expect(momentAt(400, 290, day)).toBe(day.to);
  const tenMinutes = { from: at(9), to: at(9, 10) };
  expect(momentAt(101, 290, tenMinutes)).toBe(at(9, 3, 30));
  expect(placeOf(at(9, 5), 290, tenMinutes)).toBe(145);
  const soon = { from: Date.now() - 60_000, to: Date.now() + 86_400_000 };
  expect(momentAt(290, 290, soon)).toBeLessThanOrEqual(Date.now());
});

test('gets closer to a marked time, from one round time to another, but never beyond the day', () => {
  expect(closer({ from: at(9), to: at(11) }, day)).toEqual({ from: at(8, 30), to: at(11, 30) });
  expect(closer({ from: at(9, 0, 10), to: at(9, 1) }, day)).toEqual({
    from: at(8, 54),
    to: at(9, 6),
  });
  expect(closer({ from: at(0), to: at(1) }, day)).toEqual({ from: at(0), to: at(1, 40) });
  const late = { from: at(23), to: day.to };
  expect(closer(late, day)).toEqual({ from: at(22, 20), to: day.to });
  expect(moved({ from: at(0, 30), to: at(2) }, -1, day)).toEqual({ from: at(0), to: at(1, 30) });
  expect([rowMinutes(day), rowMinutes({ from: at(9), to: at(9, 10) })]).toEqual([15, 1]);
});
