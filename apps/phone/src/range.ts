/** From one moment to another, in Unix milliseconds. */
export interface Range {
  from: number;
  to: number;
}

const MINUTE = 60_000;
/** What one step of a finger can be: from a second to a day. */
const STEPS = [1, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1_800, 3_600, 7_200, 86_400];
/** No server row is shorter than a minute, so closer than this shows nothing new. */
const CLOSEST = 10 * MINUTE;
const ROWS = 96;

export const lengthOf = ({ from, to }: Range) => to - from;

/** The moment under a point of a chart, on the finest round step that a finger can hit there. */
export function momentAt(x: number, width: number, shown: Range) {
  const one = lengthOf(shown) / Math.max(1, width);
  const step = (STEPS.find((seconds) => seconds * 1_000 >= one) ?? STEPS.at(-1)!) * 1_000;
  const inside = Math.max(0, Math.min(width, x));
  // Counted from the start of what is shown, which is a whole minute, and so in any time zone.
  const at = shown.from + Math.round((inside * one) / step) * step;
  return Math.min(at, shown.to, Math.floor(Date.now() / 1_000) * 1_000);
}

export const placeOf = (at: number, width: number, shown: Range) =>
  Math.max(0, Math.min(1, (at - shown.from) / lengthOf(shown))) * width;

/** A little more than the range, but not beyond [all]. All its quarters are at round times. */
export function closer(range: Range, all: Range): Range {
  const wanted = Math.max(CLOSEST, lengthOf(range) * 1.5);
  const unit = wanted < 60 * MINUTE ? MINUTE : 5 * MINUTE;
  const length = Math.min(lengthOf(all), Math.ceil(wanted / (4 * unit)) * 4 * unit);
  const start = Math.floor(((range.from + range.to) / 2 - length / 2) / unit) * unit;
  const from = Math.max(all.from, Math.min(all.to - length, start));
  return { from, to: from + length };
}

/** The same length, one step on. */
export function moved(shown: Range, by: -1 | 1, all: Range): Range {
  const length = lengthOf(shown);
  const from = Math.max(all.from, Math.min(all.to - length, shown.from + by * length));
  return { from, to: from + length };
}

/** Minutes in a row, for a chart that a phone has room for. */
export const rowMinutes = (shown: Range) => Math.max(1, Math.ceil(lengthOf(shown) / ROWS / MINUTE));

/** Also for something that has no length. */
export const isIn = (each: Range, shown: Range) => each.to >= shown.from && each.from < shown.to;
