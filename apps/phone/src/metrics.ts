import type { Read, Samples } from '@bodystream/live';
import type { Average, Averages } from './api';
import { clock } from './format';

export interface Metric {
  /** The server's name for it. */
  name: string;
  label: string;
  unit: string;
  digits: number;
  /** From the server's unit to this one. */
  scale?: number;
  /** An amount, drawn as bars from zero. The others are drawn from their lowest to their highest. */
  amount?: true;
  /** The value of this moment, from the newest samples, in this unit. */
  live?: (newest: Record<string, number[]>, samples?: Samples) => number | null | undefined;
}

/** Samsung counts 4,096 for the pull of the earth. */
const PULL = 4_096;
const DEGREES = 180 / Math.PI;
const size = (values: number[]) => Math.hypot(...values);

/** 1 is a good reading. Without one the watch says 0, or a number that means nothing. */
const pulse = ([bpm, status]: number[] = []) => (status === 1 && bpm) || null;

const force: Read = ([, x, y, z]) => Math.hypot(x ?? 0, y ?? 0, z ?? 0) / PULL;

/** How much the last seconds spread, like the server does it for a minute. */
function movement(samples?: Samples) {
  const line = samples?.line('accelerometer', force, 3_000, 75).filter((g) => g !== null) ?? [];
  if (line.length < 10) return null;
  const mean = line.reduce((a, b) => a + b, 0) / line.length;
  return Math.sqrt(line.reduce((sum, g) => sum + (g - mean) ** 2, 0) / line.length);
}

/** Said wherever the breathing rate is shown. */
export const ESTIMATED =
  'Breathing is an estimate from your wrist, made only while your arm is still. It is not a medical measurement.';

/** In the order in which they are shown. */
export const METRICS: Metric[] = [
  {
    name: 'heart_rate',
    label: 'Heart rate',
    unit: 'bpm',
    digits: 0,
    live: ({ heart_rate }) => pulse(heart_rate),
  },
  {
    name: 'movement',
    label: 'Movement',
    unit: 'g',
    digits: 3,
    scale: 0.001,
    amount: true,
    live: (_, samples) => movement(samples),
  },
  {
    name: 'skin_temperature',
    label: 'Skin temperature',
    unit: '°C',
    digits: 1,
    live: ({ skin_temperature }) => skin_temperature?.[0] || null,
  },
  {
    name: 'breathing_rate',
    label: 'Breathing',
    unit: 'a minute',
    digits: 0,
    live: ({ breathing }) => breathing?.[0],
  },
  { name: 'steps', label: 'Steps', unit: '', digits: 0, amount: true },
  { name: 'heart_rate_variability', label: 'Heart variability', unit: 'ms', digits: 0 },
  { name: 'blood_oxygen', label: 'Blood oxygen', unit: '%', digits: 0 },
  {
    name: 'rotation',
    label: 'Rotation',
    unit: '°/s',
    digits: 0,
    scale: DEGREES,
    amount: true,
    live: ({ gyroscope }) => gyroscope && size(gyroscope) * DEGREES,
  },
  {
    name: 'light',
    label: 'Room light',
    unit: 'lux',
    digits: 0,
    amount: true,
    live: ({ light }) => light?.[0],
  },
  {
    name: 'air_pressure',
    label: 'Air pressure',
    unit: 'hPa',
    digits: 1,
    live: ({ pressure }) => pressure?.[0] || null,
  },
  {
    name: 'ambient_temperature',
    label: 'Air at the wrist',
    unit: '°C',
    digits: 1,
    live: ({ skin_temperature }) => skin_temperature?.[1] || null,
  },
];

/** 1,234.5, already in this metric's unit. */
export const plain = ({ digits }: Metric, value: number) =>
  value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

const withUnit = (metric: Metric, words: string) =>
  metric.unit === '%' ? `${words}%` : `${words} ${metric.unit}`.trim();

/** A value of the server, in words. */
export const words = (metric: Metric, value: number) =>
  withUnit(metric, plain(metric, value * (metric.scale ?? 1)));

/** 52 to 141 bpm, or null if there is nothing between. */
export function range(metric: Metric, average: Average) {
  if (!average) return null;
  const [low, high] = [average[1], average[2]].map((value) =>
    value === null ? null : plain(metric, value * (metric.scale ?? 1)),
  );
  return low == null || high == null || low === high ? null : withUnit(metric, `${low} to ${high}`);
}

export interface Reading {
  value: string | null;
  detail: string;
  live: boolean;
}

/** What a card says: the value of this moment, or else the last one of today and when that was. */
export function reading(
  metric: Metric,
  newest: Record<string, number[]> | undefined,
  samples: Samples | undefined,
  today: Averages | undefined,
  from: Date,
  every: number,
): Reading {
  const { whole = null, rows = [] } = today?.metrics[metric.name] ?? {};
  if (metric.name === 'steps')
    return { value: whole && words(metric, whole[0]), detail: 'Today', live: false };
  const between = range(metric, whole);
  const now = newest && metric.live?.(newest, samples);
  if (now != null)
    return {
      value: withUnit(metric, plain(metric, now)),
      detail: between ? `Today ${between}` : 'Now',
      live: true,
    };
  const last = rows.findLastIndex((row) => row !== null);
  if (last < 0) return { value: null, detail: today ? 'Nothing today' : '', live: false };
  const at = clock(from.getTime() + last * every * 60_000);
  return { value: words(metric, rows[last]![0]), detail: `Around ${at}`, live: false };
}
