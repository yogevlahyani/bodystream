import type { AddressInfo } from 'node:net';
import { gunzipSync, gzipSync } from 'node:zlib';
import { decodeBlock, encodeBlock } from '@bodystream/blocks';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  BOOT,
  newDevice,
  newUser,
  PASSWORD,
  sampleBlock,
  signUp,
  startApp,
  type TestApp,
  upload,
} from './helpers.js';

let app: TestApp;
beforeAll(async () => {
  app = await startApp();
});
afterAll(() => app?.stop());

const now = Date.now();
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

test('health', async () => {
  await app.http.get('/health').expect(200, { ok: true });
});

describe('accounts', () => {
  test('signing up needs the code', async () => {
    await signUp(app, 'stranger@example.com', 'guess').expect(403);
    await signUp(app, 'stranger@example.com', '').expect(403);
    await signUp(app, 'friend@example.com').expect(200);
  });

  test('without a code on the server nobody can sign up', async () => {
    const closed = await startApp({ SIGNUP_CODE: '' });
    await signUp(closed, 'a@example.com', '').expect(403);
    await closed.stop();
  });

  test.each([
    ['get', '/v1/devices'],
    ['post', '/v1/devices'],
    ['get', '/v1/blocks'],
    ['get', '/v1/blocks/1'],
    ['get', '/v1/days'],
    ['get', '/v1/live'],
    ['get', '/v1/labels'],
    ['get', '/v1/activity'],
    ['post', '/v1/activity'],
    ['delete', '/v1/activity?kind=app'],
    ['delete', '/v1/blocks?kind=phone'],
    ['put', '/v1/labels/7b0f9a52-3f0e-4c1e-9d7e-2f4b8f0c6a11'],
  ] as const)('%s %s needs a login', async (method, path) => {
    await app.http[method](path).expect(401);
  });
});

describe('pairing the watch', () => {
  const start = async () => {
    const { body } = await app.http
      .post('/api/auth/device/code')
      .send({ client_id: 'watch' })
      .expect(200);
    return body as { device_code: string; user_code: string };
  };
  const poll = (device_code: string) =>
    app.http
      .post('/api/auth/device/token')
      .send({ grant_type: DEVICE_GRANT, device_code, client_id: 'watch' });

  test('the watch shows a code, the phone approves it, the watch becomes a device', async () => {
    const user = await newUser(app, 'pair@example.com');
    const { device_code, user_code } = await start();
    const early = await poll(device_code).expect(400);
    expect(early.body.error).toBe('authorization_pending');

    await app.http.get('/api/auth/device').query({ user_code }).set(user).expect(200);
    await app.http
      .post('/api/auth/device/approve')
      .set(user)
      .send({ userCode: user_code })
      .expect(200);

    // The watch waits 5 seconds between tries. Skip that here.
    await app.db.execute(sql`update device_code set last_polled_at = null`);
    const { body } = await poll(device_code).expect(200);
    const watch = { Authorization: `Bearer ${body.access_token}` };
    const device = await newDevice(app, watch, 'Galaxy Watch Ultra');
    await app.http.post('/api/auth/sign-out').set(watch).send({}).expect(200);
    await app.http.get('/v1/devices').set(watch).expect(401);

    await upload(app, device, 0, sampleBlock(now)).expect(201);
    const list = await app.http.get('/v1/devices').set(user).expect(200);
    expect(list.body).toMatchObject([{ id: device.id, name: 'Galaxy Watch Ultra' }]);
    expect(JSON.stringify(list.body)).not.toContain('oken');
  });

  test('refuses unknown clients, and approval without a login', async () => {
    await app.http.post('/api/auth/device/code').send({ client_id: 'other' }).expect(400);
    const { user_code } = await start();
    await app.http.post('/api/auth/device/approve').send({ userCode: user_code }).expect(401);
  });
});

