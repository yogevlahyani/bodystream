import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { PoseModel, Turn, Worn } from './pose.js';
import type { Body, Model, Point } from './shape.js';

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

const SUIT = new THREE.Color(0x4a7074);
const SKIN = new THREE.Color(0xd3dcdb);
const MEASURED = new THREE.Color(0x35b39b);
const WATCH = new THREE.Color(0x1c262a);

export function makeFigure(canvas: HTMLCanvasElement, model: PoseModel, skin: Uint8Array) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x9fb4b6, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(-1.2, 2.4, 2);
  scene.add(sun);
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(0.62, 64).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x12292e, transparent: true, opacity: 0.07 }),
  );
  scene.add(floor);

  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 20);
  camera.position.set(1.7, 1.25, 3.7);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0.88, 0);
  controls.enablePan = false;
  controls.minDistance = 1.5;
  controls.maxDistance = 7;
  controls.maxPolarAngle = Math.PI / 2;

  // Each bone's place in the world comes straight from the model, so they aren't part of the scene.
  const bones = model.joints.map(() => new THREE.Bone());
  let mesh: THREE.SkinnedMesh | undefined;
  let from: THREE.Vector3[] = [];
  let toT: THREE.Matrix4[] = [];
  const bone = (name: string) => model.joints.indexOf(name);

  function setBody(body: Body, { index }: Model, wrist: Worn['wrist']) {
    const at = starts(body);
    from = model.joints.map((name) => new THREE.Vector3(...at[name]!));
    toT = model.joints.map((name) => {
      const [side, limb] = /^(Left|Right)(.+)$/.exec(name)?.slice(1) ?? [];
      const own = limb === 'Hand' ? 'ForeArm' : limb;
      const end = LIMBS[own as keyof typeof LIMBS];
      if (!end) return new THREE.Matrix4();
      const [a, b] = [bone(`${side}${own}`), bone(`${side}${end}`)];
      const is = from[b]!.clone().sub(from[a]!).normalize();
      const should = new THREE.Vector3(...model.rest[b]!)
        .sub(new THREE.Vector3(...model.rest[a]!))
        .normalize();
      return new THREE.Matrix4().makeRotationFromQuaternion(
        new THREE.Quaternion().setFromUnitVectors(is, should),
      );
    });

    const count = body.positions.length / 3;
    const which = new Uint16Array(count * 4);
    const much = new Float32Array(count * 4);
    const colors = new Float32Array(count * 3);
    const side = wrist === 'left' ? 'Left' : 'Right';
    const [elbow, hand] = [bone(`${side}ForeArm`), bone(`${side}Hand`)];
    const strap = from[hand]!.clone().lerp(from[elbow]!, 0.08);
    const down = from[elbow]!.clone().sub(from[hand]!).normalize();
    const arms = ['Left', 'Right'].flatMap((s) =>
      ['Arm', 'ForeArm', 'Hand'].map((part) => bone(s + part)),
    );
    const [knee, hip, neck] = ['LeftLeg', 'LeftUpLeg', 'Neck1'].map((name) => from[bone(name)]!.y);
    const p = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 4; k++) {
        which[i * 4 + k] = skin[i * 8 + k]!;
        much[i * 4 + k] = skin[i * 8 + 4 + k]! / 255;
      }
      p.fromArray(body.positions, i * 3);
      const most = which[i * 4]!;
      const alongArm = p.clone().sub(strap).dot(down);
      const color =
        most !== elbow && most !== hand
          ? !arms.includes(most) && p.y > (knee! + hip!) / 2 && p.y < neck! - 0.02
            ? SUIT
            : SKIN
          : Math.abs(alongArm) < 0.02 && p.distanceTo(strap) < 0.08
            ? WATCH
            : MEASURED;
      color.toArray(colors, i * 3);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(body.positions, 3));
    geometry.setAttribute('skinIndex', new THREE.BufferAttribute(which, 4));
    geometry.setAttribute('skinWeight', new THREE.BufferAttribute(much, 4));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.computeVertexNormals();
    if (mesh) {
      scene.remove(mesh);
      mesh.geometry.dispose();
    }
    mesh = new THREE.SkinnedMesh(
      geometry,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }),
    );
    mesh.frustumCulled = false;
    const inverses = from.map(({ x, y, z }) => new THREE.Matrix4().makeTranslation(-x, -y, -z));
    mesh.bind(new THREE.Skeleton(bones, inverses), new THREE.Matrix4());
    scene.add(mesh);
  }

  /** How high each joint may come down to the floor: about its thickness. */
  const thick = (name: string) =>
    /Foot|Toe/.test(name) ? from[bone(name)]!.y : /Hips|Spine|Back/.test(name) ? 0.11 : 0.06;

  function setPose(turns: Turn[]) {
    const place: THREE.Vector3[] = [];
    model.parents.forEach((parent, i) => {
      place[i] = new THREE.Vector3();
      if (parent >= 0)
        // The parent's place isn't set yet, so this only turns.
        place[i]!.copy(from[i]!).sub(from[parent]!).applyMatrix4(bones[parent]!.matrixWorld);
      if (parent >= 0) place[i]!.add(place[parent]!);
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = turns[i]!;
      bones[i]!.matrixWorld.set(ax, bx, cx, 0, ay, by, cy, 0, az, bz, cz, 0, 0, 0, 0, 1);
      bones[i]!.matrixWorld.multiply(toT[i]!);
    });
    // The watch can't tell how high the body is, so whatever is lowest stands on the floor.
    const low = Math.min(...place.map(({ y }, i) => y - thick(model.joints[i]!)));
    place.forEach(({ x, y, z }, i) => bones[i]!.matrixWorld.setPosition(x, y - low, z));
  }

  return {
    setBody,
    setPose,
    resize(width: number, height: number) {
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },
    draw() {
      controls.update();
      renderer.render(scene, camera);
    },
  };
}
