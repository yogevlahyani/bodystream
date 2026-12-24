import { z } from 'zod';

const schema = z.object({
  PORT: z.coerce.number().default(3000),
  /** Public address of this server, e.g. https://watch-data.up.railway.app */
  PUBLIC_URL: z.url(),
  DATABASE_URL: z.string().min(1),
  BETTER_AUTH_SECRET: z.string().min(32),
  /** Needed to create an account. Leave it empty and nobody new can sign up. */
  SIGNUP_CODE: z.string().default(''),
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_FORCE_PATH_STYLE: z.stringbool().default(false),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    throw new Error(`Bad environment variables:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
