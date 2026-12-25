import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { Env } from './env.js';

export const STORAGE = Symbol('STORAGE');

export interface Storage {
  put(key: string, body: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  /** At most 1,000 at a time. */
  delete(keys: string[]): Promise<void>;
  deletePrefix(prefix: string): Promise<void>;
}

export class S3Storage implements Storage {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(env: Env) {
    this.bucket = env.S3_BUCKET;
    this.client = new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      },
    });
  }

  async put(key: string, body: Buffer) {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body }));
  }

  async get(key: string) {
    const object = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return Buffer.from(await object.Body!.transformToByteArray());
  }

  async deletePrefix(prefix: string) {
    for (;;) {
      const page = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix }),
      );
      const keys = (page.Contents ?? []).map(({ Key }) => Key!);
      if (keys.length === 0) return;
      await this.delete(keys);
    }
  }

  async delete(keys: string[]) {
    const Objects = keys.map((Key) => ({ Key }));
    const result = await this.client.send(
      new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects, Quiet: true } }),
    );
    if (result.Errors?.length) throw new Error(`Could not delete ${result.Errors.length} files`);
  }
}

export class MemoryStorage implements Storage {
  readonly files = new Map<string, Buffer>();

  async put(key: string, body: Buffer) {
    this.files.set(key, body);
  }

  async get(key: string) {
    const body = this.files.get(key);
    if (!body) throw new Error(`No file ${key}`);
    return body;
  }

  async delete(keys: string[]) {
    for (const key of keys) this.files.delete(key);
  }

  async deletePrefix(prefix: string) {
    for (const key of this.files.keys()) if (key.startsWith(prefix)) this.files.delete(key);
  }
}