describe('uploading', () => {
  let user: Record<string, string>;
  let device: { id: string; token: string };
  beforeAll(async () => {
    user = await newUser(app, 'upload@example.com');
    device = await newDevice(app, user);
  });

  test('a block comes back exactly as it was sent', async () => {
    const body = sampleBlock(now, 7500);
    await upload(app, device, 0, body).expect(201);
    const { body: page } = await app.http.get('/v1/blocks').set(user).expect(200);
    expect(page.blocks).toHaveLength(1);
    expect(page.blocks[0]).toMatchObject({ boot: BOOT, seq: 0, bytes: body.byteLength });
    const file = await app.http
      .get(`/v1/blocks/${page.blocks[0].id}`)
      .set(user)
      .responseType('blob')
      .expect(200);
    expect(Buffer.compare(file.body, body)).toBe(0);
    expect(decodeBlock(gunzipSync(file.body))[0]).toMatchObject({ name: 'ppg', count: 7500 });
  });

  test('asks for only what is new', async () => {
    const all = (await app.http.get('/v1/blocks').set(user).expect(200)).body.blocks;
    const { body } = await app.http
      .get(`/v1/blocks?after=${all.at(-1).id}`)
      .set(user)
      .expect(200);
    expect(body.blocks).toEqual([]);
    const later = await app.http
      .get('/v1/blocks')
      .query({ from: new Date(now + 86_400_000).toISOString() })
      .set(user)
      .expect(200);
    expect(later.body.blocks).toEqual([]);
  });

  test('sending twice changes nothing, sending something else under that name is refused', async () => {
    const body = sampleBlock(now);
    await upload(app, device, 1, body).expect(201);
    await upload(app, device, 1, body).expect(200);
    await upload(app, device, 1, sampleBlock(now + 1)).expect(409);
    const both = await Promise.all([2, 2].map((seq) => upload(app, device, seq, body)));
    expect(both.every((r) => r.status === 200 || r.status === 201)).toBe(true);
  });

  test.each([
    ['not gzip', 10, Buffer.from('hello')],
    ['gzip of something else', 10, gzipSync('hello')],
    ['negative number', -1, sampleBlock(now)],
    ['number too big', 3_000_000_000, sampleBlock(now)],
    ['zip bomb', 10, gzipSync(Buffer.alloc(40 * 1024 * 1024))],
  ])('refuses %s', async (_name, seq, body) => {
    await upload(app, device, seq, body).expect(400);
  });

  test('refuses more than 4 MB', async () => {
    await upload(app, device, 10, Buffer.alloc(5 * 1024 * 1024)).expect(413);
  });

  test('a failure in storage is an error, so that the watch keeps its copy', async () => {
    const put = app.storage.put;
    app.storage.put = () => Promise.reject(new Error('bucket is down'));
    await upload(app, device, 20, sampleBlock(now)).expect(500);
    app.storage.put = put;
    await upload(app, device, 20, sampleBlock(now)).expect(201);
  });

  test('a removed device can no longer upload', async () => {
    const lost = await newDevice(app, user, 'Lost');
    await app.http.delete(`/v1/devices/${lost.id}`).set(user).expect(204);
    await upload(app, lost, 0, sampleBlock(now)).expect(401);
  });
});

test('days are counted in the time zone that is asked for', async () => {
  const user = await newUser(app, 'days@example.com');
  const device = await newDevice(app, user);
  // 17:00 UTC yesterday is already today in Manila.
  const yesterday = new Date(now - 86_400_000);
  yesterday.setUTCHours(17, 0, 0, 0);
  await upload(app, device, 0, sampleBlock(yesterday.getTime(), 10)).expect(201);
  await upload(app, device, 1, sampleBlock(yesterday.getTime() + 60_000, 5)).expect(201);

  const day = (offset: number) => new Date(yesterday.getTime() + offset).toISOString().slice(0, 10);
  const utc = await app.http.get('/v1/days').set(user).expect(200);
  expect(utc.body).toMatchObject([{ day: day(0), streams: { ppg: 15, heart_rate: 2 } }]);
  const manila = await app.http.get('/v1/days?tz=Asia/Manila').set(user).expect(200);
  expect(manila.body).toMatchObject([{ day: day(8 * 3_600_000) }]);
  await app.http.get('/v1/days?tz=Moon/Base').set(user).expect(400);
});

