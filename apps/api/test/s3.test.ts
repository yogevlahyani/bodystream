import { randomUUID } from 'node:crypto';
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { expect, test } from 'vitest';
import type { Env } from '../src/env.js';
import { S3Storage } from '../src/storage.js';

const endpoint = process.env['S3_ENDPOINT'];

test.skipIf(!endpoint)('stores, reads and deletes in a real S3 server', async () => {
  const credentials = { accessKeyId: 'test', secretAccessKey: 'test' };
  const bucket = `test-${randomUUID()}`;
  await new S3Client({
    endpoint: endpoint!,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials,
  }).send(new CreateBucketCommand({ Bucket: bucket }));
  const storage = new S3Storage({
    S3_ENDPOINT: endpoint!,
    S3_REGION: 'us-east-1',
    S3_BUCKET: bucket,
    S3_ACCESS_KEY_ID: credentials.accessKeyId,
    S3_SECRET_ACCESS_KEY: credentials.secretAccessKey,
    S3_FORCE_PATH_STYLE: true,
  } as Env);

  const body = Buffer.from([0, 1, 2, 255]);
  await storage.put('ana/1', body);
  await storage.put('ana/2', body);
  await storage.put('ben/1', body);
  expect(await storage.get('ana/1')).toEqual(body);
  await storage.put('ana/3', body);
  await storage.delete(['ana/1']);
  await expect(storage.get('ana/1')).rejects.toThrow();
  expect(await storage.get('ana/2')).toEqual(body);
  await storage.deletePrefix('ana/');
  await expect(storage.get('ana/3')).rejects.toThrow();
  expect(await storage.get('ben/1')).toEqual(body);
});
