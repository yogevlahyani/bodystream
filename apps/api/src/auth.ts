import { createHash, timingSafeEqual } from 'node:crypto';
import { cimd } from '@better-auth/cimd';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import { expo } from '@better-auth/expo';
import { mcp } from '@better-auth/mcp';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { bearer, deviceAuthorization, jwt } from 'better-auth/plugins';
import { eq } from 'drizzle-orm';
import type { Db } from './db.js';
import type { Env } from './env.js';
import * as schema from './schema.js';
import type { Storage } from './storage.js';

export const AUTH = Symbol('AUTH');
export const WATCH_CLIENT_ID = 'watch';
export const APP_SCHEME = 'bodystream';

export const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest();

export const MIN_PASSWORD = 12;
export const MAX_PASSWORD = 128;

/** Every file of a user is under this prefix. */
export const userPrefix = (userId: string) => `${userId}/`;

/** The only thing an app that connects can do. There is no way for it to change anything. */
export const READ = 'data:read';
export const mcpUrl = (env: Env) => new URL('/mcp', env.PUBLIC_URL).href;

export type Auth = ReturnType<typeof createAuth>;

export function createAuth(
  env: Env,
  db: Db,
  storage: Storage,
  fetchClientMetadata = fetchClientMetadataResource,
) {
  return betterAuth({
    baseURL: env.PUBLIC_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, { provider: 'pg', schema }),
    trustedOrigins: [`${APP_SCHEME}://`],
    // Apps introduce themselves with a document (see cimd below). Nobody registers one here.
    disabledPaths: [
      '/token',
      '/oauth2/register',
      '/oauth2/create-client',
      '/oauth2/update-client',
      '/oauth2/delete-client',
      '/oauth2/client/rotate-secret',
    ],
    emailAndPassword: {
      enabled: true,
      minPasswordLength: MIN_PASSWORD,
      maxPasswordLength: MAX_PASSWORD,
    },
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
      jwt({ disableSettingJwtHeader: true }),
      mcp({
        resource: mcpUrl(env),
        loginPage: '/connect',
        consentPage: '/connect/allow',
        scopes: [READ, 'offline_access'],
        grantTypes: ['authorization_code', 'refresh_token'],
      }),
      // An app's id is the address of a document about it. Only the apps in MCP_CLIENTS are fetched.
      cimd({
        fetchClientMetadataResource: fetchClientMetadata,
        metadataProfile: 'mcp-2026-07-28',
        isMetadataDocumentUrlAllowed: (url) =>
          env.MCP_CLIENTS.some((start) => url.startsWith(start)),
      }),
    ],
  });
}
