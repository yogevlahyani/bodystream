import { Samples } from '@bodystream/live';
import { marks } from '../src/Chart';
import { METRICS, range, reading, words } from '../src/metrics';

const metric = (name: string) => METRICS.find((each) => each.name === name)!;
const from = new Date(2026, 11, 25);

test("puts the server's numbers into the units on the cards", () => {
  expect(words(metric('movement'), 12)).toBe('0.012 g');
  expect(words(metric('rotation'), Math.PI)).toBe('180 °/s');
  expect(words(metric('blood_oxygen'), 97)).toBe('97%');
  expect(words(metric('steps'), 4_321)).toBe('4,321');
  expect(range(metric('heart_rate'), [70, 52, 141])).toBe('52 to 141 bpm');
  expect(range(metric('heart_rate_variability'), [40, null, null])).toBeNull();
});

test('a live value wins, and one that makes no sense is not shown', () => {
  const today = {
    waiting: 0,
    metrics: { heart_rate: { whole: [70, 52, 141], rows: [[70, 52, 141], null] } },
  } as const;
  const read = (newest?: Record<string, number[]>, name = 'heart_rate') =>
    reading(metric(name), newest, undefined, today as never, from, 15);
  expect(read({ heart_rate: [61, 1] })).toEqual({
    value: '61 bpm',
    detail: 'Today 52 to 141 bpm',
    live: true,
  });
  expect(read({ heart_rate: [0, -3] })).toEqual({
    value: '70 bpm',
    detail: 'Around 00:00',
    live: false,
  });
  // On the charger the watch says some number, and that it is no good.
  expect(read({ heart_rate: [84, -3] })).toMatchObject({ value: '70 bpm', live: false });
  expect(read({ breathing: [13.6] }, 'breathing_rate')).toMatchObject({
    value: '14 a minute',
    live: true,
  });
  expect(read({ light: [0] }, 'light')).toEqual({ value: '0 lux', detail: 'Now', live: true });
  expect(read({ skin_temperature: [0, 0, -1] }, 'skin_temperature').value).toBeNull();
});

test('movement is how much the last seconds spread', () => {
  const now = Date.now();
  const samples = new Samples();
  // Up and down by a tenth of the pull of the earth.
  for (let i = 0; i < 100; i++) {
    const at = now - 4_000 + i * 40;
    const sample = [at, 0, 0, 4_096 * (i % 2 ? 1.1 : 0.9)] as const;
    samples.add({ watch: 'w', sentAt: at, clock: 0, streams: { accelerometer: [sample] } }, at);
  }
  const { value, live } = reading(metric('movement'), {}, samples, undefined, from, 15);
  expect(live).toBe(true);
  expect(Number.parseFloat(value!)).toBeGreaterThan(0.03);
  expect(Number.parseFloat(value!)).toBeLessThanOrEqual(0.1);
});

test('a gap in the data is a gap in the chart', () => {
  const band = marks([[60, 50, 70], null, [80, 70, 90]], false, 80);
  expect(band.bars.map(({ i }) => i)).toEqual([0, 2]);
  expect(band.bars[1]).toMatchObject({ top: 0, bottom: 40, at: 20 });
  expect(marks([[5, null, null], null, [10, null, null]], true, 80).bars).toEqual([
    { i: 0, top: 40, bottom: 80, at: null },
    { i: 2, top: 0, bottom: 80, at: null },
  ]);
  expect(marks([[1_009, 1_009, 1_009]], false, 80).bars).toEqual([
    { i: 0, top: 39, bottom: 41, at: 40 },
  ]);
});
