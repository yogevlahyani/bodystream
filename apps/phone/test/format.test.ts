import {
  ago,
  clock,
  dayLines,
  dayName,
  duration,
  labelTime,
  lacksBodySensors,
  liveLines,
  notRecording,
  parseClock,
} from '../src/format';

const day = (streams: Record<string, number>) => ({
  day: '2026-12-25',
  bytes: 1,
  streams,
  recordings: {},
});

test('turns sample counts into recorded time, and keeps a line for what is missing', () => {
  const lines = dayLines(day({ ppg: 25 * 3600 * 7.5, ecg: 15_000, oxygen: 1, light: 60 }));
  expect(lines.allDay).toContainEqual({
    label: 'Light signal',
    value: '7 h 30 min',
    times: [],
  });
  expect(lines.allDay).toContainEqual({ label: 'Heart rate', value: null, times: [] });
  expect(lines.measured).toEqual([
    { label: 'ECG', value: '30 s', times: [] },
    { label: 'Fast light', value: null, times: [] },
    { label: 'Blood oxygen', value: '1 reading', times: [] },
  ]);
  expect(lines.also).toEqual([{ label: 'Room light', value: '60 readings', times: [] }]);
  expect(dayLines(day({ pressure: 7_200 })).also).toEqual([
    { label: 'Air pressure', value: '2 h 0 min', times: [] },
  ]);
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

const at = (hours: number, minutes: number, seconds = 0) =>
  new Date(2026, 11, 25, hours, minutes, seconds);

test('says when each recording happened', () => {
  const { allDay } = dayLines({
    ...day({ ppg: 3_000 }),
    recordings: { ppg: [{ from: +at(7, 5), to: +at(7, 7), count: 3_000 }] },
  });
  expect(allDay[1]!.times).toEqual([{ at: '07:05 – 07:07', length: '2 min' }]);
});

test('puts live values into words, and leaves out what makes no sense', () => {
  expect(
    liveLines({ heart_rate: [61, 1], accelerometer: [0, 0, 4_096], skin_temperature: [0, 0, -1] }),
  ).toEqual([
    { label: 'Heart rate', value: '61 bpm' },
    { label: 'Movement', value: '1.00 g' },
  ]);
  expect(liveLines({ heart_rate: [0, -3] })).toEqual([{ label: 'Heart rate', value: 'Measuring' }]);
});

test('reads and writes times of the day', () => {
  expect(parseClock('2026-12-25', '7:05')).toEqual(at(7, 5));
  expect(parseClock('2026-12-25', '07:05:09')).toEqual(at(7, 5, 9));
  expect(clock(+at(7, 5, 9), true)).toBe('07:05:09');
  for (const wrong of ['', '7', '24:00', '7:60', 'noon']) {
    expect(parseClock('2026-12-25', wrong)).toBeNull();
  }
});

test('a label without an end is running, and after half a day forgotten', () => {
  const label = { id: '1', name: 'Walk', startsAt: at(7, 5).toISOString(), endsAt: null };
  expect(labelTime({ ...label, endsAt: at(7, 25).toISOString() })).toBe('07:05 – 07:25, 20 min');
  expect(labelTime({ ...label, startsAt: new Date().toISOString() })).toMatch(/– now$/);
  const old = new Date(Date.now() - 13 * 3_600_000).toISOString();
  expect(labelTime({ ...label, startsAt: old })).toMatch(/, no end$/);
});

test('warns when the watch stopped or went silent, and only then', () => {
  const now = Date.parse('2026-12-25T12:00:00Z');
  expect(notRecording('2026-12-25T11:00:00Z', true, now)).toBeNull();
  expect(notRecording('2026-12-25T11:00:00Z', undefined, now)).toBeNull();
  expect(notRecording(null, undefined, now)).toBeNull();
  expect(notRecording('2026-12-25T11:59:00Z', false, now)).toMatch(/isn't recording/);
  expect(notRecording('2026-12-25T09:59:00Z', true, now)).toMatch(/silent for hours/);
});
