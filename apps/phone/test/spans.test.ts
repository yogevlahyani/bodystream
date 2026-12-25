import type { UseEvent } from '../modules/phone-use';
import { perApp, toSpans } from '../src/spans';

const start = Date.UTC(2026, 11, 25, 7);
const event = (second: number, type: UseEvent['type'], app: string | null = null): UseEvent => ({
  t: start + second * 1_000,
  type,
  app,
});
const at = (second: number) => new Date(start + second * 1_000).toISOString();

test('turns events into visits, and pages of one app into one visit', () => {
  const { items, next } = toSpans(
    [
      event(0, 'on'),
      event(1, 'front', 'Maps'),
      event(5, 'back', 'Maps'),
      event(5.2, 'front', 'Maps'),
      event(10, 'back', 'Maps'),
      event(10.1, 'front', 'Music'),
      event(30, 'off'),
      event(30.1, 'back', 'Music'),
    ],
    start,
  );
  expect(items).toEqual([
    { kind: 'app', name: 'Maps', startsAt: at(1), endsAt: at(10) },
    { kind: 'app', name: 'Music', startsAt: at(10.1), endsAt: at(30) },
    { kind: 'screen', name: 'On', startsAt: at(0), endsAt: at(30) },
  ]);
  expect(next).toBeGreaterThan(start + 30_000);
});

test('leaves out what still goes on, and reads it again the next time', () => {
  const events = [event(0, 'on'), event(1, 'front', 'Maps'), event(9, 'front', 'Music')];
  const first = toSpans(events, start);
  expect(first.items).toEqual([{ kind: 'app', name: 'Maps', startsAt: at(1), endsAt: at(9) }]);
  expect(first.next).toBe(start);
  const later = toSpans([...events, event(20, 'off')], first.next);
  expect(later.items).toHaveLength(3);
});

test('says nothing new when nothing happened', () => {
  expect(toSpans([], start)).toEqual({ items: [], next: start + 1 });
});

test('adds up the time per app', () => {
  const visit = (name: string, from: number, to: number) => ({
    kind: 'app' as const,
    name,
    startsAt: at(from),
    endsAt: at(to),
  });
  expect(perApp([visit('Maps', 0, 5), visit('Music', 5, 60), visit('Maps', 60, 70)])).toEqual([
    { name: 'Music', seconds: 55 },
    { name: 'Maps', seconds: 15 },
  ]);
});
