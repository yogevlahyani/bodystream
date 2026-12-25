import type { Day, Label, Recording } from './api';

/** One line of a day. Without a value, nothing of it arrived. */
export interface Line {
  label: string;
  value: string | null;
  /** When it was recorded, newest first. */
  times: { at: string; length: string }[];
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
const ALSO: [stream: string, label: string, perSecond?: number][] = [
  ['pressure', 'Air pressure', 1],
  ['magnetometer', 'Compass', 5],
  // These come only when something changes, so their number says nothing about time.
  ['light', 'Room light'],
  ['beats', 'Time between heartbeats'],
  ['steps', 'Steps'],
  ['worn', 'On or off the wrist'],
  ['watch', 'Battery and screen'],
  ['room_noise', 'Noise in the room'],
  ['room_light', 'Light in the room'],
  ['room_air', 'Air in the room'],
  ['room_co2', 'CO2 in the room'],
];

export function duration(seconds: number) {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

const readings = (n: number) => `${n.toLocaleString('en-US')} reading${n === 1 ? '' : 's'}`;

/** What the watch records all day, and what it records only when someone presses the button. */
export function dayLines({ streams, recordings }: Day) {
  const line = (stream: string, label: string, amount: (count: number) => string): Line => ({
    label,
    value: streams[stream] ? amount(streams[stream]) : null,
    times: (recordings[stream] ?? []).map(({ from, to, count }: Recording) => ({
      at: clock(from) === clock(to) ? clock(from) : `${clock(from)} – ${clock(to)}`,
      length: amount(count),
    })),
  });
  const time = ([stream, label, perSecond]: Kind) =>
    line(stream, label, (count) => duration(count / perSecond));
  const allDay = [
    ...HEART.map(time),
    line('skin_temperature', 'Skin temperature', readings),
    time(['gyroscope', 'Rotation', 25]),
  ];
  const measured = [...MEASURED.map(time), line('oxygen', 'Blood oxygen', readings)];
  const also = ALSO.filter(([stream]) => streams[stream]).map(([stream, label, perSecond]) =>
    perSecond ? time([stream, label, perSecond]) : line(stream, label, readings),
  );
  return { allDay, measured, also };
}

/** The newest values in words. A stream without a sensible value is left out. */
export function liveLines(values: Record<string, number[]>): { label: string; value: string }[] {
  const show = (stream: string, label: string, words: (v: number[]) => string | null) => {
    const value = values[stream] && words(values[stream]);
    return value ? [{ label, value }] : [];
  };
  const size = (v: number[]) => Math.hypot(...v);
  return [
    ...show('heart_rate', 'Heart rate', ([bpm]) => (bpm ? `${bpm} bpm` : 'Measuring')),
    ...show('skin_temperature', 'Skin temperature', ([t]) => (t ? `${t.toFixed(1)} °C` : null)),
    ...show('ppg', 'Light signal', ([green]) => green!.toLocaleString('en-US')),
    // Samsung counts 4,096 for the pull of the earth.
    ...show('accelerometer', 'Movement', (v) => `${(size(v) / 4_096).toFixed(2)} g`),
    ...show('gyroscope', 'Rotation', (v) => `${Math.round((size(v) * 180) / Math.PI)} °/s`),
    ...show('light', 'Room light', ([lux]) => `${Math.round(lux!)} lux`),
    ...show('pressure', 'Air pressure', ([hpa]) => `${Math.round(hpa!)} hPa`),
  ];
}

/** 0.8 s */
export const seconds = (millis: number) => `${(millis / 1_000).toFixed(1)} s`;

const two = (n: number) => String(n).padStart(2, '0');

/** 07:05, or 07:05:09. */
export function clock(at: number | string, seconds = false) {
  const date = new Date(at);
  const minutes = `${two(date.getHours())}:${two(date.getMinutes())}`;
  return seconds ? `${minutes}:${two(date.getSeconds())}` : minutes;
}

/** The moment on that day when the clock shows this, or null if it isn't a time. */
export function parseClock(day: string, typed: string) {
  const found = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(typed.trim());
  if (!found) return null;
  const [hours, minutes, seconds] = [found[1], found[2], found[3] ?? 0].map(Number);
  if (hours! > 23 || minutes! > 59 || seconds! > 59) return null;
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year!, month! - 1, date, hours, minutes, seconds);
}

/** The watch gives up on a label after this long too. */
const LONGEST = 12 * 3_600_000;

export const isRunning = ({ startsAt, endsAt }: Label, now = Date.now()) =>
  endsAt === null && now - Date.parse(startsAt) < LONGEST;

export function labelTime(label: Label) {
  const from = clock(label.startsAt);
  if (label.endsAt) {
    const seconds = (Date.parse(label.endsAt) - Date.parse(label.startsAt)) / 1_000;
    return `${from} – ${clock(label.endsAt)}, ${duration(seconds)}`;
  }
  return isRunning(label) ? `${from} – now` : `${from}, no end`;
}

/** True if data came in, but none from the sensors that need Samsung's SDK. */
export const lacksBodySensors = ({ streams }: Day) =>
  // Every watch has this one. A day with only a room sensor has nothing to miss.
  streams['gyroscope'] !== undefined &&
  !['heart_rate', 'ppg', 'accelerometer', 'skin_temperature'].some((stream) => streams[stream]);

export const megabytes = (bytes: number) =>
  bytes < 100_000 ? `${Math.ceil(bytes / 1_000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;

/** A calendar day as YYYY-MM-DD, on this phone's clock. */
export const dayOf = (date: Date) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(two).join('-');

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

/** The watch sends every half hour, so by now something is off. */
const SILENT = 2 * 3_600_000;

/** Why nothing new comes in, and what to do about it. Null while all is well. */
export function notRecording(lastSeenAt: string | null, recording?: boolean, now = Date.now()) {
  if (recording === false)
    return "Your watch isn't recording. Open Bodystream on it and press Record.";
  if (!lastSeenAt || now - Date.parse(lastSeenAt) < SILENT) return null;
  return 'Your watch has been silent for hours. Open Bodystream on it and check that it says Recording.';
}

export function ago(iso: string | null, now = Date.now()) {
  if (!iso) return 'Nothing received yet';
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'Sent data just now';
  if (minutes < 60) return `Sent data ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `Sent data ${hours} h ago` : `Sent data ${Math.round(hours / 24)} days ago`;
}
