import { fetch as openFetch } from 'expo/fetch';
import { auth, getServer } from './auth';

export interface Device {
  id: string;
  name: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
}

export interface Day {
  day: string;
  bytes: number;
  /** Samples per stream. */
  streams: Record<string, number>;
  /** When each stream recorded, newest first. Times are Unix milliseconds. */
  recordings: Record<string, Recording[]>;
}

export interface Recording {
  from: number;
  to: number;
  count: number;
}

/** What a watch last said about itself. */
export interface Live {
  id: string;
  /** How long ago, by the server's clock. */
  ageSeconds: number;
  recording: boolean;
  /** On its charger. It goes on by itself. */
  paused?: boolean;
  problem: string | null;
  values: Record<string, number[]>;
}

export interface Label {
  id: string;
  name: string | null;
  startsAt: string;
  /** Null while it runs, or when nobody pressed the end. */
  endsAt: string | null;
  /** Where on the body and how strong from 1 to 10, if a connected app saved it with the label. */
  place?: string | null;
  strength?: number | null;
}

async function call(path: string, method = 'GET', body?: object) {
  const response = await fetch(getServer() + path, {
    method,
    headers: {
      Cookie: await auth.getCookie(),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    ...(body && { body: JSON.stringify(body) }),
    // The cookie is set by hand above. React Native's own cookie jar would get in the way.
    credentials: 'omit',
  });
  if (!response.ok) throw new Error(`The server answered ${response.status}`);
  return response;
}

/** The watches. This phone is on the server's list too once it sends its motion. */
export async function getDevices(): Promise<Device[]> {
  const devices = (await (await call('/v1/devices')).json()) as (Device & { kind?: string })[];
  return devices.filter(({ kind }) => kind !== 'phone');
}

/** Gives this phone its own place on the server, and a token that can only upload there. */
export async function addThisPhone(name: string): Promise<{ id: string; token: string }> {
  const made = await (await call('/v1/devices', 'POST', { name, kind: 'phone' })).json();
  // An older server doesn't know phones. It would show this one as a silent watch.
  if (made.kind === 'phone') return made;
  await removeDevice(made.id);
  throw new Error('This server is too old for this. Update it first');
}

/** Deletes everything that phones recorded for this account. */
export const deleteMotion = async (): Promise<void> => {
  await call('/v1/blocks?kind=phone', 'DELETE');
};

/** The days with data among the last [count], newest first. */
export async function getDays(count: number): Promise<Day[]> {
  const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone);
  return (await call(`/v1/days?tz=${tz}&limit=${count}`)).json();
}

/** The average, the lowest and the highest. Null without data. Steps have only a sum. */
export type Average = [value: number, low: number | null, high: number | null] | null;

export interface Averages {
  /** Files whose averages the server hasn't made yet. */
  waiting: number;
  metrics: Record<string, { whole: Average; rows: Average[] }>;
}

/** Every metric over a time, in rows of so many minutes. */
export async function getAverages(from: Date, to: Date, every: number): Promise<Averages> {
  const query = `from=${from.toISOString()}&to=${to.toISOString()}&every=${every}`;
  return (await call(`/v1/averages?${query}`)).json();
}

let ahead = 0;
let quickest = Infinity;

/** How far the server's clock is ahead of this phone's, in milliseconds. */
export const serverAhead = () => ahead;

/** The quickest answer gives the best guess of the server's clock. */
function answered(now: string, asked: number) {
  const took = Date.now() - asked;
  if (took < 0 || took > quickest) return;
  quickest = took;
  ahead = Date.parse(now) - (asked + took / 2);
}

/** The open connection that brings every live sample, at once or only every so many milliseconds. */
export async function openLive(signal: AbortSignal, every?: number) {
  const response = await openFetch(
    `${getServer()}/v1/live/stream${every ? `?every=${every}` : ''}`,
    {
      headers: { Cookie: await auth.getCookie() },
      credentials: 'omit',
      signal,
    },
  );
  if (!response.ok || !response.body) throw new Error(`The server answered ${response.status}`);
  return response.body;
}

/** While somebody keeps asking, the watch reports every few seconds. */
export async function getLive(): Promise<Live[]> {
  const asked = Date.now();
  const { now, watches } = (await (await call('/v1/live')).json()) as {
    now: string;
    watches: (Omit<Live, 'ageSeconds'> & { at: string })[];
  };
  answered(now, asked);
  return watches.map(({ at, ...watch }) => ({
    ...watch,
    ageSeconds: (Date.parse(now) - Date.parse(at)) / 1_000,
  }));
}

/** True if the watch got it. Somebody has to be listening to it. */
export async function vibrate(strength: number): Promise<boolean> {
  const { arrived } = await (await call('/v1/live/vibrate', 'POST', { strength })).json();
  return arrived as boolean;
}

export async function getLabels(from: Date, to: Date): Promise<Label[]> {
  const query = `from=${from.toISOString()}&to=${to.toISOString()}`;
  const { labels } = await (await call(`/v1/labels?${query}`)).json();
  return labels as Label[];
}

export const saveLabel = async ({ id, ...label }: Label): Promise<void> => {
  await call(`/v1/labels/${id}`, 'PUT', label);
};

export const deleteLabel = async (id: string): Promise<void> => {
  await call(`/v1/labels/${id}`, 'DELETE');
};

export type Kind = 'app' | 'screen' | 'place' | 'note';

/** Something the phone adds: an app in front, the screen on, a place or a note. */
export interface Activity {
  kind: Kind;
  name: string;
  startsAt: string;
  /** Null while someone is still at the place. */
  endsAt: string | null;
}

export async function getActivity(from: Date, to: Date): Promise<Activity[]> {
  const query = `from=${from.toISOString()}&to=${to.toISOString()}`;
  const { activity } = await (await call(`/v1/activity?${query}`)).json();
  return activity as Activity[];
}

export const sendActivity = async (items: Activity[]): Promise<void> => {
  await call('/v1/activity', 'POST', { items });
};

/** Deletes everything of one kind, or only what started at that moment. */
export const deleteActivity = async (kind: Kind, at?: string): Promise<void> => {
  await call(`/v1/activity?kind=${kind}${at ? `&at=${at}` : ''}`, 'DELETE');
};

export const removeDevice = async (id: string): Promise<void> => {
  await call(`/v1/devices/${id}`, 'DELETE');
};

/** Lets the watch that shows this code into the account. */
export async function pairWatch(code: string): Promise<void> {
  // Looking the code up first ties it to this account. Only then can it be approved.
  const found = await auth.device({ query: { user_code: code } });
  if (found.error) throw new Error('That code is not right, or it ran out');
  const approved = await auth.device.approve({ userCode: code });
  if (approved.error) throw new Error('That code is not right, or it ran out');
}

/** What the page with the 3D body knows about someone's shape. */
export type Shape = Record<string, string | number | null>;

export async function getShape(): Promise<Shape | null> {
  return ((await (await call('/v1/body')).json()) as { shape: Shape | null }).shape;
}

export const saveShape = async (shape: Shape): Promise<void> => {
  await call('/v1/body', 'PUT', shape);
};
