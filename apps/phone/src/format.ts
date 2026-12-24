import type { Day } from './api';

/** Samples a second, to turn a count of samples into recorded time. */
const RATES: Record<string, [label: string, perSecond: number]> = {
  ppg: ['Light signal', 25],
  accelerometer: ['Motion', 25],
  heart_rate: ['Heart rate', 1],
  gyroscope: ['Rotation', 25],
};

const COUNTS: Record<string, string> = {
  beats: 'heartbeats',
  ecg: 'ECG samples',
  ppg_100hz: 'fast light samples',
  oxygen: 'oxygen readings',
  skin_temperature: 'skin temperature readings',
};

export function duration(seconds: number) {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function dayLines({ streams }: Day): { label: string; value: string }[] {
  const timed = Object.entries(RATES)
    .filter(([name]) => streams[name])
    .map(([name, [label, rate]]) => ({ label, value: duration(streams[name]! / rate) }));
  const counted = Object.entries(COUNTS)
    .filter(([name]) => streams[name])
    .map(([name, label]) => ({
      label: label[0]!.toUpperCase() + label.slice(1),
      value: streams[name]!.toLocaleString('en-US'),
    }));
  return [...timed, ...counted];
}

export const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;

export function dayName(day: string) {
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
