import { decodeBlock, type Stream } from '@bodystream/blocks';
import { breathing } from '@bodystream/breathing';

/**
 * Per-minute numbers of one block, small enough to keep in the database. A minute can be spread over
 * several blocks, so a row holds sums that can be added up, not averages.
 */
export type MinuteRow = [
  /** Unix time in minutes. */
  minute: number,
  /** The 12 five-second slots of the minute, one bit each: 1 if a usable sample fell into it. */
  slots: number,
  /** Samples that arrived, usable or not. */
  arrived: number,
  used: number,
  sum: number,
  min: number,
  max: number,
  /** Only for movement and heart rate variability. */
  squares: number,
];

const MINUTE = 60_000;
const SLOT = 5_000;
export const SLOTS = 12;
const NO_INT = -2147483648;
/** Raw accelerometer counts per milli-g. */
const COUNTS_PER_MG = 4.09594;

interface MetricInfo {
  stream: string;
  unit: string;
  about: string;
  /**
   * False if the watch reports only changes or single measurements. Then silence doesn't mean that
   * data is missing, and there is no telling how much of the time is covered.
   */
  steady: boolean;
  /** The sample's number, or null if the sensor itself says it is no good. */
  read: (column: (name: string) => number) => number | null;
}

const good = (value: number, ok = true) =>
  ok && Number.isFinite(value) && value !== NO_INT ? value : null;

export const METRICS = {
  heart_rate: {
    stream: 'heart_rate',
    unit: 'beats per minute',
    about: 'heart rate, only readings the sensor calls good',
    steady: true,
    read: (c) => good(c('bpm'), c('status') === 1 && c('bpm') > 0),
  },
  heart_rate_variability: {
    stream: 'beats',
    unit: 'ms (RMSSD)',
    about:
      'variability between neighbouring beats, from the wrist and not an ECG. Meaningful at rest, noisy while moving',
    steady: true,
    read: (c) => good(c('interval_ms'), c('status') === 0),
  },
  breathing_rate: {
    stream: 'ppg',
    unit: 'breaths per minute',
    about:
      'estimated from the light sensor and small movements of the wrist, only while the arm is still. From 8 to 30. Often missing by day, and rarely there while moving',
    steady: true,
    read: (c) => good(c('green'), c('green_status') === 0),
  },
  movement: {
    stream: 'accelerometer',
    unit: 'milli-g',
    about:
      'how much the wrist moves: the spread of acceleration within each minute. Still is a few',
    steady: true,
    read: (c) => good(Math.hypot(c('x'), c('y'), c('z')) / COUNTS_PER_MG - 1000, c('x') !== NO_INT),
  },
  rotation: {
    stream: 'gyroscope',
    unit: 'rad/s',
    about: 'how fast the wrist turns',
    steady: true,
    read: (c) => good(Math.hypot(c('x'), c('y'), c('z'))),
  },
  steps: {
    stream: 'steps',
    unit: 'steps',
    about:
      "the watch's step counter. Steps taken while it wasn't recording count for the minute it started again",
    steady: false,
    read: (c) => good(c('since_boot')),
  },
  skin_temperature: {
    stream: 'skin_temperature',
    unit: '°C',
    about: 'skin on the wrist, not body temperature',
    steady: false,
    read: (c) => good(c('object'), c('status') === 0),
  },
  ambient_temperature: {
    stream: 'skin_temperature',
    unit: '°C',
    about: 'air around the watch, warmed by the wrist',
    steady: false,
    read: (c) => good(c('ambient'), c('status') === 0),
  },
  light: {
    stream: 'light',
    unit: 'lux',
    about: 'light on the watch. A sleeve covers it',
    steady: false,
    read: (c) => good(c('lux')),
  },
  air_pressure: {
    stream: 'pressure',
    unit: 'hPa',
    about: 'air pressure. It falls by about 0.12 for each metre up',
    steady: true,
    read: (c) => good(c('hpa')),
  },
  blood_oxygen: {
    stream: 'oxygen',
    unit: '%',
    about: 'only when the person started a measurement by hand',
    steady: false,
    read: (c) => good(c('spo2'), c('status') === 2 && c('spo2') > 0),
  },
} satisfies Record<string, MetricInfo>;

export type Metric = keyof typeof METRICS;
export const METRIC_NAMES = Object.keys(METRICS) as [Metric, ...Metric[]];
export const metricInfo = (metric: Metric): MetricInfo => METRICS[metric];
export type Minutes = Partial<Record<Metric, MinuteRow[]>>;

