import type { Body, Model, Point } from './shape.js';

/**
 * Where a muscle lies under the skin, 0 to 1, for one point of it. Measured along the bones, so that
 * it fits every body. Lengths are in metres of a body 1.75 m tall. Only a sketch: real ones overlap.
 */
interface Spot {
  /** Sideways from the middle, up, and which way the skin faces: out, up and to the front. */
  x: number;
  y: number;
  out: number;
  up: number;
  front: number;
  /** How much it belongs to the arm. */
  arm: number;
  /** From 0 to 1 along the upper arm, the forearm, the thigh and the shin. */
  upperArm: number;
  forearm: number;
  thigh: number;
  shin: number;
  /** How far the shoulder joint is. */
  shoulder: number;
}

const rise = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
const band = (from: number, to: number, x: number, soft: number) =>
  rise(from - soft, from + soft, x) * rise(to + soft, to - soft, x);
/** Along a bone, and shorter where the skin turns away, so that the ends are round. */
const belly = (from: number, to: number, x: number, way: number) =>
  rise(0, 0.45, way) * band(from + 0.12 * (1 - way), to - 0.12 * (1 - way), x, 0.05);
/** Inside an oval around a point of the trunk. A higher power makes it more of a rectangle. */
const oval = (s: Spot, x: number, y: number, wide: number, high: number, power = 2) =>
  (1 - s.arm) *
  rise(1.25, 0.75, Math.abs((s.x - x) / wide) ** power + Math.abs((s.y - y) / high) ** power);
const faces = (way: number) => rise(0, 0.45, way);

/** SparkyFitness' names. */
export const MUSCLES: Record<string, (spot: Spot) => number> = {
  abdominals: (s) => oval(s, 0, 1.09, 0.09, 0.125, 3) * faces(s.front),
  abductors: (s) => oval(s, 0.17, 0.93, 0.08, 0.075) * rise(0.45, 0.8, s.out),
  adductors: (s) => band(0.08, 0.5, s.thigh, 0.08) * rise(0.35, 0.75, -s.out),
  biceps: (s) => s.arm * belly(0.28, 0.95, s.upperArm, s.front),
  calves: (s) => belly(0.02, 0.56, s.shin, Math.min(1, 0.15 - s.front)),
  chest: (s) => oval(s, 0.082, 1.31 + 0.3 * s.x, 0.088, 0.075, 2.4) * faces(s.front),
  forearms: (s) => s.arm * band(0.08, 0.62, s.forearm, 0.08),
  glutes: (s) => oval(s, 0.085, 0.915, 0.095, 0.085, 2.4) * faces(-s.front),
  hamstrings: (s) => belly(0.14, 0.94, s.thigh, -s.front),
  lats: (s) =>
    oval(s, 0.03 + 0.42 * (s.y - 1.03), 1.2, 0.07, 0.125, 2.6) * rise(0.3, -0.1, s.front),
  'lower back': (s) => oval(s, 0, 1.07, 0.065, 0.085, 2.6) * faces(-s.front),
  'middle back': (s) => oval(s, 0, 1.325, 0.1, 0.085, 2.6) * faces(-s.front),
  neck: (s) => oval(s, 0, 1.535, 0.09, 0.04, 3) * rise(-0.3, 0.1, s.front),
  quadriceps: (s) => belly(0.08, 0.92, s.thigh, s.front),
  shoulders: (s) => rise(0.1, 0.07, s.shoulder) * rise(-0.25, 0.15, s.out + 0.4 * s.up),
  traps: (s) => oval(s, 0, 1.49 - 0.45 * s.x, 0.15, 0.075, 2.4) * rise(0.25, -0.1, s.front),
  triceps: (s) => s.arm * belly(0.16, 0.95, s.upperArm, -s.front),
};

/** Working sets by muscle. The page also gets names that the body has no place for. */
export type Sets = Record<string, number>;

/** This many sets, or more, glow the most. */
const MOST = 10;

/** How strongly each point of the skin glows, 0 to 1. */
export function glow(body: Body, normals: ArrayLike<number>, model: Model, sets: Sets) {
  const { positions, joints } = body;
  const lit = Object.entries(MUSCLES)
    .filter(([name]) => sets[name])
    .map(([name, where]) => [where, 0.35 + 0.65 * Math.min(1, sets[name]! / MOST)] as const);
  const made = new Float32Array(model.vertices);
  if (lit.length === 0) return made;
  const [low, high] = [joints['pelvis']![1], joints['neck']![1]];
  const size = (high - low) / (BASE_NECK - BASE_PELVIS);
  for (let i = 0; i < made.length; i++) {
    const [x, y, z] = [0, 1, 2].map((k) => positions[i * 3 + k]!) as Point;
    const side = x < 0 ? -1 : 1;
    const joint = (name: string) => joints[`${side < 0 ? 'r' : 'l'}-${name}`]!;
    /** Above the hips along the spine, and below them along the leg, both as in the base body. */
    const along = (from: string, to: string) => {
      const [a, b] = [joint(from), joint(to)];
      const bone = [0, 1, 2].map((k) => b[k]! - a[k]!) as Point;
      const long = bone[0] ** 2 + bone[1] ** 2 + bone[2] ** 2;
      return ((x - a[0]) * bone[0] + (y - a[1]) * bone[1] + (z - a[2]) * bone[2]) / long;
    };
    const shoulder = joint('shoulder');
    const arm = model.arm[i]! / 127;
    const leg = arm < 0.5 && y < joint('upper-leg')[1];
    const spot: Spot = {
      x: Math.abs(x) / size,
      y: BASE_PELVIS + (y - low) / size,
      out: normals[i * 3]! * side,
      up: normals[i * 3 + 1]!,
      front: normals[i * 3 + 2]!,
      arm,
      upperArm: along('shoulder', 'elbow'),
      forearm: along('elbow', 'hand'),
      thigh: leg ? along('upper-leg', 'knee') : -1,
      shin: leg ? along('knee', 'ankle') : -1,
      shoulder: Math.hypot(x - shoulder[0], y - shoulder[1], z - shoulder[2]) / size,
    };
    for (const [where, strength] of lit) made[i] = Math.max(made[i]!, strength * where(spot));
  }
  return made;
}

const BASE_PELVIS = 0.938;
const BASE_NECK = 1.502;
