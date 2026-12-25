import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { type Bones, type Grip } from './bones.js';
import { glow as muscleGlow, type Sets } from './muscles.js';
import type { Turn } from './pose.js';
import type { Body, Model, Point } from './shape.js';
import type { Signals } from './signals.js';

export interface Organs {
  parts: Map<string, { positions: Float32Array; index: Uint16Array }>;
  points: Record<string, Point>;
}

/** Metres a second. The real wave is about five times as fast, too fast to see. */
const PULSE_SPEED = 1.6;
const BREATHS_A_MINUTE = 14;
const BEATS = 4;

export function readOrgans(file: ArrayBuffer): Organs {
  const size = new DataView(file).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, size))) as {
    parts: { name: string; vertices: number; triangles: number; scale: number; center: Point }[];
    points: Organs['points'];
  };
  let at = 4 + size;
  const parts: Organs['parts'] = new Map();
  for (const { name, vertices, triangles, scale, center } of head.parts) {
    const steps = new Int16Array(file, at, vertices * 3);
    at += steps.byteLength;
    const index = new Uint16Array(file, at, triangles * 3);
    at += index.byteLength;
    parts.set(name, {
      positions: Float32Array.from(steps, (step, i) => step * scale + center[i % 3]!),
      index,
    });
  }
  return { parts, points: head.points };
}

/** The bones carry the skin and the vessels. Each point hangs on up to four of them. */
const CARRY = /* glsl */ `
  uniform mat4 uBones[BONES];
  attribute vec4 bones, shares;
  mat4 carry() {
    return uBones[int(bones.x)] * shares.x + uBones[int(bones.y)] * shares.y
      + uBones[int(bones.z)] * shares.z + uBones[int(bones.w)] * shares.w;
  }
`;

const SKIN_VERTEX = /* glsl */ `
  ${CARRY}
  uniform vec3 uWrist;
  attribute float arm, muscle;
  varying vec3 vNormal, vEye, vAt;
  varying float vNear, vArm, vMuscle;
  void main() {
    vAt = position;
    vMuscle = muscle;
    vArm = arm;
    vNear = distance(position, uWrist);
    mat4 by = carry();
    vec4 at = modelViewMatrix * by * vec4(position, 1.);
    vNormal = normalMatrix * mat3(by) * normal;
    vEye = -at.xyz;
    gl_Position = projectionMatrix * at;
  }
`;

const SKIN_FRAGMENT = /* glsl */ `
  uniform float uInside, uWarm, uHasWarm, uLight;
  uniform vec2 uSuit;
  varying vec3 vNormal, vEye, vAt;
  varying float vNear, vArm, vMuscle;
  void main() {
    vec3 n = normalize(vNormal);
    float face = max(0., dot(n, normalize(vEye)));
    float rim = pow(1. - face, 2.2);
    float key = .5 + .5 * dot(n, normalize(vec3(-.35, .7, .6)));
    vec3 solid = mix(vec3(.12, .23, .24), vec3(.80, .88, .87), key * key * (.75 + .25 * uLight));
    // A plain suit, from the thighs to a round neckline.
    float collar = uSuit.y - .075 * exp(-vAt.x * vAt.x / .006);
    float suit = smoothstep(uSuit.x - .002, uSuit.x + .002, vAt.y)
      * smoothstep(collar + .002, collar - .002, vAt.y) * smoothstep(.62, .58, vArm);
    solid *= mix(vec3(1.), vec3(.20, .42, .43), suit);
    vec3 glass = mix(vec3(.30, .55, .56), vec3(.0, .17, .18), rim);
    float patch_ = uHasWarm * smoothstep(.10, .03, vNear);
    vec3 heat = mix(vec3(.05, .22, .85), vec3(1., .16, .02), uWarm);
    vec3 color = mix(mix(solid, vec3(.0, .10, .11), rim * .6), glass, uInside);
    vec3 trained = vec3(.27, .06, .72) * (.55 + .6 * key);
    color = mix(color, trained, vMuscle * mix(.8, .9, uInside));
    gl_FragColor = vec4(mix(color, heat, patch_ * .75),
      max(mix(.97, .10 + .7 * rim + .38 * vMuscle, uInside), patch_ * mix(.96, .6, uInside)));
    #include <colorspace_fragment>
  }
`;

