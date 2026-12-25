import { createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { encodeBlock } from '@bodystream/blocks';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  newDevice,
  newUser,
  PASSWORD,
  sampleBlock,
  startApp,
  type TestApp,
  upload,
} from './helpers.js';

const ORIGIN = 'http://localhost:3000';
const RESOURCE = `${ORIGIN}/mcp`;
/** What Claude publishes about itself. */
const CLAUDE = {
  client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
  client_name: 'Claude',
  client_uri: 'https://claude.ai',
  redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
  grant_types: [
    'authorization_code',
    'refresh_token',
    'urn:ietf:params:oauth:grant-type:jwt-bearer',
  ],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
};
const CALLBACK = CLAUDE.redirect_uris[0]!;

let app: TestApp;
const fetched: string[] = [];
beforeAll(async () => {
  app = await startApp({}, async (input) => {
    const url = String(input);
    fetched.push(url);
    return Response.json({ ...CLAUDE, client_id: url });
  });
});
afterAll(() => app?.stop());

const relative = (url: string) => {
  const { origin, pathname, search } = new URL(url, ORIGIN);
  expect(origin).toBe(ORIGIN);
  return pathname + search;
};

function authorizeUrl(changes: Record<string, string> = {}) {
  const verifier = randomBytes(32).toString('base64url');
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: CLAUDE.client_id,
    redirect_uri: CALLBACK,
    scope: 'data:read offline_access',
    state: 'some-state',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    resource: RESOURCE,
    ...changes,
  });
  return { verifier, url: `/api/auth/oauth2/authorize?${query}` };
}

/** Does what a person does in the browser, up to the address that the app is sent back to. */
async function signIn(email: string, accept = true) {
  const { verifier, url } = authorizeUrl();
  const start = await app.http.get(url).expect(302);
  const login = new URL(start.headers['location']!, ORIGIN);
  expect(login.pathname).toBe('/connect');
  const signedIn = await app.http
    .post('/api/auth/sign-in/email')
    .set('Origin', ORIGIN)
    .send({ email, password: PASSWORD, rememberMe: false, oauth_query: login.search.slice(1) })
    .expect(200);
  const cookie = (signedIn.headers['set-cookie'] as unknown as string[])
    .map((c) => c.split(';')[0])
    .join('; ');
  let next = new URL(signedIn.body.url, ORIGIN);
  if (next.pathname === '/connect/allow') {
    const { body } = await app.http
      .post('/api/auth/oauth2/consent')
      .set({ Origin: ORIGIN, Cookie: cookie })
      .send({ accept, oauth_query: next.search.slice(1) })
      .expect(200);
    next = new URL(body.url);
  }
  return { verifier, cookie, back: next };
}

const token = (form: Record<string, string>) =>
  app.http
    .post('/api/auth/oauth2/token')
    .type('form')
    .send({ client_id: CLAUDE.client_id, resource: RESOURCE, ...form });

async function connect(email: string) {
  const { verifier, cookie, back } = await signIn(email);
  expect(back.origin + back.pathname).toBe(CALLBACK);
  expect(back.searchParams.get('state')).toBe('some-state');
  const { body } = await token({
    grant_type: 'authorization_code',
    code: back.searchParams.get('code')!,
    redirect_uri: CALLBACK,
    code_verifier: verifier,
  }).expect(200);
  return { ...(body as { access_token: string; refresh_token: string }), cookie };
}

const mcp = (access: string, method: string, params: object = {}) =>
  app.http
    .post('/mcp')
    .set({
      Authorization: `Bearer ${access}`,
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-11-25',
    })
    .send({ jsonrpc: '2.0', id: 1, method, params });

const answerOf = (response: { text: string }) =>
  JSON.parse(/^data: (.*)$/m.exec(response.text)?.[1] ?? response.text).result;

async function call(access: string, name: string, args: object) {
  const result = answerOf(await mcp(access, 'tools/call', { name, arguments: args }).expect(200));
  const text: string = result.content[0].text;
  return result.isError ? { error: text } : JSON.parse(text);
}

