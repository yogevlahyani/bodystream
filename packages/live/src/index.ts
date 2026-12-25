/** One sample: its time by the watch's clock, then the columns that the README lists. */
export type Sample = readonly [time: number, ...values: (number | null)[]];

/** One piece of the live stream. The README explains it. */
export interface LiveMessage {
  watch: string;
  sentAt: number;
  /** What to add to a watch time to get the server's time. */
  clock: number | null;
  streams: Record<string, Sample[]>;
}

export type Read = (sample: Sample) => number | null;

const KEEP_MILLIS = 15_000;
/** How long one uneven delivery keeps the picture further behind. */
const REMEMBER_MILLIS = 8_000;
/** A longer silence is a pause, for example while the watch has no network. */
const PAUSE_MILLIS = 4_000;
/** How fast the picture may speed up or slow down to get closer to the newest sample. */
const GLIDE = 0.1;

class Stream {
  samples: Sample[] = [];
  /** How old the newest sample had become each time before new ones arrived. */
  private ages: { at: number; age: number }[] = [];
  private behind = 0;
  private movedAt = 0;

  add(fresh: Sample[], now: number) {
    const last = this.samples.at(-1);
    const age = last ? now - last[0] : Infinity;
    const starts = age > PAUSE_MILLIS + this.behind;
    if (starts) this.ages = [];
    if (last) {
      if (!starts) this.ages.push({ at: now, age });
      // The watch's clock was set back.
      if (fresh[0]![0] < last[0] - PAUSE_MILLIS) this.samples = [];
    }
    for (const sample of fresh)
      if (sample[0] >= (this.samples.at(-1)?.[0] ?? -Infinity)) this.samples.push(sample);
    const newest = this.samples.at(-1)![0];
    if (this.ages.length === 0) this.ages.push({ at: now, age: now - fresh[0]![0] });
    this.samples = this.samples.filter(([time]) => time > newest - KEEP_MILLIS);
    this.ages = this.ages.filter(({ at }) => at > now - REMEMBER_MILLIS);
    if (starts) this.behind = this.needed();
  }

  /** Far enough behind that new samples arrive before the picture runs out of them. */
  private needed() {
    return this.ages.length > 0 ? Math.max(...this.ages.map(({ age }) => age)) : this.behind;
  }

  /** The watch time that belongs on the screen now. */
  playhead(now: number) {
    const missing = this.needed() - this.behind;
    const step = GLIDE * Math.max(0, now - this.movedAt);
    // Far off, as after a pause: jump.
    if (Math.abs(missing) > 1_000) this.behind += missing;
    else this.behind += Math.max(-step, Math.min(step, missing));
    this.movedAt = now;
    return now - this.behind;
  }

  get delay() {
    return this.behind;
  }
}

/**
 * The last seconds of one watch's live samples. They arrive unevenly, so what is shown stays a little
 * behind the newest one, just enough to move without stopping.
 */
export class Samples {
  private readonly streams = new Map<string, Stream>();
  private pieces: { at: number; onTheWay: number }[] = [];
  private clock: number | null = null;
  updatedAt = 0;

  add({ sentAt, clock, streams }: LiveMessage, now = Date.now()) {
    this.updatedAt = now;
    this.clock = clock ?? this.clock;
    this.pieces.push({ at: now, onTheWay: now - sentAt });
    this.pieces = this.pieces.filter(({ at }) => at > now - REMEMBER_MILLIS);
    for (const [name, fresh] of Object.entries(streams)) {
      if (fresh.length === 0) continue;
      let stream = this.streams.get(name);
      if (!stream) this.streams.set(name, (stream = new Stream()));
      stream.add(fresh, now);
    }
  }

  /** The values of each stream that belong on the screen now, without their time. */
  newest(now = Date.now()): Record<string, number[]> {
    const all = [...this.streams].map(([name, stream]) => {
      const end = stream.playhead(now);
      const shown = stream.samples.findLast(([time]) => time <= end) ?? stream.samples[0]!;
      const [, ...values] = shown;
      return [name, values.map((value) => value ?? 0)] as const;
    });
    return Object.fromEntries(all);
  }

  /**
   * The line that belongs on the screen now: [points] values over the last [millis], evenly spaced and
   * newest last. Null where there is no sample. [until] is for streams that belong together.
   */
  line(
    name: string,
    read: Read,
    millis: number,
    points: number,
    now = Date.now(),
    until?: number | null,
  ) {
    const stream = this.streams.get(name);
    if (!stream) return [];
    const end = until ?? stream.playhead(now);
    return Array.from({ length: points }, (_, i) =>
      valueAt(stream.samples, read, end - (millis * (points - 1 - i)) / Math.max(1, points - 1)),
    );
  }

  /** One moment for streams that belong together: that of the one that comes in last. Null without any. */
  moment(names: string[], now = Date.now()) {
    const streams = names.flatMap((name) => this.streams.get(name) ?? []);
    return streams.length > 0 ? Math.min(...streams.map((stream) => stream.playhead(now))) : null;
  }

  /** How long before [end] each of a stream's samples happened, newest first. */
  ages(name: string, end: number) {
    const samples = this.streams.get(name)?.samples ?? [];
    return samples
      .filter(([time]) => time <= end)
      .map(([time]) => end - time)
      .reverse();
  }

  /** The value that belongs on the screen now. */
  value(name: string, read: Read, now = Date.now()) {
    return this.line(name, read, 0, 1, now)[0] ?? null;
  }

  /**
   * How it really goes, by the server's clock: how far the picture is behind the watch, how much of
   * that is the way here, and how many samples a second the watch takes. [ahead] is what to add to
   * this phone's time to get the server's.
   */
  measured(name: string, ahead: number) {
    const stream = this.streams.get(name);
    if (!stream || stream.samples.length < 2 || this.clock === null) return null;
    const apart = ahead - this.clock;
    const ways = this.pieces.map(({ onTheWay }) => onTheWay).sort((a, b) => a - b);
    const { samples } = stream;
    return {
      delay: Math.max(0, stream.delay + apart),
      onTheWay: Math.max(0, (ways[Math.floor(ways.length / 2)] ?? 0) + apart),
      perSecond: ((samples.length - 1) * 1_000) / (samples.at(-1)![0] - samples[0]![0]),
    };
  }
}

/** Between two samples it takes the way in the middle, unless they are too far apart. */
function valueAt(samples: Sample[], read: Read, time: number) {
  let low = 0;
  let high = samples.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (samples[middle]![0] <= time) low = middle + 1;
    else high = middle;
  }
  const before = samples[low - 1];
  if (!before) return null;
  const from = read(before);
  const after = samples[low];
  if (!after) return time - before[0] < 1_000 ? from : null;
  const to = read(after);
  const gap = after[0] - before[0];
  if (from === null || to === null || gap > 1_000) return null;
  return from + ((to - from) * (time - before[0])) / gap;
}