const round = (value: number) => Math.round(value * 1000) / 1000;

/** Adds a row's numbers to another's. The minute stays. */
export function add(to: MinuteRow, row: MinuteRow) {
  // Without usable samples min and max are only placeholders.
  if (row[3] > 0) {
    to[5] = to[3] > 0 ? Math.min(to[5], row[5]) : row[5];
    to[6] = to[3] > 0 ? Math.max(to[6], row[6]) : row[6];
  }
  to[1] |= row[1];
  to[2] += row[2];
  to[3] += row[3];
  to[4] += row[4];
  to[7] += row[7];
}

export function addRow(rows: Map<number, MinuteRow>, row: MinuteRow) {
  const old = rows.get(row[0]);
  if (old) add(old, row);
  else rows.set(row[0], [...row]);
}

const one = (t: number, value: number | null, squares = 0): MinuteRow => {
  const minute = Math.floor(t / MINUTE);
  if (value === null) return [minute, 0, 1, 0, 0, 0, 0, 0];
  const slot = Math.floor((t - minute * MINUTE) / SLOT);
  return [minute, 1 << slot, 1, 1, value, value, value, squares];
};

function plain(stream: Stream, info: MetricInfo, squared: boolean) {
  const rows = new Map<number, MinuteRow>();
  let i = 0;
  const column = (name: string) => stream.data[name]?.[i] ?? NaN;
  for (; i < stream.count; i++) {
    const value = info.read(column);
    addRow(rows, one(stream.data['t']![i]!, value, squared && value !== null ? value * value : 0));
  }
  return rows;
}

/**
 * RMSSD needs the difference between each beat and the one before. `used` and `squares` are about
 * those differences, and `sum`, `min` and `max` are too, though nothing reads them.
 */
function beats(stream: Stream, info: MetricInfo) {
  const rows = new Map<number, MinuteRow>();
  let i = 0;
  let at = 0;
  let last: { t: number; at: number; interval: number | null } | undefined;
  const column = (name: string) => stream.data[name]?.[i] ?? NaN;
  for (; i < stream.count; i++) {
    const t = stream.data['t']![i]!;
    const read = info.read(column);
    const interval = read !== null && read >= 300 && read <= 2000 ? read : null;
    // With the screen off, all beats of a batch have the time of the first. Lay them out in a row.
    const raw = column('interval_ms');
    at = last?.t === t ? at + (raw > 0 && raw < 5_000 ? raw : 0) : t;
    const before = last && Math.abs(at - last.at) < 3_000 ? last.interval : null;
    const step = interval !== null && before !== null ? interval - before : null;
    // A jump of more than a fifth is a missed or an extra beat, not the heart.
    const usable = step !== null && Math.abs(step) <= before! / 5 ? step : null;
    addRow(rows, one(at, usable, usable === null ? 0 : usable * usable));
    last = { t, at, interval };
  }
  return rows;
}

/** One answer for each five seconds, or none where the breathing can't be read. */
function breaths(ppg: Stream, info: MetricInfo, accelerometer: Stream | undefined) {
  const rows = new Map<number, MinuteRow>();
  const motion = accelerometer?.data;
  let i = 0;
  const column = (name: string) => ppg.data[name]?.[i] ?? NaN;
  const green: number[] = [];
  for (; i < ppg.count; i++) green.push(info.read(column) ?? NaN);
  const axis = (name: string) =>
    (motion?.[name] ?? []).map((count) => (count === NO_INT ? NaN : count / COUNTS_PER_MG));
  const answers = breathing(
    { t: ppg.data['t']!, green },
    { t: motion?.['t'] ?? [], x: axis('x'), y: axis('y'), z: axis('z') },
  );
  for (const { t, rate } of answers) addRow(rows, one(t, rate));
  return rows;
}

/** What a block says about each minute. Streams it doesn't know are left out. */
export function summarize(bytes: Uint8Array): Minutes {
  const streams = new Map(decodeBlock(bytes).map((s) => [s.name, s]));
  const minutes: Minutes = {};
  for (const metric of METRIC_NAMES) {
    const info = metricInfo(metric);
    const stream = streams.get(info.stream);
    if (!stream) continue;
    const rows =
      metric === 'heart_rate_variability'
        ? beats(stream, info)
        : metric === 'breathing_rate'
          ? breaths(stream, info, streams.get('accelerometer'))
          : plain(stream, info, metric === 'movement');
    minutes[metric] = [...rows.values()].map((row) => row.map(round) as MinuteRow);
  }
  return minutes;
}