const VESSEL_VERTEX = /* glsl */ `
  ${CARRY}
  uniform float uBeats[${BEATS}];
  attribute float along;
  varying vec3 vNormal, vEye;
  varying float vPulse;
  void main() {
    vPulse = 0.;
    for (int i = 0; i < ${BEATS}; i++) {
      float x = along - uBeats[i] * ${PULSE_SPEED.toFixed(2)};
      vPulse += exp(-x * x / (x > 0. ? .0009 : .012));
    }
    vPulse = min(1., vPulse);
    mat4 by = carry();
    vec4 at = modelViewMatrix * by * vec4(position + normal * vPulse * .0016, 1.);
    vNormal = normalMatrix * mat3(by) * normal;
    vEye = -at.xyz;
    gl_Position = projectionMatrix * at;
  }
`;

const VESSEL_FRAGMENT = /* glsl */ `
  varying vec3 vNormal, vEye;
  varying float vPulse;
  void main() {
    float face = max(0., dot(normalize(vNormal), normalize(vEye)));
    vec3 color = mix(vec3(.28, .01, .02), vec3(.66, .04, .05), face);
    gl_FragColor = vec4(mix(color, vec3(1., .42, .05), vPulse), .9 + .1 * vPulse);
    #include <colorspace_fragment>
  }
`;

const between = (a: Point, b: Point, t: number, dx = 0, dy = 0, dz = 0) =>
  new THREE.Vector3(
    a[0] + (b[0] - a[0]) * t + dx,
    a[1] + (b[1] - a[1]) * t + dy,
    a[2] + (b[2] - a[2]) * t + dz,
  );

interface Tube {
  points: THREE.Vector3[];
  /** Thickness at the start and at the end. */
  radius: [number, number];
  /** Metres from the heart to its start. */
  from: number;
  /** Where it leaves the trunk, and the joint where the limb starts. */
  limb?: [from: Point, to: Point];
}

/** 0 in the trunk, and 1 from the joint on. */
const outOnLimb = ([from, to]: [Point, Point]) => {
  const start = new THREE.Vector3(...from);
  const way = new THREE.Vector3(...to).sub(start);
  return (at: THREE.Vector3) =>
    THREE.MathUtils.smoothstep(at.clone().sub(start).dot(way) / way.lengthSq(), 0, 1);
};

const pointsOf = (geometry: THREE.BufferGeometry) => {
  const places = geometry.getAttribute('position');
  return Array.from({ length: places.count }, (_, i) =>
    new THREE.Vector3().fromBufferAttribute(places, i),
  );
};

function setGrip(geometry: THREE.BufferGeometry, { bones, shares }: Grip) {
  geometry.setAttribute('bones', new THREE.BufferAttribute(bones, 4));
  geometry.setAttribute('shares', new THREE.BufferAttribute(shares, 4));
}

function tubes(list: Tube[], bones: Bones) {
  const AROUND = 7;
  const [position, normal, along, held, shares, index] = [[], [], [], [], [], []] as number[][];
  for (const { points, radius, from, limb } of list) {
    const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
    const length = curve.getLength();
    const steps = Math.max(8, Math.round(length / 0.012));
    const frames = curve.computeFrenetFrames(steps);
    const first = position!.length / 3;
    const middle = Array.from({ length: steps + 1 }, (_, i) => curve.getPointAt(i / steps));
    const grip = bones.hold(middle, limb && outOnLimb(limb));
    for (let i = 0; i <= steps; i++) {
      const at = middle[i]!;
      const thick = radius[0] + (radius[1] - radius[0]) * (i / steps);
      for (let k = 0; k < AROUND; k++) {
        const angle = (k / AROUND) * Math.PI * 2;
        const out = frames.normals[i]!.clone()
          .multiplyScalar(Math.cos(angle))
          .addScaledVector(frames.binormals[i]!, Math.sin(angle));
        position!.push(at.x + out.x * thick, at.y + out.y * thick, at.z + out.z * thick);
        normal!.push(out.x, out.y, out.z);
        along!.push(from + (i / steps) * length);
        held!.push(...grip.bones.subarray(i * 4, i * 4 + 4));
        shares!.push(...grip.shares.subarray(i * 4, i * 4 + 4));
        if (i < steps) {
          const [a, b] = [first + i * AROUND + k, first + i * AROUND + ((k + 1) % AROUND)];
          index!.push(a, b, a + AROUND, b, b + AROUND, a + AROUND);
        }
      }
    }
  }
  const made = new THREE.BufferGeometry();
  made.setAttribute('position', new THREE.Float32BufferAttribute(position!, 3));
  made.setAttribute('normal', new THREE.Float32BufferAttribute(normal!, 3));
  made.setAttribute('along', new THREE.Float32BufferAttribute(along!, 1));
  setGrip(made, { bones: Uint8Array.from(held!), shares: Float32Array.from(shares!) });
  made.setIndex(index!);
  return made;
}