describe('connecting', () => {
  test('an app finds out where to sign in', async () => {
    const refused = await app.http.post('/mcp').send({}).expect(401);
    const metadata = /resource_metadata="([^"]+)"/.exec(refused.headers['www-authenticate']!)![1]!;
    const resource = (await app.http.get(relative(metadata)).expect(200)).body;
    expect(resource).toMatchObject({ resource: RESOURCE, scopes_supported: ['data:read'] });
    const issuer = new URL(resource.authorization_servers[0]);
    const { body } = await app.http
      .get(`/.well-known/oauth-authorization-server${issuer.pathname}`)
      .expect(200);
    // Claude needs both of these to connect without registering.
    expect(body.client_id_metadata_document_supported).toBe(true);
    expect(body.token_endpoint_auth_methods_supported).toContain('none');
    expect(body.code_challenge_methods_supported).toEqual(['S256']);
    expect(body.scopes_supported).toContain('offline_access');
    expect(body.registration_endpoint).toBeUndefined();
  });

  test('sign in, allow, use, renew, disconnect', async () => {
    const user = await newUser(app, 'connect@example.com');
    const { access_token, refresh_token } = await connect('connect@example.com');
    const start = {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    };
    const hello = answerOf(await mcp(access_token, 'initialize', start).expect(200));
    expect(hello).toMatchObject({
      protocolVersion: '2025-11-25',
      serverInfo: { name: 'bodystream' },
    });
    const { tools } = answerOf(await mcp(access_token, 'tools/list').expect(200));
    expect(tools.map((t: { name: string }) => t.name)).toEqual([
      'get_status',
      'get_averages',
      'compare_periods',
      'list_labels',
      'list_activity',
    ]);
    for (const tool of tools) expect(tool.annotations.readOnlyHint).toBe(true);

    const renewed = (await token({ grant_type: 'refresh_token', refresh_token }).expect(200)).body;
    await mcp(renewed.access_token, 'tools/list').expect(200);

    const { body } = await app.http.get('/v1/connections').set(user).expect(200);
    expect(body.connections).toMatchObject([{ name: 'Claude', client: CLAUDE.client_id }]);
    const stranger = await newUser(app, 'stranger@example.com');
    await app.http.delete(`/v1/connections/${body.connections[0].id}`).set(stranger).expect(404);
    await mcp(renewed.access_token, 'tools/list').expect(200);
    await app.http.delete(`/v1/connections/${body.connections[0].id}`).set(user).expect(204);
    const cutOff = await mcp(renewed.access_token, 'tools/list').expect(401);
    expect(cutOff.headers['www-authenticate']).toContain('resource_metadata=');
    await token({ grant_type: 'refresh_token', refresh_token: renewed.refresh_token }).expect(400);
  });

  test('a refresh works after the browser session is gone', async () => {
    await newUser(app, 'later@example.com');
    const { refresh_token } = await connect('later@example.com');
    await app.db.execute(sql`delete from session where user_id = (
      select id from "user" where email = 'later@example.com')`);
    const { body } = await token({ grant_type: 'refresh_token', refresh_token }).expect(200);
    await mcp(body.access_token, 'tools/list').expect(200);
  });

  test("saying no gives the app nothing, and it isn't connected", async () => {
    const user = await newUser(app, 'no@example.com');
    const { back } = await signIn('no@example.com', false);
    expect(back.searchParams.get('error')).toBe('access_denied');
    expect(back.searchParams.get('code')).toBeNull();
    const { body } = await app.http.get('/v1/connections').set(user).expect(200);
    expect(body.connections).toEqual([]);
  });

  test('a deleted account is cut off at once', async () => {
    const user = await newUser(app, 'gone@example.com');
    const { access_token } = await connect('gone@example.com');
    await app.http.post('/api/auth/delete-user').set(user).send({ password: PASSWORD }).expect(200);
    await mcp(access_token, 'tools/list').expect(401);
  });

  test('only the apps on the list can ask, and only for their own address', async () => {
    const ask = async (changes: Record<string, string>) => {
      const { status, headers, text } = await app.http.get(authorizeUrl(changes).url);
      const location = headers['location'] ?? '';
      expect([302, 400]).toContain(status);
      if (location) expect(new URL(location, ORIGIN).origin).toBe(ORIGIN);
      return location + text;
    };
    const before = fetched.length;
    for (const client_id of [
      'https://evil.example/oauth/client',
      'https://claude.ai.evil.example/oauth/client',
      'https://claude.ai/public/artifacts/something',
      'watch',
    ])
      expect(await ask({ client_id })).toContain('invalid_client');
    expect(fetched).toHaveLength(before);
    const elsewhere = await ask({ redirect_uri: 'https://evil.example/callback' });
    expect(elsewhere).toContain('invalid_redirect');
  });

  test.each([
    '/api/auth/oauth2/register',
    '/api/auth/oauth2/create-client',
    '/api/auth/oauth2/update-client',
    '/api/auth/oauth2/delete-client',
    '/api/auth/oauth2/client/rotate-secret',
  ])('nobody can register an app at %s', async (path) => {
    const user = await newUser(app, `${path.replaceAll(/\W/g, '')}@example.com`);
    const body = { client_id: 'x', client_name: 'x', redirect_uris: ['https://evil.example/x'] };
    await app.http.post(path).set(user).send(body).expect(404);
  });

  test("the app's token opens nothing else, and no other token opens /mcp", async () => {
    const user = await newUser(app, 'tokens@example.com');
    const device = await newDevice(app, user);
    const { access_token, cookie } = await connect('tokens@example.com');
    const header = { Authorization: `Bearer ${access_token}` };
    for (const path of ['/v1/blocks', '/v1/devices', '/v1/labels', '/v1/connections'])
      await app.http.get(path).set(header).expect(401);
    const session = await app.http.get('/api/auth/get-session').set(header).expect(200);
    expect(session.body).toBeNull();
    await app.http.get('/api/auth/token').set(user).expect(404);

    await mcp(user.Authorization!.slice(7), 'tools/list').expect(401);
    await mcp(device.token, 'tools/list').expect(401);
    await app.http.post('/mcp').set('Cookie', cookie).send({}).expect(401);
  });

  test('the pages are there, and no other site can frame them', async () => {
    for (const path of ['/connect', '/connect/allow', '/connect/script.js', '/connect/style.css']) {
      const { headers } = await app.http.get(path).expect(200);
      expect(headers['content-security-policy']).toContain("frame-ancestors 'self'");
    }
  });
});

