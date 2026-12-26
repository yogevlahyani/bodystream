import type { Minute } from './minutes.js';

/** [which number, threshold, next if not above it, next if above it, 1 if a missing number goes to the first], or the answer. */
type Node = [feature: number, threshold: number, low: number, high: number, missing: number];
export interface Model {
  base: number;
  trees: (Node | number)[][];
}

const LONG = 180;

const present = (values: (number | null)[]) => values.filter((value) => value !== null);
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const spread = (values: number[]) => {
  const average = mean(values);
  return Math.sqrt(mean(values.map((value) => (value - average) ** 2)));
};
function percentile(sorted: number[], part: number) {
  const at = (sorted.length - 1) * part;
  const low = Math.floor(at);
  return sorted[low]! + (sorted[Math.min(low + 1, sorted.length - 1)]! - sorted[low]!) * (at - low);
}

/**
 * The numbers the model looks at, for the last of [minutes], which follow each other without a gap.
 * They only look back, as the night isn't over. NaN is a missing one. `scripts/make-rem` has the
 * same code, and a test compares them.
 */
export function features(minutes: Minute[]): number[] | null {
  const last = minutes.slice(-LONG);
  const heart = last.map((one) => one.heart?.average ?? null);
  const range = last.map((one) => (one.heart ? one.heart.max - one.heart.min : null));
  // Under 2 milli-g it's the sensor's own noise.
  const move = last.map((one) =>
    one.movement === null ? null : Math.log(Math.min(300, Math.max(2, one.movement))),
  );
  const known = present(heart).sort((a, b) => a - b);
  if (known.length < 5) return null;
  const lately = (values: (number | null)[], count: number) => mean(present(values.slice(-count)));
  const three = lately(heart, 3);
  const ten = heart.slice(-10);
  const steps = present(
    ten
      .slice(1)
      .map((value, i) => (value === null || ten[i] == null ? null : Math.abs(value - ten[i]!))),
  );
  const moved = move.slice(-60);
  const big = moved.findLastIndex((value) => value !== null && value > Math.log(15));
  const quarters = percentile(known, 0.75) - percentile(known, 0.25);
  return [
    three - percentile(known, 0.1),
    (three - percentile(known, 0.5)) / Math.max(1.5, quarters),
    spread(present(heart.slice(-5))),
    spread(present(ten)),
    mean(steps),
    lately(range, 3),
    lately(range, 10),
    lately(move, 1),
    lately(move, 3),
    lately(move, 10),
    present(move.slice(-10)).length > 0 ? Math.max(...present(move.slice(-10))) : NaN,
    Math.min(30, big < 0 ? 60 : moved.length - 1 - big),
    three - lately(heart, 30),
  ];
}

/** Guesses from pulse and movement how likely this is dream sleep (REM). */
export class Rem {
  private minutes: Minute[] = [];

  constructor(private readonly model: Model) {}

  /** From 0 to 1, or null where it can't tell. */
  add(minute: Minute): number | null {
    let next = (this.minutes.at(-1)?.minute ?? minute.minute - 1) + 1;
    if (minute.minute < next) return null;
    if (minute.minute - next > LONG) this.minutes = [];
    else
      for (; next < minute.minute; next++)
        this.minutes.push({ minute: next, heart: null, movement: null });
    this.minutes.push(minute);
    this.minutes = this.minutes.slice(-LONG);
    if (!minute.heart || minute.movement === null) return null;
    const values = features(this.minutes);
    return values && this.chance(values);
  }

  chance(values: number[]) {
    let sum = this.model.base;
    for (const tree of this.model.trees) {
      let node = tree[0]!;
      while (typeof node !== 'number') {
        const [feature, threshold, low, high, missing] = node;
        const value = values[feature]!;
        const first = Number.isNaN(value) ? missing === 1 : value <= threshold;
        node = tree[first ? low : high]!;
      }
      sum += node;
    }
    return 1 / (1 + Math.exp(-sum));
  }
}
