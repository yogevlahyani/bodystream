import type { LiveMessage, Sample } from '@bodystream/live';

/** What one minute says. Null where too little usable data came in. */
export interface Minute {
  /** Unix time in minutes, by the watch's clock. */
  minute: number;
  /** Beats per minute: average, lowest and highest. */
  heart: { average: number; min: number; max: number } | null;
  /** The spread of the acceleration in milli-g, as on the server. */
  movement: number | null;
}

const MINUTE = 60_000;
const COUNTS_PER_MG = 4.09594;
/** Samples arrive unevenly, so a minute stays open for a moment. */
const LATE_MILLIS = 5_000;
/** Of the 12 five-second pieces of a minute. */
const ENOUGH = 6;
/** A spread this big within a few seconds is a turn or an arm that moves, not a breath. */
const MOVED_MG = 40;
const MOVED_MILLIS = 3_000;

class Values {
  private slots = new Set<number>();
  values: number[] = [];
  add(time: number, value: number) {
    this.slots.add(Math.floor((time % MINUTE) / 5_000));
    this.values.push(value);
  }
  get enough() {
    return this.slots.size >= ENOUGH;
  }
  get average() {
    return this.values.reduce((sum, value) => sum + value, 0) / this.values.length;
  }
  get spread() {
    const { average } = this;
    return Math.sqrt(
      this.values.reduce((sum, value) => sum + (value - average) ** 2, 0) / this.values.length,
    );
  }
}

/** Turns the live samples into minutes. All times are the watch's, so a replay can run faster. */
export class Minutes {
  private open = new Map<number, { heart: Values; force: Values }>();
  private done = -Infinity;
  private recent: { time: number; mg: number }[] = [];
  /** The newest sample's time. */
  now = -Infinity;
  private without: [from: number, to: number] = [0, 0];
  /** When the wrist last moved. */
  movedAt = -Infinity;

  /** Returns the minutes that this message completed, oldest first. */
  add({ streams }: LiveMessage): Minute[] {
    for (const [time, bpm, status] of streams['heart_rate'] ?? [])
      if (status === 1 && bpm) this.at(time)?.heart.add(time, bpm);
    for (const sample of streams['accelerometer'] ?? []) this.force(sample);
    const finished: Minute[] = [];
    for (const minute of [...this.open.keys()].sort((a, b) => a - b)) {
      if ((minute + 1) * MINUTE + LATE_MILLIS > this.now) break;
      const { heart, force } = this.open.get(minute)!;
      this.open.delete(minute);
      this.done = minute;
      finished.push({
        minute,
        heart: heart.enough
          ? {
              average: heart.average,
              min: Math.min(...heart.values),
              max: Math.max(...heart.values),
            }
          : null,
        movement: force.enough ? force.spread : null,
      });
    }
    return finished;
  }

  /** Samples of a moment when the watch itself vibrates say nothing about the person. */
  leaveOut(from: number, to: number) {
    this.without = [from, to];
  }

  private at(time: number) {
    this.now = Math.max(this.now, time);
    if (time >= this.without[0] && time < this.without[1]) return undefined;
    const minute = Math.floor(time / MINUTE);
    if (minute <= this.done) return undefined;
    let found = this.open.get(minute);
    if (!found) this.open.set(minute, (found = { heart: new Values(), force: new Values() }));
    return found;
  }

  private force([time, x, y, z]: Sample) {
    if (x == null || y == null || z == null) return;
    const mg = Math.hypot(x, y, z) / COUNTS_PER_MG;
    const minute = this.at(time);
    if (!minute) return;
    minute.force.add(time, mg);
    this.recent.push({ time, mg });
    this.recent = this.recent.filter((one) => one.time > time - MOVED_MILLIS);
    const all = this.recent.map((one) => one.mg);
    const average = all.reduce((sum, one) => sum + one, 0) / all.length;
    const spread = Math.sqrt(all.reduce((sum, one) => sum + (one - average) ** 2, 0) / all.length);
    if (all.length > 10 && spread > MOVED_MG) this.movedAt = time;
  }
}
