import { ago, dayLines, duration } from '../src/format';

test('turns sample counts into recorded time', () => {
  expect(
    dayLines({ day: '2026-12-25', bytes: 1, streams: { ppg: 25 * 3600 * 7.5, beats: 25_000 } }),
  ).toEqual([
    { label: 'Light signal', value: '7 h 30 min' },
    { label: 'Heartbeats', value: '25,000' },
  ]);
});

test('says how long and how long ago', () => {
  expect(duration(59 * 60)).toBe('59 min');
  expect(duration(86_400)).toBe('24 h 0 min');
  const now = Date.parse('2026-12-25T12:00:00Z');
  expect(ago(null, now)).toBe('Nothing received yet');
  expect(ago('2026-12-25T11:30:00Z', now)).toBe('Sent data 30 min ago');
  expect(ago('2026-12-20T12:00:00Z', now)).toBe('Sent data 5 days ago');
});
