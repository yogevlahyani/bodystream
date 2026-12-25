import { afterAll, beforeAll, expect, test } from 'vitest';
import { newUser, startApp, type TestApp } from './helpers.js';

let app: TestApp;
let ann: Record<string, string>;
let bob: Record<string, string>;
beforeAll(async () => {
  app = await startApp();
  ann = await newUser(app, 'ann@example.com');
  bob = await newUser(app, 'bob@example.com');
});
afterAll(() => app.stop());

const shape = {
  gender: 'other',
  height: 171.5,
  weight: 68,
  bodyFat: null,
  age: 41,
  wrist: 'right',
};

test('keeps the shape of a body, for that person only', async () => {
  await app.http.get('/v1/body').expect(401);
  await app.http.put('/v1/body').send(shape).expect(401);
  expect((await app.http.get('/v1/body').set(ann).expect(200)).body).toEqual({ shape: null });

  await app.http.put('/v1/body').set(ann).send(shape).expect(204);
  // Without an answer, the watch is worn as most are.
  expect((await app.http.get('/v1/body').set(ann)).body.shape.crown).toBe('elbow');
  const changed = { ...shape, weight: 67.4, bodyFat: 21.5, crown: 'hand' };
  await app.http.put('/v1/body').set(ann).send(changed).expect(204);
  expect((await app.http.get('/v1/body').set(ann)).body).toEqual({ shape: changed });
  await app.http.put('/v1/body').set(ann).send(shape).expect(204);
  expect((await app.http.get('/v1/body').set(ann)).body.shape.crown).toBe('hand');
  expect((await app.http.get('/v1/body').set(bob)).body).toEqual({ shape: null });
});

test.each([{ height: 17 }, { weight: 900 }, { age: 12 }, { gender: 'x' }, { bodyFat: undefined }])(
  'refuses %o',
  async (wrong) => {
    await app.http
      .put('/v1/body')
      .set(bob)
      .send({ ...shape, ...wrong })
      .expect(400);
  },
);

test('serves the page and all it loads, without a login', async () => {
  await app.http.get('/body/moving/').expect(302).expect('Location', '/body/');
  await app.http.get('/body?demo').expect(301).expect('Location', '/body/?demo');
  const page = await app.http.get('/body/').expect(200).expect('Content-Type', /html/);
  const map = /<script type="importmap">(.+)<\/script>/.exec(page.text)![1]!;
  const { imports } = JSON.parse(map) as { imports: Record<string, string> };
  const base = /<base href="(\/body\/[0-9a-f]{16}\/)"/.exec(page.text)![1]!;
  const loaded = [...page.text.matchAll(/(?:src|href)="([^":/]+)"/g)].map(([, file]) => file!);
  expect(loaded).toContain('page.js');
  const waiting = [...loaded.map((file) => base + file), ...Object.values(imports)];
  const seen = new Set<string>();
  const missing: string[] = [];
  // Follows the imports of every script, so that no file is forgotten.
  while (waiting.length > 0) {
    const path = waiting.pop()!;
    if (seen.has(path)) continue;
    seen.add(path);
    const { text, status, headers } = await app.http.get(path);
    if (status !== 200 || !headers['cache-control']!.includes('immutable')) missing.push(path);
    if (!path.endsWith('.js')) continue;
    for (const [, name] of text.matchAll(
      /^(?:import|export)\s*[\w\s{},*$]*?(?:from\s*)?['"]([^'"]+)['"]/gm,
    ))
      waiting.push(imports[name!] ?? new URL(name!, `http://x${path}`).pathname);
  }
  expect(missing).toEqual([]);
  expect([...seen]).toContain(`${base}three.core.js`);
  expect([...seen]).toContain(`${base}demo.js`);
  for (const file of [
    'female.bin',
    'male.bin',
    'organs.bin',
    'pose.bin',
    'skin.bin',
    'sample.json',
  ])
    await app.http.get(base + file).expect(200);
  // Nobody may keep a file under the address of another version.
  await app.http.get('/body/0123456789abcdef/page.js').expect('Cache-Control', 'no-store');
  await app.http.get(`${base}package.json`).expect(404);
  await app.http.get(`${base}constructor`).expect(404);
});
