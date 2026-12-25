import * as THREE from 'three';
import type { PoseModel, Turn } from './pose.js';
import type { Body, Point } from './shape.js';

/** Four bones for each point, and how much each of them moves it. */
export interface Grip {
  bones: Uint8Array;
  shares: Float32Array;
}

/** `skin.bin`: for each point of the skin four bones, then four shares of 255. */
export function readGrip(file: ArrayBuffer): Grip {
  const all = new Uint8Array(file);
  const count = all.length / 8;
  const [bones, shares] = [new Uint8Array(count * 4), new Float32Array(count * 4)];
  for (let i = 0; i < count; i++) {
    const own = all.subarray(i * 8 + 4, i * 8 + 8);
    const sum = own.reduce((a, b) => a + b, 0);
    for (let k = 0; k < 4; k++) {
      bones[i * 4 + k] = all[i * 8 + k]!;
      shares[i * 4 + k] = own[k]! / sum;
    }
  }
  return { bones, shares };
}

/** Where the bones of the pose model start in MakeHuman's body. */
function starts({ joints, positions }: Body): Record<string, Point> {
  const point = (i: number): Point => [
    positions[i * 3]!,
    positions[i * 3 + 1]!,
    positions[i * 3 + 2]!,
  ];
  const between = (a: Point, b: Point, t: number): Point => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
  const at = (name: string) => joints[name]!;
  const side = (name: 'Left' | 'Right', s: 'l' | 'r') => ({
    [`${name}UpLeg`]: at(`${s}-upper-leg`),
    [`${name}Leg`]: at(`${s}-knee`),
    [`${name}Foot`]: at(`${s}-ankle`),
    [`${name}ToeBase`]: at(`${s}-foot-1`),
    [`${name}Shoulder`]: between(at('neck'), at(`${s}-shoulder`), 0.26),
    [`${name}Arm`]: at(`${s}-shoulder`),
    [`${name}ForeArm`]: at(`${s}-elbow`),
    [`${name}Hand`]: at(`${s}-hand`),
  });
  return {
    Hips: at('pelvis'),
    LowerBack: at('spine-4'),
    Spine: at('spine-2'),
    Spine1: at('spine-1'),
    Neck: at('neck'),
    // MakeHuman puts this one in the middle of two points of the neck.
    Neck1: between(point(246), point(8_263), 0.5),
    Head: at('head'),
    ...side('Left', 'l'),
    ...side('Right', 'r'),
  };
}

/** The bones whose direction differs between MakeHuman's stance and a T-pose, and where they end. */
const LIMBS = { UpLeg: 'Leg', Leg: 'Foot', Arm: 'ForeArm', ForeArm: 'Hand' };
/** From the hips to the skull. */
const TRUNK = ['Hips', 'LowerBack', 'Spine', 'Spine1', 'Neck', 'Neck1', 'Head'];
/** Metres. How sharply the vessels of a limb follow only the skin next to them. */
const NEAR = 0.02;

const clamp = (x: number) => Math.min(1, Math.max(0, x));

/** The bones of one body, and where they carry each part of it. */
export class Bones {
  /** From where a point is in the body that just stands to where it is now, one for each bone. */
  readonly now: THREE.Matrix4[];
  private readonly turns: THREE.Quaternion[];
  private pose: THREE.Quaternion[] | undefined;
  private from: THREE.Vector3[] = [];
  private toT: THREE.Quaternion[] = [];
  private body: Body | undefined;

  constructor(
    private readonly model: PoseModel,
    readonly skin: Grip,
  ) {
    this.now = model.joints.map(() => new THREE.Matrix4());
    this.turns = model.joints.map(() => new THREE.Quaternion());
  }

  private bone(name: string) {
    return this.model.joints.indexOf(name);
  }

  setBody(body: Body) {
    const { model } = this;
    this.body = body;
    const at = starts(body);
    this.from = model.joints.map((name) => new THREE.Vector3(...at[name]!));
    this.toT = model.joints.map((name) => {
      const [side, limb] = /^(Left|Right)(.+)$/.exec(name)?.slice(1) ?? [];
      const own = limb === 'Hand' ? 'ForeArm' : limb;
      const end = LIMBS[own as keyof typeof LIMBS];
      if (!end) return new THREE.Quaternion();
      const [a, b] = [this.bone(`${side}${own}`), this.bone(`${side}${end}`)];
      const is = this.from[b]!.clone().sub(this.from[a]!).normalize();
      const should = new THREE.Vector3(...model.rest[b]!)
        .sub(new THREE.Vector3(...model.rest[a]!))
        .normalize();
      return new THREE.Quaternion().setFromUnitVectors(is, should);
    });
  }

  /** The pose that `move` goes to. */
  setPose(turns: Turn[]) {
    const matrix = new THREE.Matrix4();
    this.pose = turns.map(([ax, ay, az, bx, by, bz, cx, cy, cz], i) =>
      new THREE.Quaternion()
        .setFromRotationMatrix(matrix.set(ax, bx, cx, 0, ay, by, cy, 0, az, bz, cz, 0, 0, 0, 0, 1))
        .multiply(this.toT[i]!),
    );
  }

