import { createHash, timingSafeEqual } from 'node:crypto';
import { expo } from '@better-auth/expo';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { bearer, deviceAuthorization } from 'better-auth/plugins';
import { eq } from 'drizzle-orm';
import type { Db } from './db.js';
import type { Env } from './env.js';
import * as schema from './schema.js';
import type { Storage } from './storage.js';

export const AUTH = Symbol('AUTH');
export const WATCH_CLIENT_ID = 'watch';
export const APP_SCHEME = 'bodystream';

export const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest();

/** Every file of a user is under this prefix. */
export const userPrefix = (userId: string) => `${userId}/`;

export type Auth = ReturnType<typeof createAuth>;

export function createAuth(env: Env, db: Db, storage: Storage) {
  return betterAuth({
    baseURL: env.PUBLIC_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, { provider: 'pg', schema }),
    trustedOrigins: [`${APP_SCHEME}://`],
    emailAndPassword: { enabled: true, minPasswordLength: 12 },
    // Railway's proxy sets X-Real-IP. X-Forwarded-For can be made up by the caller.
    advanced: { ipAddress: { ipAddressHeaders: ['x-real-ip'] } },
    rateLimit: {
      customRules: {
        '/sign-up/email': { window: 60, max: 5 },
        '/sign-in/email': { window: 60, max: 10 },
      },
    },
    user: {
      deleteUser: {
        enabled: true,
        beforeDelete: async ({ id }) => {
          // Stop uploads first, so that nothing arrives behind the deletion.
          await db
            .update(schema.device)
            .set({ revokedAt: new Date() })
            .where(eq(schema.device.userId, id));
          await storage.deletePrefix(userPrefix(id));
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/sign-up/email') return;
        const given = ctx.headers?.get('x-signup-code') ?? '';
        const open = env.SIGNUP_CODE !== '';
        if (!open || !timingSafeEqual(sha256(given), sha256(env.SIGNUP_CODE))) {
          throw new APIError('FORBIDDEN', { message: 'Wrong sign-up code' });
        }
      }),
    },
    plugins: [
      expo(),
      // The watch has no cookies. It uses its session once, to register itself as a device.
      bearer(),
      deviceAuthorization({
        verificationUri: `${APP_SCHEME}://pair`,
        expiresIn: '10m',
        interval: '5s',
        validateClient: (id) => id === WATCH_CLIENT_ID,
      }),
    ],
  });
}
