/** Pixels. */
export const ROW = 24;
/** How far from the body a finger may land and still be on it. */
const FINGER = 24;
/** So that a body that only breathes keeps the same areas. */
const STEP = 8;

/** Where it starts, from the left and from the top, and how wide and high it is. */
export type Area = [x: number, y: number, width: number, height: number];

/**
 * The areas of the page where there is neither the body nor a button. The app scrolls when a finger
 * lands in one of them. Everywhere else the finger is for this page.
 */
export function freeAreas(
  canvas: HTMLElement,
  body: ([number, number] | undefined)[],
  buttons: Iterable<HTMLElement>,
): Area[] {
  const page = canvas.getBoundingClientRect();
  const taken = [...buttons].map((button) => button.getBoundingClientRect());
  const [width, height] = [innerWidth, innerHeight];
  const areas: Area[] = [];
  for (let y = 0; y < height; y += ROW) {
    const bottom = Math.min(height, y + ROW);
    const busy = taken
      .filter((box) => box.width > 0 && box.top < bottom && box.bottom > y)
      .map(({ left, right }) => [left, right]);
    const first = Math.floor((y - page.top) / ROW);
    // The rows above and below too, since a finger isn't that exact there either.
    const near = [first - 1, first, first + 1, first + 2].flatMap((row) => {
      const span = body[row];
      return span ? [span] : [];
    });
    if (near.length > 0 && y < page.bottom)
      busy.push([
        page.left + Math.min(...near.map(([left]) => left)) - FINGER,
        page.left + Math.max(...near.map(([, right]) => right)) + FINGER,
      ]);
    busy.sort(([a], [b]) => a! - b!);
    let from = 0;
    for (const [left, right] of [...busy, [width, width]] as [number, number][]) {
      const to = Math.floor(left / STEP) * STEP;
      if (to - from > STEP) {
        const above = areas.find(
          (area) => area[0] === from && area[2] === to - from && area[1] + area[3] === y,
        );
        if (above) above[3] += bottom - y;
        else areas.push([from, y, to - from, bottom - y]);
      }
      from = Math.max(from, Math.ceil(right / STEP) * STEP);
    }
  }
  return areas;
}
