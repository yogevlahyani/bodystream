import type { UseEvent } from '../modules/phone-use';
import type { Activity } from './api';

/** Going from one page of an app to the next takes it out of front for a moment. */
const SAME_VISIT = 2_000;

/**
 * Turns Android's events into times: which app from when to when, and when the screen was on.
 * What is still going on at the end is left out. `next` is where to start reading the next time.
 */
export function toSpans(events: UseEvent[], from: number): { items: Activity[]; next: number } {
  const items: Activity[] = [];
  const add = (kind: 'app' | 'screen', name: string, start: number, end: number) => {
    if (end <= start) return;
    items.push({
      kind,
      name,
      startsAt: new Date(start).toISOString(),
      endsAt: new Date(end).toISOString(),
    });
  };

  const front: { app?: { name: string; start: number; left?: number } } = {};
  let screen: number | null = null;
  let last = from;
  const close = (t: number) => {
    if (front.app) add('app', front.app.name, front.app.start, front.app.left ?? t);
    delete front.app;
  };

  for (const { t, type, app: name } of events) {
    last = Math.max(last, t);
    if (type === 'on') {
      screen ??= t;
    } else if (type === 'off') {
      close(t);
      if (screen !== null) add('screen', 'On', screen, t);
      screen = null;
    } else if (type === 'back') {
      if (front.app?.name === name) front.app.left ??= t;
    } else if (name) {
      if (front.app?.name === name && t - (front.app.left ?? t) < SAME_VISIT) {
        delete front.app.left;
      } else {
        close(t);
        front.app = { name, start: t };
      }
    }
  }
  return { items, next: Math.min(front.app?.start ?? last + 1, screen ?? last + 1) };
}

/** The time per app, longest first. */
export function perApp(activity: Activity[]): { name: string; seconds: number }[] {
  const seconds = new Map<string, number>();
  for (const { kind, name, startsAt, endsAt } of activity) {
    if (kind !== 'app' || !endsAt) continue;
    const length = (Date.parse(endsAt) - Date.parse(startsAt)) / 1_000;
    seconds.set(name, (seconds.get(name) ?? 0) + length);
  }
  return [...seconds]
    .map(([name, total]) => ({ name, seconds: total }))
    .sort((a, b) => b.seconds - a.seconds);
}