test('says when each stream recorded, and joins blocks that follow each other', async () => {
  const user = await newUser(app, 'times@example.com');
  const device = await newDevice(app, user);
  const start = Date.UTC(new Date().getUTCFullYear(), 0, 1) + 86_400_000 * 2;
  const at = Math.max(start, now - 86_400_000);
  const noon = new Date(at).setUTCHours(12, 0, 0, 0);
  await upload(app, device, 0, sampleBlock(noon, 50)).expect(201);
  await upload(app, device, 1, sampleBlock(noon + 60_000, 50)).expect(201);
  await upload(app, device, 2, sampleBlock(noon + 3_600_000, 50)).expect(201);
  const { body } = await app.http.get('/v1/days').set(user).expect(200);
  expect(body[0].recordings.ppg).toEqual([
    { from: noon + 3_600_000, to: noon + 3_600_000 + 49 * 40, count: 50 },
    { from: noon, to: noon + 60_000 + 49 * 40, count: 100 },
  ]);
});

test('a sample that the watch delivers late moves neither its block nor other recordings', async () => {
  const user = await newUser(app, 'late@example.com');
  const device = await newDevice(app, user);
  const midnight = new Date(now - 86_400_000).setUTCHours(0, 0, 0, 0);
  const minute = 60_000;
  const add = (seq: number, start: number, step?: number) => {
    const t = Array.from({ length: 300 }, (_, i) => start + i * 1_000);
    const one = [['t', 'i64'] as [string, 'i64'], ['value', 'i32'] as [string, 'i32']];
    const streams = [{ name: 'pressure', columns: one, data: { t, value: t.map(() => 1) } }];
    if (step) streams.push({ name: 'steps', columns: one, data: { t: [step], value: [1] } });
    return upload(app, device, seq, gzipSync(encodeBlock(streams))).expect(201);
  };
  await add(0, midnight + 5 * minute, midnight - 50 * minute);
  await add(1, midnight + 10 * minute);
  await add(2, midnight + 70 * minute, midnight + 15 * minute);
  const { body } = await app.http.get('/v1/days').set(user).expect(200);
  expect(body).toHaveLength(1);
  const lasts = 299_000;
  expect(body[0].recordings.pressure).toEqual([
    { from: midnight + 70 * minute, to: midnight + 70 * minute + lasts, count: 300 },
    { from: midnight + 5 * minute, to: midnight + 10 * minute + lasts, count: 600 },
  ]);
});

