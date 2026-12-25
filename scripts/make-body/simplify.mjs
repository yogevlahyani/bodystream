// Called by make.py: fewer triangles for each organ, and all of them in one small file.
import { readFileSync, writeFileSync } from 'node:fs';
import { MeshoptSimplifier } from 'meshoptimizer';

const [folder, out] = process.argv.slice(2);
const { parts, points } = JSON.parse(readFileSync(`${folder}/about.json`, 'utf8'));
/** Simplifying the two kidneys as one mesh leaves a few triangles between them. */
const LONGEST = { kidneys: 0.03 };

await MeshoptSimplifier.ready;
const made = parts.map((name) => {
  const file = readFileSync(`${folder}/${name}`);
  const buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.length);
  const [vertices, triangles, goal] = new Uint32Array(buffer, 0, 3);
  const all = new Float32Array(buffer, 12, vertices * 3);
  let index = new Uint32Array(buffer, 12 + vertices * 12, triangles * 3);
  [index] = MeshoptSimplifier.simplify(index, all, 3, goal * 3, 0.05);
  const apart = (a, b) => Math.hypot(...[0, 1, 2].map((k) => all[a * 3 + k] - all[b * 3 + k]));
  index = index.filter((_, i) => {
    const [a, b, c] = index.subarray(i - (i % 3));
    return Math.max(apart(a, b), apart(b, c), apart(c, a)) < (LONGEST[name] ?? Infinity);
  });
  const [moved, count] = MeshoptSimplifier.compactMesh(index);
  const kept = new Float32Array(count * 3);
  moved.forEach((to, from) => {
    if (to < count) kept.set(all.subarray(from * 3, from * 3 + 3), to * 3);
  });
  const axis = [0, 1, 2].map((k) => kept.filter((_, i) => i % 3 === k));
  const [low, high] = [Math.min, Math.max].map((end) =>
    axis.map((values) => values.reduce((a, b) => end(a, b))),
  );
  const center = low.map((value, k) => (value + high[k]) / 2);
  const scale = Math.max(...low.map((value, k) => high[k] - value)) / 2 / 32_767;
  return {
    about: { name, vertices: count, triangles: index.length / 3, scale, center },
    data: [
      Int16Array.from(kept, (value, i) => Math.round((value - center[i % 3]) / scale)),
      Uint16Array.from(index),
    ],
  };
});

const text = JSON.stringify({ parts: made.map(({ about }) => about), points });
const head = Buffer.from(text + ' '.repeat((4 - (Buffer.byteLength(text) % 4)) % 4));
const size = Buffer.alloc(4);
size.writeUInt32LE(head.length);
const data = made.flatMap(({ data }) => data.map((part) => Buffer.from(part.buffer)));
writeFileSync(out, Buffer.concat([size, head, ...data]));