  /**
   * How far from just standing, 0, to the pose, 1. Someone who just stands still lifts the forearm
   * with the watch.
   */
  move(part: number, side: 'left' | 'right', forearm: THREE.Quaternion) {
    const { model, from, now, turns } = this;
    const lifted = side === 'left' ? 'Left' : 'Right';
    model.joints.forEach((name, i) => {
      const turn = turns[i]!.identity();
      if (name === `${lifted}ForeArm` || name === `${lifted}Hand`) turn.copy(forearm);
      if (this.pose && part > 0) turn.slerp(this.pose[i]!, part);
    });
    const place: THREE.Vector3[] = [];
    let low = Infinity;
    model.parents.forEach((parent, i) => {
      place[i] = from[i]!.clone();
      if (parent >= 0)
        place[i]!.sub(from[parent]!).applyQuaternion(turns[parent]!).add(place[parent]!);
      low = Math.min(low, place[i]!.y - this.thick(i));
    });
    const one = new THREE.Vector3(1, 1, 1);
    // The watch can't tell how high the body is, so whatever is lowest stands on the floor.
    place.forEach((at, i) => {
      at.y -= low;
      now[i]!.compose(at, turns[i]!, one).multiply(
        new THREE.Matrix4().makeTranslation(from[i]!.clone().negate()),
      );
    });
  }

  /** How high above the floor the middle of this joint has to stay. */
  private thick(i: number) {
    const name = this.model.joints[i]!;
    if (/Foot|Toe/.test(name)) return this.from[i]!.y;
    return /Hips|Spine|Back/.test(name) ? 0.11 : 0.06;
  }

  /** Where all of it is now, for something that several bones move. */
  carry({ bones, shares }: Grip, i = 0, into = new THREE.Matrix4()) {
    const sum = into.elements.fill(0);
    for (let k = i * 4; k < i * 4 + 4; k++) {
      const share = shares[k]!;
      if (share === 0) continue;
      const { elements } = this.now[bones[k]!]!;
      for (let e = 0; e < 16; e++) sum[e]! += share * elements[e]!;
    }
    return into;
  }

  only(name: string): Grip {
    return { bones: Uint8Array.of(this.bone(name), 0, 0, 0), shares: Float32Array.of(1, 0, 0, 0) };
  }

  /** For what lies inside the trunk and the head: the bones of the spine at that height. */
  private spine({ y }: THREE.Vector3) {
    const shares = new Float32Array(this.model.joints.length);
    const heights = TRUNK.map((name) => this.from[this.bone(name)]!.y);
    // Each bone moves most what is around its middle.
    const middles = heights.map((height, i) => (height + (heights[i + 1] ?? height + 0.1)) / 2);
    let above = middles.findIndex((middle) => middle > y);
    if (above < 0) above = TRUNK.length;
    const [a, b] = [Math.max(0, above - 1), Math.min(TRUNK.length - 1, above)];
    const t = a === b ? 0 : clamp((y - middles[a]!) / (middles[b]! - middles[a]!));
    shares[this.bone(TRUNK[a]!)]! += 1 - t;
    shares[this.bone(TRUNK[b]!)]! += t;
    return shares;
  }

  /** For what lies inside a limb: the bones that move the skin around it. */
  private around(at: THREE.Vector3) {
    const { positions } = this.body!;
    const far = new Float32Array(positions.length / 3);
    let nearest = Infinity;
    for (let i = 0; i < far.length; i++) {
      const [dx, dy, dz] = [
        positions[i * 3]! - at.x,
        positions[i * 3 + 1]! - at.y,
        positions[i * 3 + 2]! - at.z,
      ];
      far[i] = dx * dx + dy * dy + dz * dz;
      nearest = Math.min(nearest, far[i]!);
    }
    const shares = new Float32Array(this.model.joints.length);
    let sum = 0;
    const { skin } = this;
    for (let i = 0; i < far.length; i++) {
      const extra = (far[i]! - nearest) / (2 * NEAR * NEAR);
      if (extra > 6) continue;
      const weight = Math.exp(-extra);
      sum += weight;
      for (let k = i * 4; k < i * 4 + 4; k++) shares[skin.bones[k]!]! += weight * skin.shares[k]!;
    }
    return shares.map((share) => share / sum);
  }

  /** Which bones move something inside the body. `limb` says how far each point is out in a limb. */
  hold(points: THREE.Vector3[], limb: (at: THREE.Vector3) => number = () => 0): Grip {
    const grip: Grip = {
      bones: new Uint8Array(points.length * 4),
      shares: new Float32Array(points.length * 4),
    };
    points.forEach((at, i) => {
      const out = clamp(limb(at));
      const [inner, outer] = [out < 1 && this.spine(at), out > 0 && this.around(at)];
      const most = this.model.joints
        .map((_, b) => [b, (inner ? (1 - out) * inner[b]! : 0) + (outer ? out * outer[b]! : 0)])
        .sort(([, a], [, b]) => b! - a!)
        .slice(0, 4) as [number, number][];
      const sum = most.reduce((t, [, share]) => t + share, 0);
      most.forEach(([bone, share], k) => {
        grip.bones[i * 4 + k] = bone;
        grip.shares[i * 4 + k] = share / sum;
      });
    });
    return grip;
  }
}
