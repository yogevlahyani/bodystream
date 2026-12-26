import type { LiveMessage } from '@bodystream/live';

export interface Watch {
  recording: boolean;
  /** In %. */
  battery: number | null;
  charging: boolean;
}

/** Everything the page wants from the watch, so that made-up data can take its place. */
export interface Source {
  listen: (take: (message: LiveMessage) => void) => () => void;
  /** Null without a watch. */
  ask: () => Promise<Watch | null>;
  /** True if the watch got it. */
  vibrate: (strength: number) => Promise<boolean>;
  now: () => number;
}

/** Every few seconds is enough here, and saves the watch's battery. */
const EVERY_MILLIS = 5_000;
const AGAIN_MILLIS = 20_000;

async function call(path: string, body?: object) {
  const response = await fetch(path, {
    ...(body && {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  if (response.status === 401) location.assign('/connect');
  if (!response.ok) throw new Error(`The server answered ${response.status}`);
  return (await response.json()) as unknown;
}

export const server: Source = {
  now: Date.now,
  listen(take) {
    let events: EventSource | undefined;
    let again: ReturnType<typeof setTimeout> | undefined;
    const open = () => {
      events = new EventSource(`/v1/live/stream?every=${EVERY_MILLIS}`);
      events.onmessage = ({ data }) => take(JSON.parse(String(data)) as LiveMessage);
      // The browser connects again by itself, but not after an answer like "502" during an update.
      events.onerror = () => {
        if (events?.readyState === EventSource.CLOSED) again = setTimeout(open, AGAIN_MILLIS);
      };
    };
    open();
    return () => {
      clearTimeout(again);
      events?.close();
    };
  },
  async ask() {
    const { watches } = (await call('/v1/live')) as {
      watches: { at: string; recording: boolean; values: Record<string, number[]> }[];
    };
    const newest = watches.sort((a, b) => b.at.localeCompare(a.at))[0];
    if (!newest) return null;
    const [battery, charging] = newest.values['watch'] ?? [];
    return { recording: newest.recording, battery: battery ?? null, charging: charging === 1 };
  },
  async vibrate(strength) {
    return ((await call('/v1/live/vibrate', { strength })) as { arrived: boolean }).arrived;
  },
};
