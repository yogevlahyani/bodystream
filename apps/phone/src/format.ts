import type { Day } from './api';

/** One line of a day. Without a value, nothing of it arrived. */
export interface Line {
  label: string;
  value: string | null;
}

type Kind = [stream: string, label: string, perSecond: number];

// Samples a second turn a count of samples into recorded time.
const HEART: Kind[] = [
  ['heart_rate', 'Heart rate', 1],
  ['ppg', 'Light signal', 25],
  ['accelerometer', 'Movement', 25],
];
const MEASURED: Kind[] = [
  ['ecg', 'ECG', 500],
  ['ppg_100hz', 'Fast light', 100],
];
const ALSO: Record<string, string> = {
  beats: 'time between heartbeats',
  magnetometer: 'compass',
  pressure: 'air pressure',
  light: 'room light',
  steps: 'steps',
  worn: 'on or off the wrist',
};

export function duration(seconds: number) {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

const count = (n: number | undefined, one: string) =>
  n ? `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}` : null;

/** What the watch records all day, and what it records only when someone presses the button. */
export function dayLines({ streams }: Day) {
  const time = ([stream, label, perSecond]: Kind): Line => ({
    label,
    value: streams[stream] ? duration(streams[stream] / perSecond) : null,
  });
  const allDay: Line[] = [
    ...HEART.map(time),
    { label: 'Skin temperature', value: count(streams['skin_temperature'], 'reading') },
    time(['gyroscope', 'Rotation', 25]),
  ];
  const measured: Line[] = [
    ...MEASURED.map(time),
    { label: 'Blood oxygen', value: count(streams['oxygen'], 'reading') },
  ];
  const also = Object.keys(ALSO)
    .filter((stream) => streams[stream])
    .map((stream) => ALSO[stream]!);
  return { allDay, measured, also };
}

/** True if data came in, but none from the sensors that need Samsung's SDK. */
export const lacksBodySensors = ({ streams }: Day) =>
  Object.keys(streams).length > 0 &&
  !['heart_rate', 'ppg', 'accelerometer', 'skin_temperature'].some((stream) => streams[stream]);

export const megabytes = (bytes: number) =>
  bytes < 100_000 ? `${Math.ceil(bytes / 1_000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;

/** A calendar day as YYYY-MM-DD, on this phone's clock. */
const dayOf = (date: Date) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-');

export function dayName(day: string, now = new Date()) {
  if (day === dayOf(now)) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day === dayOf(yesterday)) return 'Yesterday';
  // Noon, so that no time zone can push it into another day.
  return new Date(`${day}T12:00:00`).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });
}

export function ago(iso: string | null, now = Date.now()) {
  if (!iso) return 'Nothing received yet';
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'Sent data just now';
  if (minutes < 60) return `Sent data ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `Sent data ${hours} h ago` : `Sent data ${Math.round(hours / 24)} days ago`;
}