describe('labels and live values', () => {
  const id = '7b0f9a52-3f0e-4c1e-9d7e-2f4b8f0c6a11';
  const startsAt = new Date(now - 600_000).toISOString();
  const endsAt = new Date(now - 300_000).toISOString();
  let user: Record<string, string>;
  let device: { id: string; token: string };
  const report = (labels: object[] = [], more: object = {}) =>
    app.http
      .post(`/v1/watch/${device.id}`)
      .set({ Authorization: `Bearer ${device.token}` })
      .send({ recording: true, problem: null, values: { heart_rate: [61, 1] }, labels, ...more });
  const labels = async () => (await app.http.get('/v1/labels').set(user).expect(200)).body.labels;
  const plain = { place: null, strength: null };

  beforeAll(async () => {
    user = await newUser(app, 'labels@example.com');
    device = await newDevice(app, user);
  });

  test('a label from the watch gets its name on the phone and its end from the watch', async () => {
    const started = { id, name: null, startsAt, endsAt: null };
    await report([started]).expect(200, { watched: false, names: [] });
    await report([started]).expect(200);
    expect(await labels()).toEqual([{ ...started, ...plain }]);

    await app.http
      .put(`/v1/labels/${id}`)
      .set(user)
      .send({ name: 'Gym set', startsAt, endsAt: null })
      .expect(200);
    const { body } = await report([{ ...started, endsAt }]).expect(200);
    expect(body.names).toEqual(['Gym set']);
    expect(await labels()).toEqual([{ id, name: 'Gym set', startsAt, endsAt, ...plain }]);
  });

  test('what the phone changed stays, also when the watch sends the label again', async () => {
    const earlier = new Date(now - 400_000).toISOString();
    const change = { name: 'Walk', startsAt, endsAt: earlier };
    await app.http.put(`/v1/labels/${id}`).set(user).send(change).expect(200);
    await report([{ id, name: null, startsAt, endsAt }]).expect(200);
    expect(await labels()).toEqual([{ id, ...change, ...plain }]);

    await app.http.delete(`/v1/labels/${id}`).set(user).expect(204);
    await report([{ id, name: 'Walk', startsAt, endsAt }]).expect(200);
    expect(await labels()).toEqual([]);
    await app.http.put(`/v1/labels/${id}`).set(user).send(change).expect(404);
  });

  test('finds the labels that touch a time, and refuses an end before the start', async () => {
    const other = '0c0a5a3e-6d58-4f0f-8a43-0a3d2f3a9c55';
    const url = `/v1/labels/${other}`;
    await app.http.put(url).set(user).send({ name: 'Set', startsAt, endsAt }).expect(200);
    const during = { from: new Date(now - 400_000).toISOString() };
    const after = { from: new Date(now - 200_000).toISOString() };
    const find = (query: object) => app.http.get('/v1/labels').query(query).set(user).expect(200);
    expect((await find(during)).body.labels).toHaveLength(1);
    expect((await find(after)).body.labels).toHaveLength(0);
    await app.http
      .put(url)
      .set(user)
      .send({ name: 'Set', startsAt: endsAt, endsAt: startsAt })
      .expect(400);
  });

  test('the watch hurries only while the phone looks', async () => {
    expect((await report().expect(200)).body.watched).toBe(false);
    const { body } = await app.http.get('/v1/live').set(user).expect(200);
    expect(body.watches).toMatchObject([
      { id: device.id, recording: true, problem: null, values: { heart_rate: [61, 1] } },
    ]);
    expect((await report().expect(200)).body.watched).toBe(true);
    await report([], { values: { heart_rate: 'fast' } }).expect(400);
  });

  describe('in real time', () => {
    const ppg = [
      [now, 2_000_000, 0],
      [now + 40, 2_000_100, null],
    ];
    const message = { sentAt: now + 50, clock: -12.5, streams: { ppg } };
    let base: string;
    const send = (to: { id: string; token: string }, body: object = message) =>
      app.http
        .post(`/v1/watch/${to.id}/samples`)
        .set({ Authorization: `Bearer ${to.token}` })
        .send(body);
    /** Opens the phone's connection and reads messages from it. */
    const open = async (who: Record<string, string>, query = '') => {
      const closed = new AbortController();
      const response = await fetch(`${base}/v1/live/stream${query}`, {
        headers: who,
        signal: closed.signal,
      });
      expect(response.status).toBe(200);
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
      let text = '';
      return {
        next: async () => {
          for (;;) {
            const found = /data: (.*)\n\n/.exec(text);
            if (found) {
              text = text.slice(found.index + found[0].length);
              return JSON.parse(found[1]!) as object;
            }
            const { done, value } = await reader.read();
            if (done) return undefined;
            text += value;
          }
        },
        close: () => closed.abort(),
      };
    };

    beforeAll(async () => {
      const { port } = (await app.listen(0)).address() as AddressInfo;
      base = `http://localhost:${port}`;
    });

    test('every sample reaches the phones of that person and nobody else', async () => {
      const other = await newUser(app, 'stream2@example.com');
      const theirs = await newDevice(app, other);
      const [one, two, stranger] = await Promise.all([open(user), open(user), open(other)]);
      const { body } = await send(device).expect(200);
      expect(Math.abs(body.now - Date.now())).toBeLessThan(5_000);
      await send(theirs, { ...message, streams: {} }).expect(200);
      expect(await one.next()).toEqual({ watch: device.id, ...message });
      expect(await two.next()).toEqual({ watch: device.id, ...message });
      expect(await stranger.next()).toEqual({ watch: theirs.id, ...message, streams: {} });
      for (const phone of [one, two, stranger]) phone.close();
    });

    test('needs a login, the right watch and real numbers', async () => {
      await app.http.get('/v1/live/stream').expect(401);
      await send({ id: device.id, token: 'wrong' }).expect(401);
      await send(device, { ...message, streams: { ppg: [['now', 1]] } }).expect(400);
      await send(device, { ...message, streams: { ppg: [[now]] } }).expect(400);
    });

    test('the watch hears at once that somebody opened the phone app', async () => {
      const person = await newUser(app, 'waits@example.com');
      const watch = await newDevice(app, person);
      const wait = (seconds: number) =>
        fetch(`${base}/v1/watch/${watch.id}?wait=${seconds}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${watch.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ recording: true, problem: null, values: {}, labels: [] }),
        }).then((response) => response.json());
      expect(await wait(1)).toMatchObject({ watched: false });

      const held = wait(60);
      await new Promise((resolve) => setTimeout(resolve, 300));
      const phone = await open(person);
      expect(await held).toMatchObject({ watched: true });
      expect(await wait(60)).toMatchObject({ watched: true });
      phone.close();
    });

    test('tells the phone that a watch rests on its charger', async () => {
      const person = await newUser(app, 'charges@example.com');
      const watch = await newDevice(app, person);
      const values = { watch: [60, 1, 0, 0, 30] };
      await app.http
        .post(`/v1/watch/${watch.id}`)
        .set({ Authorization: `Bearer ${watch.token}` })
        .send({ recording: true, paused: true, problem: null, values, labels: [] })
        .expect(200);
      const { body } = await app.http.get('/v1/live').set(person).expect(200);
      expect(body.watches).toMatchObject([{ recording: true, paused: true, values }]);
    });

    test('says how often to send, and passes a vibration on once', async () => {
      const person = await newUser(app, 'vibrates@example.com');
      const watch = await newDevice(app, person);
      const ask = async () =>
        (
          await app.http
            .post(`/v1/watch/${watch.id}`)
            .set({ Authorization: `Bearer ${watch.token}` })
            .send({ recording: true, problem: null, values: {}, labels: [] })
        ).body;
      const vibrate = (strength: number) =>
        app.http.post('/v1/live/vibrate').set(person).send({ strength });
      await app.http.post('/v1/live/vibrate').send({ strength: 9 }).expect(401);
      await vibrate(0).expect(400);
      await app.http.get('/v1/live/stream?every=10').set(person).expect(400);

      const night = await open(person, '?every=5000');
      expect(await ask()).toMatchObject({ watched: true, every: 5_000 });
      const phone = await open(person);
      expect(await ask()).toMatchObject({ watched: true, every: 250 });
      phone.close();
      await expect.poll(async () => (await ask()).every).toBe(5_000);

      const asked = vibrate(80).then(({ body }) => body);
      await new Promise((resolve) => setTimeout(resolve, 200));
      // An older watch app doesn't know what to do with it.
      expect((await send(watch).expect(200)).body).not.toHaveProperty('vibrate');
      const able = { ...message, vibrates: true };
      expect((await send(watch, able).expect(200)).body.vibrate).toBe(80);
      expect(await asked).toEqual({ arrived: true });
      expect((await send(watch, able).expect(200)).body).not.toHaveProperty('vibrate');
      expect(await night.next()).toEqual({ watch: watch.id, ...message });
      night.close();
    });

    test('a server that stops lets go of the phones and the watches', async () => {
      const stopping = await startApp();
      const { port } = (await stopping.listen(0)).address() as AddressInfo;
      const person = await newUser(stopping, 'stops@example.com');
      const phone = await fetch(`http://localhost:${port}/v1/live/stream`, { headers: person });
      const read = phone.text();
      await stopping.stop();
      expect(await read).toBe(':\n\n');
    });
  });
});

describe('what the phone adds', () => {
  const at = (minute: number) => new Date(now - 3_600_000 + minute * 60_000).toISOString();
  const place = { kind: 'place', name: 'Gym', startsAt: at(0), endsAt: null };
  const app1 = { kind: 'app', name: 'Maps', startsAt: at(1), endsAt: at(2) };
  const app2 = { kind: 'app', name: 'Music', startsAt: at(2), endsAt: at(9) };
  const note = { kind: 'note', name: 'Slept badly', startsAt: at(3), endsAt: at(3) };

  test('comes back in order, once each, and can be deleted', async () => {
    const user = await newUser(app, 'phone@example.com');
    const send = (items: object[]) => app.http.post('/v1/activity').set(user).send({ items });
    const list = async (query = {}) =>
      (await app.http.get('/v1/activity').query(query).set(user).expect(200)).body.activity;
    const remove = (query: object) =>
      app.http.delete('/v1/activity').query(query).set(user).expect(204);

    await send([]).expect(204);
    await send([app2, place, app1, note]).expect(204);
    const left = { ...place, endsAt: at(30) };
    await send([place, left, app1]).expect(204);
    expect(await list()).toEqual([left, app1, app2, note]);
    expect(await list({ kind: 'app', from: at(2) })).toEqual([app2]);

    await remove({ kind: 'app', at: at(1) });
    expect(await list({ kind: 'app' })).toEqual([app2]);
    await remove({ kind: 'app' });
    expect(await list()).toEqual([left, note]);

    await send([{ ...app1, endsAt: at(0) }]).expect(400);
    await send([{ ...app1, kind: 'location' }]).expect(400);
    await app.http.delete('/v1/activity').set(user).expect(400);
  });

  test('an open visit ends when the next one starts, for that person only', async () => {
    const user = await newUser(app, 'visits@example.com');
    const other = await newUser(app, 'visits2@example.com');
    const post = (who: Record<string, string>, items: object[]) =>
      app.http.post('/v1/activity').set(who).send({ items }).expect(204);
    const places = async (who: Record<string, string>) =>
      (await app.http.get('/v1/activity?kind=place').set(who).expect(200)).body.activity;

    await post(user, [place]);
    await post(other, [place]);
    const again = { ...place, startsAt: at(54) };
    await post(user, [again]);
    expect(await places(user)).toEqual([{ ...place, endsAt: at(54) }, again]);
    expect(await places(other)).toEqual([place]);
  });

  test("another person's stays apart", async () => {
    const [ana, ben] = [
      await newUser(app, 'ana2@example.com'),
      await newUser(app, 'ben2@example.com'),
    ];
    await app.http
      .post('/v1/activity')
      .set(ana)
      .send({ items: [app1] })
      .expect(204);
    const theirs = { ...app1, name: 'Mail' };
    await app.http
      .post('/v1/activity')
      .set(ben)
      .send({ items: [theirs] })
      .expect(204);
    await app.http.delete('/v1/activity?kind=app').set(ben).expect(204);
    const { body } = await app.http.get('/v1/activity').set(ana).expect(200);
    expect(body.activity).toEqual([app1]);
  });
});

describe("a phone's own motion", () => {
  test('is stored like a watch, and deleting it leaves the watch and other people alone', async () => {
    const user = await newUser(app, 'motion@example.com');
    const other = await newUser(app, 'motion2@example.com');
    const watch = await newDevice(app, user);
    const phone = await newDevice(app, user, 'Phone', 'phone');
    const theirs = await newDevice(app, other, 'Phone', 'phone');
    const { body: devices } = await app.http.get('/v1/devices').set(user).expect(200);
    expect(devices).toMatchObject([
      { id: phone.id, kind: 'phone' },
      { id: watch.id, kind: 'watch' },
    ]);
    for (const device of [watch, phone, theirs])
      await upload(app, device, 0, sampleBlock(now)).expect(201);
    await upload(app, phone, 1, sampleBlock(now + 1_000)).expect(201);

    const stored = async (who: Record<string, string>) =>
      (await app.http.get('/v1/blocks').set(who).expect(200)).body.blocks.map(
        ({ deviceId }: { deviceId: string }) => deviceId,
      );
    const files = app.storage.files.size;
    // Never by leaving something out, and never what a watch recorded.
    await app.http.delete('/v1/blocks').set(user).expect(400);
    await app.http.delete('/v1/blocks?kind=watch').set(user).expect(400);
    expect(await stored(user)).toHaveLength(3);
    await app.http.delete('/v1/blocks?kind=phone').set(user).expect(204);
    expect(await stored(user)).toEqual([watch.id]);
    expect(await stored(other)).toEqual([theirs.id]);
    expect(app.storage.files.size).toBe(files - 2);
    // It goes on recording afterwards.
    await upload(app, phone, 2, sampleBlock(now + 2_000)).expect(201);
  });
});

describe('two people on one server', () => {
  let ana: Record<string, string>;
  let ben: Record<string, string>;
  let anaDevice: { id: string; token: string };
  let benDevice: { id: string; token: string };
  let anaBlock: number;

  beforeAll(async () => {
    ana = await newUser(app, 'ana@example.com');
    ben = await newUser(app, 'ben@example.com');
    anaDevice = await newDevice(app, ana, "Ana's watch");
    benDevice = await newDevice(app, ben, "Ben's watch");
    await upload(app, anaDevice, 0, sampleBlock(now)).expect(201);
    const { body } = await app.http.get('/v1/blocks').set(ana).expect(200);
    anaBlock = body.blocks[0].id;
  });

  test('Ben sees nothing of Ana', async () => {
    expect((await app.http.get('/v1/blocks').set(ben).expect(200)).body.blocks).toEqual([]);
    expect((await app.http.get('/v1/days').set(ben).expect(200)).body).toEqual([]);
    const devices = (await app.http.get('/v1/devices').set(ben).expect(200)).body;
    expect(devices.map((d: { name: string }) => d.name)).toEqual(["Ben's watch"]);
    await app.http.get(`/v1/blocks/${anaBlock}`).set(ben).expect(404);
    await app.http.get(`/v1/blocks/${anaBlock}`).set(ana).expect(200);
  });

  test("Ben can't see, change or remove Ana's labels, not even through a watch", async () => {
    const id = 'd5f3a1a0-9c1b-4a57-8f53-1b0c7d1e2f30';
    const mine = { name: 'Walk', startsAt: new Date(now).toISOString(), endsAt: null };
    await app.http.put(`/v1/labels/${id}`).set(ana).send(mine).expect(200);
    expect((await app.http.get('/v1/labels').set(ben).expect(200)).body.labels).toEqual([]);
    expect((await app.http.get('/v1/live').set(ben).expect(200)).body.watches).toEqual([]);
    const theirs = { ...mine, name: 'Mine now', endsAt: new Date(now + 1).toISOString() };
    await app.http.put(`/v1/labels/${id}`).set(ben).send(theirs).expect(404);
    await app.http.delete(`/v1/labels/${id}`).set(ben).expect(404);
    const report = { recording: true, problem: null, values: {}, labels: [{ id, ...theirs }] };
    const post = (device: { id: string }) =>
      app.http
        .post(`/v1/watch/${device.id}`)
        .set({ Authorization: `Bearer ${benDevice.token}` })
        .send(report);
    await post(anaDevice).expect(401);
    expect((await post(benDevice).expect(200)).body.names).toEqual([]);
    const { body } = await app.http.get('/v1/labels').set(ana).expect(200);
    expect(body.labels).toEqual([{ id, ...mine, place: null, strength: null }]);
  });

  test("Ben can't remove Ana's watch or write into it", async () => {
    await app.http.delete(`/v1/devices/${anaDevice.id}`).set(ben).expect(404);
    const withBensToken = { id: anaDevice.id, token: benDevice.token };
    await upload(app, withBensToken, 1, sampleBlock(now)).expect(401);
    await upload(app, anaDevice, 1, sampleBlock(now)).expect(201);
  });

  test("a watch's token can't read anything, and a login can't upload", async () => {
    const token = { Authorization: `Bearer ${anaDevice.token}` };
    await app.http.get('/v1/blocks').set(token).expect(401);
    await app.http.get('/v1/devices').set(token).expect(401);
    const login = { id: anaDevice.id, token: ana['Authorization']!.slice(7) };
    await upload(app, login, 5, sampleBlock(now)).expect(401);
  });

  test("the database refuses a block that names someone else's device", async () => {
    const id = sql`(select id from "user" where email = 'ben@example.com')`;
    const insert = app.db.execute(sql`
      insert into block (user_id, device_id, boot, seq, sha256, bytes, streams, starts_at, ends_at)
      values (${id}, ${anaDevice.id}, 'x', 0, '', 0, '[]', now(), now())`);
    await expect(insert).rejects.toThrow();
  });

  test('deleting an account removes its files and rows, and nobody else’s', async () => {
    await upload(app, benDevice, 0, sampleBlock(now)).expect(201);
    const filesBefore = app.storage.files.size;
    await app.http.post('/api/auth/delete-user').set(ana).send({ password: 'wrong' }).expect(400);
    await app.http.post('/api/auth/delete-user').set(ana).send({ password: PASSWORD }).expect(200);

    expect(app.storage.files.size).toBe(filesBefore - 2);
    await app.http.get('/v1/blocks').set(ana).expect(401);
    await upload(app, anaDevice, 9, sampleBlock(now)).expect(401);
    const { rows } = await app.db.execute(
      sql`select count(*)::int as n from block where device_id = ${anaDevice.id}`,
    );
    expect(rows[0]).toEqual({ n: 0 });
    expect((await app.http.get('/v1/blocks').set(ben).expect(200)).body.blocks).toHaveLength(1);
  });
});
