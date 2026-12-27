import { createHash, timingSafeEqual } from 'node:crypto';
import { cimd } from '@better-auth/cimd';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import { expo } from '@better-auth/expo';
import { mcp } from '@better-auth/mcp';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { bearer, deviceAuthorization, jwt } from 'better-auth/plugins';
import { and, eq, gt, like } from 'drizzle-orm';
import type { Db } from './db.js';
import type { Env } from './env.js';
import { canMail, sendMail } from './mail.js';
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

/** What an app that connects can do. An app that connected before WRITE existed only reads. */
export const READ = 'data:read';
/** Save labels, and change or delete those that it saved. Nothing else. */
export const WRITE = 'labels:write';
export const mcpUrl = (env: Env) => new URL('/mcp', env.PUBLIC_URL).href;

/** How better-auth names a link that sets a new password. */
const RESET = 'reset-password:';
/** Of one account at a time, so that nobody can fill someone's inbox. */
const MAX_RESET_LINKS = 3;

async function mailResetLink(env: Env, db: Db, user: { id: string; email: string }, token: string) {
  const { verification } = schema;
  const forget = () => db.delete(verification).where(eq(verification.identifier, RESET + token));
  const open = await db.$count(
    verification,
    and(
      eq(verification.value, user.id),
      like(verification.identifier, `${RESET}%`),
      gt(verification.expiresAt, new Date()),
    ),
  );
  if (open > MAX_RESET_LINKS) {
    await forget();
    return;
  }
  // Behind the #, the token stays out of the logs of every server on the way.
  const link = new URL(`/connect/reset#${token}`, env.PUBLIC_URL).href;
  const mail = {
    to: user.email,
    subject: 'Set a new Bodystream password',
    text: `Someone asked for a new password for your Bodystream account on ${new URL(link).host}.

Set it here. The link works once, for an hour:
${link}

If that wasn't you, ignore this email. Your password stays as it is.`,
  };
  try {
    await sendMail(env, mail);
  } catch (error) {
    // A link that didn't go out doesn't count as one of the three.
    await forget();
    throw error;
  }
}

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
      resetPasswordTokenExpiresIn: 60 * 60,
      // Doesn't wait for the mail: a slower answer would tell that the account exists.
      sendResetPassword: async ({ user, token }) => {
        mailResetLink(env, db, user, token).catch((error: Error) =>
          console.error(`No mail with a reset link went out. ${error.message}`),
        );
      },
      // Watches and connected apps don't use the password, so they carry on.
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: async ({ user }) => {
        const { verification } = schema;
        await db
          .delete(verification)
          .where(and(eq(verification.value, user.id), like(verification.identifier, `${RESET}%`)));
      },
    },
    // Railway's proxy sets X-Real-IP. X-Forwarded-For can be made up by the caller.
    advanced: { ipAddress: { ipAddressHeaders: ['x-real-ip'] } },
    rateLimit: {
      customRules: {
        '/sign-up/email': { window: 60, max: 5 },
        '/sign-in/email': { window: 60, max: 10 },
        '/request-password-reset': { window: 60, max: 3 },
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
        if (ctx.path === '/request-password-reset' && !canMail(env))
          throw new APIError('BAD_REQUEST', {
            message:
              "This server isn't set up to send email. Whoever runs it can set a new password for you.",
          });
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
        scopes: [READ, WRITE, 'offline_access'],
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
