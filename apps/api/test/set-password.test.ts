import { afterAll, beforeAll, expect, test } from 'vitest';
import { setPassword } from '../src/set-password.js';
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
let app: TestApp;
beforeAll(async () => {
  app = await startApp();
});
afterAll(() => app?.stop());

const signIn = (email: string, password: string) =>
  app.http.post('/api/auth/sign-in/email').send({ email, password });

test('a new password works, the old one and old sign-ins stop, the watch carries on', async () => {
  const user = await newUser(app, 'forgot@example.com');
  const other = await newUser(app, 'other@example.com');
  const device = await newDevice(app, user);

  await setPassword(app.db, ' Forgot@Example.com ', NEW);

  await signIn('forgot@example.com', PASSWORD).expect(401);
  const { headers } = await signIn('forgot@example.com', NEW).expect(200);
  await app.http.get('/v1/devices').set(user).expect(401);
  const again = { Authorization: `Bearer ${headers['set-auth-token']}` };
  const { body } = await app.http.get('/v1/devices').set(again).expect(200);
  expect(body).toMatchObject([{ id: device.id, revokedAt: null }]);
  await upload(app, device, 0, sampleBlock(Date.now())).expect(201);

  await app.http.get('/v1/devices').set(other).expect(200);
  await signIn('other@example.com', PASSWORD).expect(200);
});

test('refuses a short password and an unknown email, and changes nothing', async () => {
  const user = await newUser(app, 'keep@example.com');
  await expect(setPassword(app.db, 'keep@example.com', 'short')).rejects.toThrow('12 to 128');
  await expect(setPassword(app.db, 'nobody@example.com', NEW)).rejects.toThrow('No account');
  await app.http.get('/v1/devices').set(user).expect(200);
  await signIn('keep@example.com', PASSWORD).expect(200);
});
