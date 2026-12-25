import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { encodeBlock } from '@bodystream/blocks';
import { Client } from 'pg';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { AveragesService } from '../src/averages.service.js';
import { createDb, DB, type Db } from '../src/db.js';
import { loadEnv } from '../src/env.js';
import { runMigrations } from '../src/migrate.js';
import { MemoryStorage } from '../src/storage.js';

export const SIGNUP_CODE = 'let-me-in';
export const PASSWORD = 'correct horse battery';

const admin = async (sql: string) => {
  const client = new Client({ connectionString: process.env['DATABASE_URL'] });
  await client.connect();
  await client.query(sql);
  await client.end();
};

/** A real server on a fresh database of its own. */
export async function startApp(
  overrides: Record<string, string> = {},
  fetchClientMetadata?: Parameters<typeof createApp>[2],
) {
  const base = process.env['DATABASE_URL'];
  if (!base) throw new Error('Set DATABASE_URL to a Postgres that tests may create databases in');
  const name = `test_${randomUUID().replaceAll('-', '')}`;
  await admin(`create database ${name}`);
  const url = new URL(base);
  url.pathname = name;

  const migrator = createDb(url.href);
  await runMigrations(migrator);
  await migrator.$client.end();

  const storage = new MemoryStorage();
  const app: NestExpressApplication = await createApp(
    loadEnv({
      PUBLIC_URL: 'http://localhost:3000',
      DATABASE_URL: url.href,
      BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret',
      SIGNUP_CODE,
      S3_ENDPOINT: 'http://unused.invalid',
      S3_BUCKET: 'unused',
      S3_ACCESS_KEY_ID: 'unused',
      S3_SECRET_ACCESS_KEY: 'unused',
      ...overrides,
    }),
    storage,
    fetchClientMetadata,
  );
  await app.init();
  return {
    http: request(app.getHttpServer()),
    db: app.get<Db>(DB),
    averages: app.get(AveragesService),
    storage,
    listen: (port: number) => app.listen(port),
    stop: async () => {
      await app.close();
      await admin(`drop database ${name} with (force)`);
    },
  };
}
export type TestApp = Awaited<ReturnType<typeof startApp>>;

export const signUp = (app: TestApp, email: string, code = SIGNUP_CODE) =>
  app.http
    .post('/api/auth/sign-up/email')
    .set('x-signup-code', code)
    .send({ email, password: PASSWORD, name: email });

/** Signs up and returns the headers that make a request come from this person. */
export async function newUser(app: TestApp, email: string) {
  const response = await signUp(app, email).expect(200);
  return { Authorization: `Bearer ${response.headers['set-auth-token']}` };
}

export async function newDevice(
  app: TestApp,
  user: Record<string, string>,
  name = 'Watch',
  kind?: 'phone',
) {
  const { body } = await app.http.post('/v1/devices').set(user).send({ name, kind }).expect(201);
  return body as { id: string; token: string };
}

export const sampleBlock = (start: number, count = 3) =>
  gzipSync(
    encodeBlock([
      {
        name: 'ppg',
        columns: [
          ['t', 'i64'],
          ['green', 'i32'],
        ],
        data: {
          t: Array.from({ length: count }, (_, i) => start + i * 40),
          green: Array.from({ length: count }, (_, i) => 2_000_000 + i),
        },
      },
      {
        name: 'heart_rate',
        columns: [
          ['t', 'i64'],
          ['bpm', 'i32'],
        ],
        data: { t: [start], bpm: [61] },
      },
    ]),
  );

export const BOOT = 'abcdef0123456789';

export const upload = (
  app: TestApp,
  device: { id: string; token: string },
  seq: number | string,
  body: Buffer,
  boot = BOOT,
) =>
  app.http
    .post(`/v1/blocks/${device.id}/${boot}/${seq}`)
    .set('Authorization', `Bearer ${device.token}`)
    .set('Content-Type', 'application/gzip')
    .send(body);
