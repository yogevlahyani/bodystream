/**
 * Turns height, weight, body fat, age and gender into a body.
 *
 * The body is MakeHuman's average adult plus a mix of nine bodies, from thin to heavy and from soft
 * to muscular. The mix is the one whose volume and body fat come out as asked. Volume is weight
 * divided by density, and density follows from body fat (Siri, 1961). The body fat of the nine was
 * worked out from their neck, waist and hips (the US Navy's formula) by scripts/make-body.py.
 */
export interface Measures {
  /** Other gets the male body and the male estimate. */
  gender: 'female' | 'male' | 'other';
  /** Centimetres. */
  height: number;
  /** Kilograms. */
  weight: number;
  /** Percent. Without it, it is estimated from the other four. */
  bodyFat: number | null;
  age: number;
}

export type Point = [x: number, y: number, z: number];

export interface Model {
  vertices: number;
  joints: string[];
  index: Uint16Array;
  shapes: Map<string, { scale: number; steps: Int16Array }>;
  /** Litres and percent of body fat of each of the nine. */
  corners: { name: string | null; litres: number; fat: number }[];
  /** How much each vertex belongs to a forearm, -127 to 127. Left is above zero. */
  forearm: Int8Array;
  /** How much it belongs to an arm, 0 to 127. */
  arm: Int8Array;
}

export interface Body {
  positions: Float32Array;
  joints: Record<string, Point>;
  bodyFat: number;
  /** False if no such body can be drawn. This is then the nearest one. */
  exact: boolean;
}

export function readModel(file: ArrayBuffer): Model {
  const size = new DataView(file).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, size))) as {
    vertices: number;
    triangles: number;
    joints: string[];
    shapes: ({ name: string; scale: number } | null)[];
    corners: [litres: number, fat: number][];
  };
  let at = 4 + size;
  const index = new Uint16Array(file, at, head.triangles * 3);
  at += index.byteLength;
  const length = (head.vertices + head.joints.length) * 3;
  const shapes: Model['shapes'] = new Map();
  for (const shape of head.shapes) {
    if (!shape) continue;
    shapes.set(shape.name, { scale: shape.scale, steps: new Int16Array(file, at, length) });
    at += length * 2;
  }
  return {
    vertices: head.vertices,
    joints: head.joints,
    index,
    shapes,
    corners: head.corners.map(([litres, fat], i) => ({
      name: head.shapes[i + 2]?.name ?? null,
      litres,
      fat,
    })),
    forearm: new Int8Array(file, at, head.vertices),
    arm: new Int8Array(file, at + head.vertices, head.vertices),
  };
}

/** Deurenberg, 1991. For adults, give or take 4 percent. */
export function estimateBodyFat({ gender, height, weight, age }: Omit<Measures, 'bodyFat'>) {
  const bmi = weight / (height / 100) ** 2;
  return Math.min(60, Math.max(3, 1.2 * bmi + 0.23 * age - (gender === 'female' ? 5.4 : 16.2)));
}

/** Of all mixes with this volume and body fat, the most even one. Outside the nine, the nearest. */
function mix(corners: Model['corners'], litres: number, fat: number) {
  const rows = corners.map((c) => [(c.litres - litres) / 20, (c.fat - fat) / 10] as const);
  let [a, b] = [0, 0];
  let shares: number[] = [];
  for (let step = 0; step < 60; step++) {
    const powers = rows.map(([x, y]) => a * x + b * y);
    const top = Math.max(...powers);
    const raw = powers.map((power) => Math.exp(power - top));
    const sum = raw.reduce((x, y) => x + y);
    shares = raw.map((x) => x / sum);
    const KEEP = 1e-3;
    let [ga, gb, aa, ab, bb] = [KEEP * a, KEEP * b, KEEP, 0, KEEP];
    const [ma, mb] = [0, 1].map((k) => rows.reduce((t, row, i) => t + shares[i]! * row[k]!, 0));
    rows.forEach(([x, y], i) => {
      const [dx, dy, share] = [x - ma!, y - mb!, shares[i]!];
      aa += share * dx * dx;
      ab += share * dx * dy;
      bb += share * dy * dy;
    });
    ga += ma!;
    gb += mb!;
    const det = aa * bb - ab * ab;
    const [da, db] = [(bb * ga - ab * gb) / det, (aa * gb - ab * ga) / det];
    const slow = Math.min(1, 4 / Math.hypot(da, db));
    a -= slow * da;
    b -= slow * db;
    if (Math.hypot(da, db) < 1e-6) break;
  }
  return shares;
}

export function volume(positions: Float32Array, index: Uint16Array) {
  let six = 0;
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i]! * 3, index[i + 1]! * 3, index[i + 2]! * 3];
    const [ax, ay, az] = [positions[a]!, positions[a + 1]!, positions[a + 2]!];
    const [bx, by, bz] = [positions[b]!, positions[b + 1]!, positions[b + 2]!];
    const [cx, cy, cz] = [positions[c]!, positions[c + 1]!, positions[c + 2]!];
    six += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  return (six / 6) * 1_000;
}

export function makeBody(model: Model, measures: Measures): Body {
  const { height, weight, age } = measures;
  const bodyFat = measures.bodyFat ?? estimateBodyFat(measures);
  const litres = (weight * (bodyFat + 450)) / 495;
  const all = new Float32Array((model.vertices + model.joints.length) * 3);
  const positions = all.subarray(0, model.vertices * 3);

  const add = (name: string, share: number) => {
    const { scale, steps } = model.shapes.get(name)!;
    for (let i = 0; i < all.length; i++) all[i]! += share * scale * steps[i]!;
  };
  const reach = () => {
    let [low, high] = [Infinity, -Infinity];
    for (let i = 1; i < positions.length; i += 3) {
      low = Math.min(low, positions[i]!);
      high = Math.max(high, positions[i]!);
    }
    return { low, tall: high - low };
  };
  const start = (shares: number[]) => {
    all.fill(0);
    add('base', 1);
    // MakeHuman's young adult is 25 and its old one 90.
    add('old', Math.min(1, Math.max(0, (age - 25) / 65)));
    shares.forEach((share, i) => {
      const { name } = model.corners[i]!;
      if (name) add(name, share);
    });
  };

  const even = model.corners.map(() => 1 / 9);
  start(even);
  const usual = reach().tall;
  const change = height / 100 - usual;
  const kind = change < 0 ? 'min' : 'max';
  add(kind, 1);
  const share = change / (reach().tall - usual);

  let asked = litres * (usual / (height / 100)) ** 2.3;
  let made = 0;
  for (let round = 0; round < 8; round++) {
    start(mix(model.corners, asked, bodyFat));
    add(kind, share);
    const scale = height / 100 / reach().tall;
    for (let i = 0; i < all.length; i++) all[i]! *= scale;
    made = volume(positions, model.index);
    if (Math.abs(made / litres - 1) < 0.002) break;
    asked = Math.min(300, Math.max(10, asked * (litres / made)));
  }
  // The rest of the way in width and depth, as far as that still looks like a person.
  const wide = Math.sqrt(Math.min(1.25, Math.max(0.8, litres / made)));
  const { low } = reach();
  for (let i = 0; i < all.length; i += 3) {
    all[i]! *= wide;
    all[i + 1]! -= low;
    all[i + 2]! *= wide;
  }
  const joints = Object.fromEntries(
    model.joints.map((name, i) => {
      const at = (model.vertices + i) * 3;
      return [name, [all[at]!, all[at + 1]!, all[at + 2]!] satisfies Point];
    }),
  );
  return { positions, joints, bodyFat, exact: Math.abs(made / litres - 1) < 0.05 };
}