/** Arteries drawn along the joints, so that they fit every body. Only a sketch of the real ones. */
function arteries(joints: Body['joints'], place: (name: string) => Point): Tube[] {
  const list: Tube[] = [];
  const j = (name: string) => joints[name]!;
  const size = (j('neck')[1] - j('pelvis')[1]) / 0.56;
  for (const [side, x] of [
    ['l', 1],
    ['r', -1],
  ] as const) {
    const [start, shoulder] = [place(`arm-${side}`), j(`${side}-shoulder`)];
    const [elbow, hand] = [j(`${side}-elbow`), j(`${side}-hand`)];
    const finger = j(`${side}-finger-3-1`);
    const arm = (dx: number, dz: number): THREE.Vector3[] => [
      between(start, start, 0),
      between(start, shoulder, 0.55, 0, 0.022 * size, 0),
      between(shoulder, elbow, 0.08, -0.012 * x, 0, 0),
      between(shoulder, elbow, 0.5, (dx - 0.014) * x, 0, dz),
      between(elbow, elbow, 0, -0.006 * x, 0, 0.012),
      between(elbow, hand, 0.45, dx * x, dx, dz * 0.4),
      between(elbow, hand, 0.95, dx * 0.7 * x, 0, 0),
      between(hand, finger, 0.75, dx * 0.6 * x, 0, 0),
    ];
    list.push({
      points: arm(0.006, 0),
      radius: [0.0042, 0.0014],
      from: 0.1,
      limb: [start, shoulder],
    });
    list.push({
      points: arm(-0.016, 0.012).slice(1),
      radius: [0.002, 0.001],
      from: 0.18,
      limb: [start, shoulder],
    });
    list.push({
      points: arm(0.02, -0.014).slice(1),
      radius: [0.002, 0.001],
      from: 0.18,
      limb: [start, shoulder],
    });

    const [hip, knee, ankle] = [j(`${side}-upper-leg`), j(`${side}-knee`), j(`${side}-ankle`)];
    const foot = j(`${side}-foot-1`);
    const leg = (dx: number, dz: number): THREE.Vector3[] => [
      between(place('end'), place('end'), 0),
      between(place('end'), hip, 0.6, 0, 0.01, 0),
      between(hip, knee, 0.03, -0.018 * x, 0, 0.035),
      between(hip, knee, 0.45, (dx - 0.012) * x, 0, dz + 0.012),
      between(knee, knee, 0, dx * 0.4 * x, 0.02, -0.022 + dz * 0.3),
      between(knee, ankle, 0.35, dx * x, 0, dz - 0.012),
      between(knee, ankle, 0.92, dx * 0.6 * x, 0, dz * 0.5),
      between(ankle, foot, 0.75, dx * 0.6 * x, 0.012, 0),
    ];
    const limb: Tube['limb'] = [place('end'), hip];
    const thin: Tube['radius'] = [0.0024, 0.001];
    list.push({ points: leg(0, 0), radius: [0.0055, 0.0016], from: 0.4, limb });
    list.push({ points: leg(0.026, 0.02).slice(2), radius: thin, from: 0.58, limb });
    list.push({ points: leg(-0.02, -0.022).slice(2), radius: thin, from: 0.58, limb });

    const [neck, head, crown] = [place(`neck-${side}`), j('head'), j('head-2')];
    const cheek = [head[0] + 0.045 * size * x, head[1], head[2] - 0.01] as Point;
    list.push({
      points: [
        between(neck, neck, 0),
        between(neck, cheek, 0.45, -0.004 * x, 0, 0),
        between(cheek, cheek, 0),
        between(cheek, crown, 0.4, 0.034 * size * x, 0, 0.012),
        between(cheek, crown, 0.85, 0.036 * size * x, 0, 0.024),
      ],
      radius: [0.0028, 0.0009],
      from: 0.2,
    });
  }
  return list;
}

