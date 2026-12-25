import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { verification } from '../src/schema.js';
import {
  newDevice,
  newUser,
  PASSWORD,
  sampleBlock,
  startApp,
  type TestApp,
  upload,
} from './helpers.js';

const NEW = 'a brand new battery';
const resend = vi.spyOn(globalThis, 'fetch');
const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

let app: TestApp;
beforeAll(async () => {
  app = await startApp({
    RESEND_API_KEY: 'test-key',
    MAIL_FROM: 'Bodystream <bodystream@example.com>',
  });
});
beforeEach(() => {
  logged.mockClear();
  resend.mockReset().mockImplementation(async () => Response.json({ id: 'mail' }));
});
afterAll(async () => {
  vi.restoreAllMocks();
  await app?.stop();
});

const forgot = (email: string, server = app) =>
  server.http.post('/api/auth/request-password-reset').send({ email });
const reset = (token: string, newPassword = NEW) =>
  app.http.post('/api/auth/reset-password').send({ token, newPassword });
const signIn = (email: string, password: string) =>
  app.http.post('/api/auth/sign-in/email').send({ email, password });

const mails = () =>
  resend.mock.calls.map(
    ([, init]) => JSON.parse(String(init?.body)) as { from: string; to: string; text: string },
  );
const tokens = () => mails().map(({ text }) => /\/connect\/reset#(\S+)/.exec(text)![1]!);
const sent = (count: number) => vi.waitFor(() => expect(resend).toHaveBeenCalledTimes(count));

test('the link sets a new password once, ends old sign-ins, and the watch carries on', async () => {
  const user = await newUser(app, 'forgot@example.com');
  const other = await newUser(app, 'other@example.com');
  const device = await newDevice(app, user);

  await forgot('Forgot@Example.com').expect(200);
  await forgot('forgot@example.com').expect(200);
  await sent(2);
  expect(String(resend.mock.calls[0]![0])).toBe('https://api.resend.com/emails');
  expect(resend.mock.calls[0]![1]?.headers).toMatchObject({ Authorization: 'Bearer test-key' });
  expect(mails()[0]).toMatchObject({
    from: 'Bodystream <bodystream@example.com>',
    to: 'forgot@example.com',
  });
  expect(mails()[0]!.text).toContain('http://localhost:3000/connect/reset#');
  const [first, second] = tokens() as [string, string];

  await reset(first, 'too short').expect(400);
  await app.http.get('/v1/devices').set(user).expect(200);
  await reset(first).expect(200);

  // Neither this link nor one that was still open works any more.
  for (const token of [first, second, '', 'made up']) {
    const { body } = await reset(token, 'somebody else entirely').expect(400);
    expect(body.code).toBe('INVALID_TOKEN');
  }
  await signIn('forgot@example.com', PASSWORD).expect(401);
  await signIn('forgot@example.com', NEW).expect(200);
  await app.http.get('/v1/devices').set(user).expect(401);
  await upload(app, device, 0, sampleBlock(Date.now())).expect(201);

  await app.http.get('/v1/devices').set(other).expect(200);
  await signIn('other@example.com', PASSWORD).expect(200);
});

test('a link ends after an hour', async () => {
  await newUser(app, 'late@example.com');
  await forgot('late@example.com').expect(200);
  await sent(1);
  const [token] = tokens() as [string];
  const row = eq(verification.identifier, `reset-password:${token}`);
  const [open] = await app.db.select().from(verification).where(row);
  const left = open!.expiresAt.getTime() - Date.now();
  expect(left).toBeGreaterThan(59 * 60_000);
  expect(left).toBeLessThanOrEqual(60 * 60_000);
  await app.db.update(verification).set({ expiresAt: new Date() }).where(row);
  await reset(token).expect(400);
  await signIn('late@example.com', PASSWORD).expect(200);
});

test('the answer never tells whether an email has an account', async () => {
  await newUser(app, 'here@example.com');
  // The mail service hangs. The answer must not wait for it.
  resend.mockImplementation(() => new Promise(() => {}));
  const here = await forgot('here@example.com').expect(200);
  const nobody = await forgot('nobody@example.com').expect(200);
  expect(here.body).toEqual(nobody.body);
  await sent(1);

  resend.mockImplementation(async () =>
    Response.json({ message: 'No mail to here@example.com' }, { status: 403 }),
  );
  const failed = await forgot('here@example.com').expect(200);
  expect(failed.body).toEqual(nobody.body);
  await vi.waitFor(() => expect(logged).toHaveBeenCalled());
  const line = String(logged.mock.calls[0]);
  expect(line).toContain('Resend answered 403: No mail to (address)');
  expect(line).not.toContain('test-key');
});

test('one account gets at most 3 links an hour', async () => {
  await newUser(app, 'flood@example.com');
  await newUser(app, 'calm@example.com');
  for (const count of [1, 2, 3]) {
    await forgot('flood@example.com').expect(200);
    await sent(count);
  }
  await forgot('flood@example.com').expect(200);
  await forgot('calm@example.com').expect(200);
  await sent(4);
  expect(mails().map(({ to }) => to)).toEqual([
    ...Array(3).fill('flood@example.com'),
    'calm@example.com',
  ]);
  // The links that did go out still work.
  await reset(tokens()[2]!).expect(200);
});

test('a link that could not be sent does not count', async () => {
  await newUser(app, 'retry@example.com');
  resend.mockImplementation(async () => new Response('down', { status: 500 }));
  for (const count of [1, 2, 3, 4]) {
    await forgot('retry@example.com').expect(200);
    await vi.waitFor(() => expect(logged).toHaveBeenCalledTimes(count));
  }
  resend.mockImplementation(async () => Response.json({ id: 'mail' }));
  await forgot('retry@example.com').expect(200);
  await sent(5);
  await reset(tokens()[4]!).expect(200);
});

test('without a mail key the server runs, and says that it sends no mail', async () => {
  const missing: Record<string, string>[] = [
    {},
    { RESEND_API_KEY: 'test-key' },
    { MAIL_FROM: 'a@example.com' },
  ];
  for (const half of missing) {
    const quiet = await startApp(half);
    try {
      await newUser(quiet, 'me@example.com');
      for (const email of ['me@example.com', 'nobody@example.com']) {
        const { body } = await forgot(email, quiet).expect(400);
        expect(body.message).toContain("isn't set up to send email");
      }
      expect(resend).not.toHaveBeenCalled();
    } finally {
      await quiet.stop();
    }
  }
});
