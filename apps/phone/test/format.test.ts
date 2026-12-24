import { ago, dayLines, dayName, duration, lacksBodySensors } from '../src/format';

const day = (streams: Record<string, number>) => ({ day: '2026-12-25', bytes: 1, streams });

test('turns sample counts into recorded time, and keeps a line for what is missing', () => {
  const lines = dayLines(day({ ppg: 25 * 3600 * 7.5, ecg: 15_000, oxygen: 1, light: 60 }));
  expect(lines.allDay).toContainEqual({ label: 'Light signal', value: '7 h 30 min' });
  expect(lines.allDay).toContainEqual({ label: 'Heart rate', value: null });
  expect(lines.measured).toEqual([
    { label: 'ECG', value: '30 s' },
    { label: 'Fast light', value: null },
    { label: 'Blood oxygen', value: '1 reading' },
  ]);
  expect(lines.also).toEqual(['room light']);
});

test("notices a watch without Samsung's sensors", () => {
  expect(lacksBodySensors(day({ gyroscope: 500, steps: 1 }))).toBe(true);
  expect(lacksBodySensors(day({ gyroscope: 500, ppg: 1 }))).toBe(false);
  expect(lacksBodySensors(day({}))).toBe(false);
});

test('names the days people think in', () => {
  const now = new Date(2026, 11, 25, 7);
  expect(dayName('2026-12-25', now)).toBe('Today');
  expect(dayName('2026-12-24', now)).toBe('Yesterday');
  expect(dayName('2026-12-20', now)).toBe('Sunday, Dec 20');
});

test('says how long and how long ago', () => {
  expect(duration(40)).toBe('40 s');
  expect(duration(59 * 60)).toBe('59 min');
  expect(duration(86_400)).toBe('24 h 0 min');
  const now = Date.parse('2026-12-25T12:00:00Z');
  expect(ago(null, now)).toBe('Nothing received yet');
  expect(ago('2026-12-25T11:30:00Z', now)).toBe('Sent data 30 min ago');
  expect(ago('2026-12-20T12:00:00Z', now)).toBe('Sent data 5 days ago');
});