const LOOK: Record<string, { color: number; opacity: number }> = {
  ventricles: { color: 0xd6383f, opacity: 1 },
  atria: { color: 0xb8434f, opacity: 1 },
  'lung-l': { color: 0xe7a7a4, opacity: 0.42 },
  'lung-r': { color: 0xe7a7a4, opacity: 0.42 },
  airways: { color: 0xf4ead9, opacity: 0.9 },
  brain: { color: 0xe3b4ab, opacity: 0.95 },
  liver: { color: 0x9c4f45, opacity: 0.5 },
  kidneys: { color: 0x9a4a50, opacity: 1 },
};

/** 0 at rest, 1 when it is squeezed the most. `t` is seconds since the beat. */
const squeeze = (t: number, start: number, length: number) =>
  t > start && t < start + length ? Math.sin(((t - start) / length) * Math.PI) ** 2 : 0;

/** After this many seconds without a pose, the body goes back to just standing. */
const HOLD = 1.5;
const NONE: Grip = { bones: new Uint8Array(4), shares: new Float32Array(4) };

export function makeScene(canvas: HTMLCanvasElement, organs: Organs, bones: Bones, still: boolean) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 20);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = !still;
  controls.enablePan = false;
  controls.minDistance = 0.7;
  controls.maxDistance = 7;
  controls.minPolarAngle = 0.35;
  controls.maxPolarAngle = 2.2;
  const sun = new THREE.DirectionalLight(0xffffff, 2.4);
  sun.position.set(-1.5, 3, 3);
  const sky = new THREE.HemisphereLight(0xffffff, 0xa9bcbd, 1.7);
  scene.add(sun, sky);

  const uBones = { value: bones.now };
  const skinLook = {
    uBones,
    uWrist: { value: new THREE.Vector3() },
    uInside: { value: 1 },
    uWarm: { value: 0 },
    uHasWarm: { value: 0 },
    uLight: { value: 0.5 },
    uSuit: { value: new THREE.Vector2() },
  };
  const beats = { value: Array<number>(BEATS).fill(99) };
  const shader = (vertexShader: string, fragmentShader: string, uniforms: object, more = {}) =>
    new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: uniforms as Record<string, THREE.IUniform>,
      defines: { BONES: bones.now.length },
      transparent: true,
      ...more,
    });

  // The skin is drawn twice: first only its depth, so that one arm doesn't shine through the other.
  const skin = new THREE.BufferGeometry();
  const depth = new THREE.Mesh(
    skin,
    shader(SKIN_VERTEX, SKIN_FRAGMENT, skinLook, { colorWrite: false }),
  );
  const surface = new THREE.Mesh(
    skin,
    shader(SKIN_VERTEX, SKIN_FRAGMENT, skinLook, { depthWrite: false }),
  );
  depth.renderOrder = 10;
  surface.renderOrder = 11;
  // Where it is now, only the graphics card knows.
  depth.frustumCulled = surface.frustumCulled = false;
  scene.add(depth, surface);

  const vesselLook = shader(VESSEL_VERTEX, VESSEL_FRAGMENT, { uBones, uBeats: beats });
  const vessels = new THREE.Mesh(new THREE.BufferGeometry(), vesselLook);
  const aorta = new THREE.Mesh(new THREE.BufferGeometry(), vesselLook);
  vessels.frustumCulled = aorta.frustumCulled = false;
  scene.add(vessels, aorta);

  const fromMan = new THREE.BufferGeometry();
  const parts = new Map<string, THREE.Mesh>();
  /** The organs were fitted to the average man. These bring them into this body, just standing. */
  const [trunk, skull] = [new THREE.Matrix4(), new THREE.Matrix4()];
  const organsNow: {
    group: THREE.Group;
    center: THREE.Vector3;
    fit: THREE.Matrix4;
    grip: Grip;
  }[] = [];
  for (const [name, { positions, index }] of organs.parts) {
    const geometry = new THREE.BufferGeometry();
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    if (name === 'aorta') {
      const [rx, ry, rz] = organs.points['root']!;
      const along = Float32Array.from({ length: positions.length / 3 }, (_, i) =>
        Math.hypot(positions[i * 3]! - rx, positions[i * 3 + 1]! - ry, positions[i * 3 + 2]! - rz),
      );
      fromMan.setIndex(geometry.index);
      fromMan.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      fromMan.setAttribute('along', new THREE.BufferAttribute(along, 1));
      fromMan.computeVertexNormals();
      continue;
    }
    // Around its own middle, so that it can grow and shrink in place.
    const center =
      name === 'ventricles' || name === 'atria'
        ? new THREE.Vector3(...organs.points['heart']!)
        : new THREE.Box3().setFromArray(positions).getCenter(new THREE.Vector3());
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.translate(-center.x, -center.y, -center.z);
    geometry.computeVertexNormals();
    const { color, opacity } = LOOK[name]!;
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        color,
        roughness: 0.55,
        transparent: opacity < 1,
        opacity,
        depthWrite: opacity > 0.6,
      }),
    );
    mesh.position.copy(center);
    mesh.renderOrder = opacity < 1 ? 5 : 0;
    parts.set(name, mesh);
    const group = new THREE.Group();
    group.matrixAutoUpdate = false;
    group.add(mesh);
    scene.add(group);
    organsNow.push({ group, center, fit: name === 'brain' ? skull : trunk, grip: NONE });
  }

  const watch = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x20282a, roughness: 0.35, metalness: 0.5 });
  const face = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.022, 0.009, 40), dark);
  const glass = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0175, 0.0175, 0.0005, 40),
    new THREE.MeshBasicMaterial({ color: 0x0f6b6b }),
  );
  glass.position.y = 0.0049;
  const strap = new THREE.Mesh(
    new THREE.CylinderGeometry(1, 1, 1, 48, 1, true).rotateX(Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x20282a, roughness: 0.8, side: THREE.DoubleSide }),
  );
  const glow = new THREE.Mesh(
    new THREE.TorusGeometry(1.04, 0.03, 8, 48).translate(0, 0, 0.62),
    new THREE.MeshBasicMaterial({ color: 0x18c47c, transparent: true }),
  );
  const rings = [0, 1, 2].map(
    () =>
      new THREE.Mesh(
        new THREE.TorusGeometry(1, 0.018, 6, 64),
        new THREE.MeshBasicMaterial({ color: 0x0f6b6b, transparent: true, depthWrite: false }),
      ),
  );
  const cuff = new THREE.Group();
  cuff.add(strap, glow);
  watch.add(face, glass, cuff, ...rings);
  watch.renderOrder = 12;
  for (const thing of [glow, ...rings]) thing.renderOrder = 13;
  scene.add(watch);

  const heart = { at: new THREE.Vector3(), grip: NONE };
  const rest = { at: new THREE.Vector3(), turn: new THREE.Quaternion(), axis: new THREE.Vector3() };
  const turn = new THREE.Quaternion();
  let forearm = NONE;
  let restLift = 0;
  let lift = 0;
  /** Half of the body's height. */
  let middle = 0.9;
  let side: 'left' | 'right' = 'left';
  let body: Body | undefined;
  let model: Model | undefined;
  let sets: Sets = {};

  function lightMuscles() {
    if (!body || !model) return;
    const made = muscleGlow(body, skin.getAttribute('normal').array, model, sets);
    skin.setAttribute('muscle', new THREE.BufferAttribute(made, 1));
  }

  function placeWatch() {
    if (!body) return;
    const letter = side === 'left' ? 'l' : 'r';
    const sign = side === 'left' ? 1 : -1;
    const [elbow, hand] = [`${letter}-elbow`, `${letter}-hand`].map(
      (name) => new THREE.Vector3(...body!.joints[name]!),
    ) as [THREE.Vector3, THREE.Vector3];
    const arm = hand.clone().sub(elbow).normalize();
    const out = new THREE.Vector3(sign, 0, 0).addScaledVector(arm, -sign * arm.x).normalize();
    const across = new THREE.Vector3().crossVectors(arm, out);
    // How thick this wrist is, up and across.
    const inWrist = hand.clone().addScaledVector(arm, -0.022);
    let [top, bottom, front, back] = [0, 0, 0, 0];
    const p = new THREE.Vector3();
    for (let i = 0; i < body.positions.length; i += 3) {
      p.fromArray(body.positions, i).sub(inWrist);
      if (Math.abs(p.dot(arm)) > 0.008 || p.length() > 0.08) continue;
      const [y, x] = [p.dot(out), p.dot(across)];
      [top, bottom] = [Math.max(top, y), Math.min(bottom, y)];
      [front, back] = [Math.max(front, x), Math.min(back, x)];
    }
    inWrist.addScaledVector(out, (top + bottom) / 2).addScaledVector(across, (front + back) / 2);
    const [high, wide] = [(top - bottom) / 2, (front - back) / 2];
    face.position.y = high + 0.0055;
    glass.position.y = high + 0.0104;
    cuff.scale.set(high + 0.002, wide + 0.002, 0.019);
    // The cuff's ring lies in its x-y plane. Its x goes up, out of the wrist.
    cuff.rotation.set(0, 0, 0);
    cuff.quaternion.setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(0, 0, 1),
        new THREE.Vector3(1, 0, 0),
      ),
    );
    for (const ring of rings) ring.quaternion.copy(cuff.quaternion);
    rest.at.copy(inWrist);
    rest.turn.setFromRotationMatrix(new THREE.Matrix4().makeBasis(arm, out, across));
    rest.axis.crossVectors(arm, new THREE.Vector3(0, 1, 0)).normalize();
    restLift = Math.asin(arm.y);
    lift = restLift;
    forearm = bones.only(side === 'left' ? 'LeftForeArm' : 'RightForeArm');
    skinLook.uWrist.value.copy(inWrist);
  }

  function setBody(next: Body, nextModel: Model) {
    body = next;
    model = nextModel;
    skin.setAttribute('position', new THREE.BufferAttribute(next.positions, 3));
    bones.setBody(next);
    setGrip(skin, bones.skin);
    skin.setAttribute('arm', new THREE.BufferAttribute(model.arm, 1, true));
    skin.setIndex(new THREE.BufferAttribute(model.index, 1));
    skin.computeVertexNormals();
    lightMuscles();
    skin.computeBoundingSphere();
    middle = skin.boundingSphere!.center.y;
    const [thigh, knee] = [next.joints['l-upper-leg']!, next.joints['l-knee']!];
    skinLook.uSuit.value.set(
      thigh[1] + (knee[1] - thigh[1]) * 0.38,
      next.joints['l-scapula']![1] + 0.06,
    );
    const { pelvis, neck, head: chin, 'head-2': crown } = next.joints;
    const fit = (matrix: THREE.Matrix4, from: Point, to: Point, baseFrom: Point, baseTo: Point) => {
      const scale = (to[1] - from[1]) / (baseTo[1] - baseFrom[1]);
      matrix
        .makeScale(scale, scale, scale)
        .setPosition(0, from[1] - baseFrom[1] * scale, from[2] - baseFrom[2] * scale);
    };
    fit(trunk, pelvis!, neck!, BASE.pelvis, BASE.neck);
    fit(skull, chin!, crown!, BASE.head, BASE.crown);
    for (const organ of organsNow)
      organ.grip =
        organ.fit === skull
          ? bones.only('Head')
          : bones.hold([organ.center.clone().applyMatrix4(trunk)]);
    const place = (name: string): Point =>
      new THREE.Vector3(...organs.points[name]!).applyMatrix4(trunk).toArray();
    heart.at.set(...place('heart'));
    heart.grip = bones.hold([heart.at]);

    aorta.geometry.dispose();
    aorta.geometry = fromMan.clone().applyMatrix4(trunk);
    setGrip(aorta.geometry, bones.hold(pointsOf(aorta.geometry)));
    vessels.geometry.dispose();
    vessels.geometry = tubes(arteries(next.joints, place), bones);
    placeWatch();
  }

  const looks = {
    all: () => ({ target: new THREE.Vector3(0, middle, 0), distance: 4.6 * middle }),
    heart: () => ({ target: anchor('heart'), distance: 1.35 }),
    wrist: () => ({ target: anchor('wrist'), distance: 0.95 }),
  };
  let going: ReturnType<(typeof looks)[keyof typeof looks]> | undefined;
  let followed: keyof typeof looks = 'all';
  function look(at: keyof typeof looks, now = false) {
    followed = at;
    going = looks[at]();
    // On a narrow screen the body has to fit in width too.
    if (at === 'all') going.distance *= Math.max(1 / (1 - covered), 0.56 / camera.aspect);
    if (!now && !still) return;
    const away = camera.position.clone().sub(controls.target).normalize();
    if (!away.lengthSq()) away.set(0.34, 0.06, 1).normalize();
    controls.target.copy(going.target);
    camera.position.copy(going.target).addScaledVector(away, going.distance);
    going = undefined;
  }
  let held = false;
  let letGoAt = -Infinity;
  controls.addEventListener('start', () => {
    going = undefined;
    held = true;
  });
  controls.addEventListener('end', () => {
    held = false;
    letGoAt = performance.now();
  });

  function anchor(name: 'heart' | 'wrist') {
    const { at, grip } = name === 'heart' ? heart : { at: rest.at, grip: forearm };
    return at.clone().applyMatrix4(bones.carry(grip));
  }

  let covered = 0;
  let breathed = 0;
  let inside = 1;
  let shown = 1;
  /** How far the body is from just standing to its pose, 0 to 1. */
  let posed = 0;
  let withoutPose = Infinity;
  /**
   * `rate` is in breaths a minute, or null where nobody knows. Without a `pose` the body stands, and
   * only the forearm with the watch goes up and down.
   */
  function draw(
    time: number,
    seconds: number,
    signals: Signals,
    rate: number | null,
    pose: Turn[] | null,
  ) {
    const ease = (speed: number) => 1 - Math.exp(-seconds * speed);
    shown += (inside - shown) * (still ? 1 : ease(6));
    skinLook.uInside.value = shown;
    for (const thing of [vessels, aorta, ...organsNow.map(({ group }) => group)])
      thing.visible = shown > 0.02;

    for (let i = 0; i < BEATS; i++) beats.value[i] = signals.beats[i] ?? 99;
    const since = signals.beats[0] ?? 99;
    const pump = still ? 0 : squeeze(since, 0.08, 0.34);
    const fill = still ? 0 : squeeze(since, -0.02, 0.16);
    parts.get('ventricles')!.scale.setScalar(1 - 0.11 * pump);
    parts.get('atria')!.scale.setScalar(1 - 0.08 * fill + 0.03 * pump);
    // Goes on from where it is when the rate changes.
    breathed += (seconds * (rate ?? BREATHS_A_MINUTE)) / 60;
    const breath = still ? 0 : Math.sin(breathed * Math.PI * 2);
    for (const name of ['lung-l', 'lung-r'])
      parts.get(name)!.scale.set(1 + 0.025 * breath, 1 + 0.02 * breath, 1 + 0.04 * breath);

    const { skin: degrees, light } = signals;
    skinLook.uHasWarm.value += ((degrees === null ? 0 : 1) - skinLook.uHasWarm.value) * ease(4);
    if (degrees !== null) skinLook.uWarm.value = THREE.MathUtils.smoothstep(degrees, 28, 36);
    const bright = light === null ? 0.5 : Math.min(1, Math.log10(1 + light) / 3.5);
    skinLook.uLight.value += (bright - skinLook.uLight.value) * ease(2);

    const wanted = signals.lift === null ? restLift : Math.max(-1.45, Math.min(0.95, signals.lift));
    lift += (wanted - lift) * (still ? 1 : ease(9));
    turn.setFromAxisAngle(rest.axis, lift - restLift);
    if (pose) bones.setPose(pose);
    withoutPose = pose ? 0 : withoutPose + seconds;
    posed += ((withoutPose < HOLD ? 1 : 0) - posed) * (still ? 1 : ease(5));
    bones.move(posed, side, turn);
    for (const { group, fit, grip } of organsNow) {
      bones.carry(grip, 0, group.matrix).multiply(fit);
      group.matrixWorldNeedsUpdate = true;
    }
    const arm = bones.carry(forearm);
    watch.position.copy(rest.at).applyMatrix4(arm);
    watch.quaternion.setFromRotationMatrix(arm).multiply(rest.turn);

    (glow.material as THREE.MeshBasicMaterial).opacity =
      signals.wave === null ? 0 : 0.35 + 0.65 * Math.max(0, signals.wave);
    const strength = Math.min(1, (signals.movement ?? 0) * 1.6);
    rings.forEach((ring, i) => {
      const phase = still ? (i + 1) / 4 : (time / 1_400 + i / 3) % 1;
      ring.scale.setScalar(0.035 + phase * (0.03 + 0.09 * strength));
      (ring.material as THREE.MeshBasicMaterial).opacity = strength * 0.8 * (1 - phase);
    });

    if (going) {
      going.target.copy(looks[followed]().target);
      const k = ease(5);
      const away = camera.position.clone().sub(controls.target);
      const far = away.length();
      controls.target.lerp(going.target, k);
      camera.position
        .copy(controls.target)
        .addScaledVector(away.normalize(), far + (going.distance - far) * k);
      // What moves, it only gets close to.
      const close = followed === 'all' ? 0.002 : 0.02;
      if (controls.target.distanceTo(going.target) < close) going = undefined;
    }
    // They move, and the camera goes with them.
    if (followed !== 'all' && !going) {
      const step = anchor(followed).sub(controls.target);
      controls.target.add(step);
      camera.position.add(step);
    }
    controls.update();
    renderer.render(scene, camera);
  }

  return {
    setBody,
    draw,
    look,
    /** The sets that each muscle did. */
    setMuscles(next: Sets) {
      sets = next;
      lightMuscles();
    },
    setInside: (yes: boolean) => (inside = yes ? 1 : 0),
    setSide(next: 'left' | 'right') {
      side = next;
      placeWatch();
    },
    /** `top` is what the buttons cover at the top. */
    resize(width: number, height: number, top: number) {
      covered = top / height;
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.setViewOffset(width, height, 0, -top / 2, width, height);
    },
    /** While a finger turns it, and until it has come to rest. */
    isTurning: () => held || performance.now() - letGoAt < 1_000,
    /** From where to where the body is on the canvas, in pixels, in each row of this height. */
    rows(height: number) {
      const rows: [number, number][] = [];
      const places = skin.getAttribute('position');
      const { clientWidth, clientHeight } = canvas;
      const at = new THREE.Vector3();
      const by = new THREE.Matrix4();
      camera.updateMatrixWorld();
      // Every third point is closer to the next one than a finger is wide.
      for (let i = 0; i < places.count; i += 3) {
        at.fromBufferAttribute(places, i).applyMatrix4(bones.carry(bones.skin, i, by));
        at.project(camera);
        const x = ((at.x + 1) / 2) * clientWidth;
        const y = Math.floor((((1 - at.y) / 2) * clientHeight) / height);
        const row = (rows[y] ??= [x, x]);
        row[0] = Math.min(row[0], x);
        row[1] = Math.max(row[1], x);
      }
      return rows;
    },
    /** Where a part is on the screen, in pixels, or null if it is outside. */
    where(name: 'heart' | 'wrist') {
      const at = anchor(name).project(camera);
      const { clientWidth, clientHeight } = canvas;
      if (Math.abs(at.x) > 1 || Math.abs(at.y) > 1) return null;
      return { x: ((at.x + 1) / 2) * clientWidth, y: ((1 - at.y) / 2) * clientHeight };
    },
  };
}

/** Joints of the body that the organs were fitted to, from scripts/make-body.py. */
const BASE = {
  pelvis: [0, 0.105, 0.003],
  neck: [0, 0.665, 0.012],
  head: [0, 0.762, 0.048],
  crown: [0, 0.918, 0.041],
} satisfies Record<string, Point>;