describe('asking', () => {
  // Noon three days ago, so that days and hours are easy to follow.
  const noon = new Date(Date.now() - 3 * 86_400_000).setUTCHours(12, 0, 0, 0);
  const at = (minutes: number) => new Date(noon + minutes * 60_000).toISOString();
  let ana: string;
  let ben: string;
  let person: Record<string, string>;

  /** Five minutes of heart rate, a still wrist and a running step counter. */
  const five = (start: number, bpm: number, steps: number) => {
    const seconds = Array.from({ length: 300 }, (_, i) => start + i * 1_000);
    const fill = (value: number) => seconds.map(() => value);
    return gzipSync(
      encodeBlock([
        {
          name: 'heart_rate',
          columns: [
            ['t', 'i64'],
            ['bpm', 'i32'],
            ['status', 'i32'],
          ],
          data: { t: seconds, bpm: fill(bpm), status: fill(1) },
        },
        {
          name: 'accelerometer',
          columns: [
            ['t', 'i64'],
            ['x', 'i32'],
            ['y', 'i32'],
            ['z', 'i32'],
          ],
          data: { t: seconds, x: fill(4096), y: fill(0), z: fill(0) },
        },
        {
          name: 'steps',
          columns: [
            ['t', 'i64'],
            ['since_boot', 'i32'],
          ],
          data: { t: [start, start + 299_000], since_boot: [steps, steps + 100] },
        },
      ]),
    );
  };

  beforeAll(async () => {
    const user = (person = await newUser(app, 'ana@example.com'));
    const device = await newDevice(app, user, "Ana's watch");
    await upload(app, device, 0, five(noon, 60, 1000)).expect(201);
    await upload(app, device, 1, five(noon + 5 * 60_000, 120, 1100)).expect(201);
    // Nothing from 12:10 to 12:20.
    await upload(app, device, 2, five(noon + 20 * 60_000, 90, 1200)).expect(201);
    // A phone's motion is newer, but the answers are about the watch.
    const phone = await newDevice(app, user, 'Phone', 'phone');
    await upload(app, phone, 0, sampleBlock(noon + 3_600_000)).expect(201);
    await app.http
      .put('/v1/labels/7b0f9a52-3f0e-4c1e-9d7e-2f4b8f0c6a11')
      .set(user)
      .send({ name: 'Set', startsAt: at(5), endsAt: at(10) })
      .expect(200);
    const items = [
      { kind: 'place', name: 'Gym', startsAt: at(0), endsAt: null },
      { kind: 'note', name: 'Slept badly', startsAt: at(1), endsAt: at(1) },
      { kind: 'note', name: 'Stairs', startsAt: at(4), endsAt: at(6) },
      { kind: 'app', name: 'Secret app', startsAt: at(2), endsAt: at(3) },
    ];
    await app.http.post('/v1/activity').set(user).send({ items }).expect(204);
    await newUser(app, 'ben@example.com');
    ana = (await connect('ana@example.com')).access_token;
    ben = (await connect('ben@example.com')).access_token;
  });

  const period = { from: at(0), to: at(25), timezone: 'UTC' };

  test('the phone app gets the same averages, with gaps as gaps', async () => {
    const ask = (every: number, to = at(25)) =>
      app.http.get(`/v1/averages?from=${at(0)}&to=${to}&every=${every}`).set(person);
    const { body } = await ask(5).expect(200);
    expect(body.waiting).toBe(0);
    expect(body.metrics.heart_rate).toEqual({
      whole: [90, 60, 120],
      rows: [[60, 60, 60], [120, 120, 120], null, null, [90, 90, 90]],
    });
    expect(body.metrics.movement.rows[0]).toEqual([0, 0, 0]);
    expect(body.metrics.steps.rows[1]).toEqual([100, null, null]);
    expect(body.metrics.blood_oxygen).toEqual({ whole: null, rows: Array(5).fill(null) });

    const other = await newUser(app, 'cy@example.com');
    const theirs = await app.http
      .get(`/v1/averages?from=${at(0)}&to=${at(25)}&every=5`)
      .set(other)
      .expect(200);
    expect(theirs.body.metrics.heart_rate.whole).toBeNull();
    await app.http.get(`/v1/averages?from=${at(0)}&to=${at(25)}&every=5`).expect(401);
    await ask(1, at(10_000)).expect(400);
    await ask(5, at(-5)).expect(400);
  });

  test('a table says what is missing instead of filling it', async () => {
    const table = await call(ana, 'get_averages', {
      metrics: ['heart_rate', 'steps'],
      every: '5 minutes',
      ...period,
    });
    expect(table.columns).toEqual([
      'start',
      'heart_rate average',
      'heart_rate min',
      'heart_rate max',
      'heart_rate coverage',
      'steps total',
    ]);
    const start = (minutes: number) => at(minutes).replace('.000Z', '+00:00');
    expect(table.rows).toEqual([
      [start(0), 60, 60, 60, 1, 100],
      [start(5), 120, 120, 120, 1, 100],
      [start(10), null, null, null, 0, null],
      [start(15), null, null, null, 0, null],
      [start(20), 90, 90, 90, 1, 100],
    ]);
    expect(table.whole.heart_rate).toEqual({ average: 90, min: 60, max: 120, coverage: 0.6 });
    expect(table.warnings.join(' ')).toMatch(/heart_rate: only 60%.*recorded only 60%/);
  });

  test('periods side by side', async () => {
    const { periods } = await call(ana, 'compare_periods', {
      metrics: ['heart_rate', 'movement', 'steps'],
      periods: [
        { name: 'rest', from: at(0), to: at(5) },
        { name: 'set', from: at(5), to: at(10) },
        { name: 'gap', from: at(10), to: at(20) },
      ],
      timezone: 'UTC',
    });
    expect(periods).toMatchObject([
      {
        name: 'rest',
        heart_rate: { average: 60, coverage: 1 },
        steps: { total: 100 },
        warnings: [],
      },
      { name: 'set', heart_rate: { average: 120, coverage: 1 }, movement: { average: 0 } },
      { name: 'gap', heart_rate: { average: null, coverage: 0 }, steps: { total: null } },
    ]);
    expect(periods[2].warnings[0]).toBe('heart_rate: no usable data in this time.');
  });

  test('days start at midnight where the person is', async () => {
    const days = await call(ana, 'get_averages', {
      metrics: ['heart_rate'],
      every: 'day',
      from: at(-24 * 60),
      to: at(24 * 60),
      timezone: 'Asia/Tokyo',
    });
    expect(days.rows.map(([start]: string[]) => start!.slice(10))).toEqual([
      'T21:00:00+09:00',
      'T00:00:00+09:00',
      'T00:00:00+09:00',
    ]);
    expect(days.rows.map((row: unknown[]) => row[1])).toEqual([null, 90, null]);
  });

  test('labels, notes and places, but not which apps the person uses', async () => {
    const start = (minutes: number) => at(minutes).replace('.000Z', '+00:00');
    expect((await call(ana, 'list_labels', period)).labels).toEqual([
      { name: 'Set', from: start(5), to: start(10) },
    ]);
    const kinds = ['note', 'place', 'screen'];
    expect((await call(ana, 'list_activity', { kinds, ...period })).activity).toEqual([
      { kind: 'place', name: 'Gym', from: start(0), to: null },
      { kind: 'note', text: 'Slept badly', at: start(1) },
      { kind: 'note', text: 'Stairs', from: start(4), to: start(6) },
    ]);
    const refused = await call(ana, 'list_activity', { kinds: ['app'], ...period });
    expect(refused.error).toBeTruthy();
  });

  test('says what there is', async () => {
    const status = await call(ana, 'get_status', { timezone: 'UTC' });
    expect(status).toMatchObject({
      dataFrom: at(0).replace('.000Z', '+00:00'),
      watches: [{ name: "Ana's watch", recording: null }],
      labels: [{ name: 'Set', count: 1 }],
    });
    expect(Object.keys(status.metrics)).toContain('heart_rate_variability');
  });

  test('Ben sees nothing of Ana, whatever he sends along', async () => {
    const status = await call(ben, 'get_status', { timezone: 'UTC' });
    expect(status).toMatchObject({ dataFrom: null, dataUntil: null, watches: [], labels: [] });
    const { body } = await app.http.get('/v1/devices').set(await newUser(app, 'c@example.com'));
    expect(body).toEqual([]);
    const smuggled = { userId: 'ana@example.com', user_id: 'ana@example.com' };
    const table = await call(ben, 'get_averages', {
      metrics: ['heart_rate', 'steps'],
      every: 'hour',
      ...period,
      ...smuggled,
    });
    expect(table.whole).toEqual({
      heart_rate: { average: null, min: null, max: null, coverage: 0 },
      steps: { total: null },
    });
    expect(JSON.stringify(table.warnings)).not.toContain('newest data');
    expect((await call(ben, 'list_labels', period)).labels).toEqual([]);
    const all = { kinds: ['note', 'place', 'screen'], ...period };
    expect((await call(ben, 'list_activity', all)).activity).toEqual([]);
  });

  test('refuses what makes no sense, in words the model can use', async () => {
    const ask = (changes: object) =>
      call(ana, 'get_averages', { metrics: ['heart_rate'], every: 'hour', ...period, ...changes });
    expect((await ask({ to: at(-5) })).error).toMatch(/after/);
    expect((await ask({ from: at(-60 * 24 * 40) })).error).toMatch(/31 days/);
    expect((await ask({ from: at(-60 * 24), every: 'minute' })).error).toMatch(/longer steps/);
    expect((await ask({ from: '2026-01-05T10:00:00' })).error).toBeTruthy();
    expect((await ask({ timezone: 'Moon/Base' })).error).toBeTruthy();
    expect((await ask({ from: '2099-01-01T00:00:00Z', to: '2099-01-02T00:00:00Z' })).error).toMatch(
      /future/,
    );
  });

  test('files from before get their averages, and until then an answer says so', async () => {
    const get = app.storage.get;
    app.storage.get = () => Promise.reject(new Error('bucket is down'));
    await app.db.execute(sql`update block set minutes = null`);
    const ask = () =>
      call(ana, 'get_averages', { metrics: ['heart_rate'], every: 'hour', ...period });
    const early = await ask();
    expect(early.whole.heart_rate.average).toBeNull();
    expect(early.warnings.join(' ')).toContain('3 files of this time have no averages yet');
    await app.averages.fillIn();
    app.storage.get = get;
    await app.averages.fillIn();
    expect((await ask()).whole.heart_rate.average).toBe(90);
  });
});
