import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import type { StreamStats } from '@bodystream/blocks';
import type { Minutes } from './minutes.js';

const time = (name: string) => timestamp(name, { withTimezone: true });
const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

// --- better-auth's own tables ---

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: time('created_at').notNull().defaultNow(),
  updatedAt: time('updated_at').notNull().defaultNow(),
});

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    token: text('token').notNull().unique(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    expiresAt: time('expires_at').notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: time('created_at').notNull().defaultNow(),
    updatedAt: time('updated_at').notNull().defaultNow(),
  },
  (t) => [index().on(t.userId)],
);

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: time('access_token_expires_at'),
    refreshTokenExpiresAt: time('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: time('created_at').notNull().defaultNow(),
    updatedAt: time('updated_at').notNull().defaultNow(),
  },
  (t) => [index().on(t.userId)],
);

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: time('expires_at').notNull(),
    createdAt: time('created_at').notNull().defaultNow(),
    updatedAt: time('updated_at').notNull().defaultNow(),
  },
  (t) => [index().on(t.identifier)],
);

export const deviceCode = pgTable('device_code', {
  id: text('id').primaryKey(),
  deviceCode: text('device_code').notNull().unique(),
  userCode: text('user_code').notNull().unique(),
  userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
  expiresAt: time('expires_at').notNull(),
  status: text('status').notNull(),
  lastPolledAt: time('last_polled_at'),
  pollingInterval: integer('polling_interval'),
  clientId: text('client_id'),
  scope: text('scope'),
});

// --- better-auth's tables for apps that connect through MCP ---

export const jwks = pgTable('jwks', {
  id: text('id').primaryKey(),
  publicKey: text('public_key').notNull(),
  /** Encrypted with BETTER_AUTH_SECRET. */
  privateKey: text('private_key').notNull(),
  createdAt: time('created_at').notNull(),
  expiresAt: time('expires_at'),
  alg: text('alg'),
  crv: text('crv'),
});

/** An app, like Claude. Made from the document that the app publishes about itself. */
export const oauthClient = pgTable(
  'oauth_client',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id').notNull().unique(),
    clientSecret: text('client_secret'),
    clientDiscoveryId: text('client_discovery_id'),
    disabled: boolean('disabled').default(false),
    skipConsent: boolean('skip_consent'),
    enableEndSession: boolean('enable_end_session'),
    subjectType: text('subject_type'),
    scopes: text('scopes').array(),
    clientCredentialsScopes: text('client_credentials_scopes').array().default([]),
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    createdAt: time('created_at'),
    updatedAt: time('updated_at'),
    name: text('name'),
    uri: text('uri'),
    icon: text('icon'),
    contacts: text('contacts').array(),
    tos: text('tos'),
    policy: text('policy'),
    softwareId: text('software_id'),
    softwareVersion: text('software_version'),
    softwareStatement: text('software_statement'),
    redirectUris: text('redirect_uris').array().notNull(),
    postLogoutRedirectUris: text('post_logout_redirect_uris').array(),
    backchannelLogoutUri: text('backchannel_logout_uri'),
    backchannelLogoutSessionRequired: boolean('backchannel_logout_session_required'),
    tokenEndpointAuthMethod: text('token_endpoint_auth_method'),
    applicationType: text('application_type'),
    jwks: text('jwks'),
    jwksUri: text('jwks_uri'),
    grantTypes: text('grant_types').array(),
    responseTypes: text('response_types').array(),
    requirePKCE: boolean('require_pkce'),
    dpopBoundAccessTokens: boolean('dpop_bound_access_tokens').default(false),
    referenceId: text('reference_id'),
    metadata: jsonb('metadata'),
  },
  (t) => [index().on(t.userId)],
);

/** What tokens are for. There is one: this server's /mcp. */
export const oauthResource = pgTable('oauth_resource', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull().unique(),
  name: text('name').notNull(),
  accessTokenTtl: integer('access_token_ttl'),
  refreshTokenTtl: integer('refresh_token_ttl'),
  signingAlgorithm: text('signing_algorithm'),
  signingKeyId: text('signing_key_id'),
  allowedScopes: text('allowed_scopes').array(),
  customClaims: jsonb('custom_claims'),
  dpopBoundAccessTokensRequired: boolean('dpop_bound_access_tokens_required').default(false),
  disabled: boolean('disabled').default(false),
  createdAt: time('created_at'),
  updatedAt: time('updated_at'),
  policyVersion: integer('policy_version').default(1),
  metadata: jsonb('metadata'),
});

export const oauthClientResource = pgTable(
  'oauth_client_resource',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    resourceId: text('resource_id')
      .notNull()
      .references(() => oauthResource.identifier, { onDelete: 'cascade' }),
    metadata: jsonb('metadata'),
    createdAt: time('created_at'),
  },
  (t) => [
    unique('oauth_client_resource_pair').on(t.clientId, t.resourceId),
    index().on(t.resourceId),
  ],
);

export const oauthRefreshToken = pgTable(
  'oauth_refresh_token',
  {
    id: text('id').primaryKey(),
    /** A hash. */
    token: text('token').notNull().unique(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    sessionId: text('session_id').references(() => session.id, { onDelete: 'set null' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    authorizationCodeId: text('authorization_code_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    expiresAt: time('expires_at'),
    createdAt: time('created_at'),
    revoked: time('revoked'),
    rotatedAt: time('rotated_at'),
    rotationReplayResponse: text('rotation_replay_response'),
    rotationReplayExpiresAt: time('rotation_replay_expires_at'),
    authTime: time('auth_time'),
    confirmation: jsonb('confirmation'),
    scopes: text('scopes').array().notNull(),
  },
  (t) => [
    index().on(t.clientId),
    index().on(t.sessionId),
    index().on(t.userId),
    index().on(t.authorizationCodeId),
  ],
);

export const oauthAccessToken = pgTable(
  'oauth_access_token',
  {
    id: text('id').primaryKey(),
    token: text('token').unique(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    sessionId: text('session_id').references(() => session.id, { onDelete: 'set null' }),
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    authorizationCodeId: text('authorization_code_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    refreshId: text('refresh_id').references(() => oauthRefreshToken.id, { onDelete: 'cascade' }),
    expiresAt: time('expires_at'),
    createdAt: time('created_at'),
    revoked: time('revoked'),
    confirmation: jsonb('confirmation'),
    scopes: text('scopes').array().notNull(),
  },
  (t) => [
    index().on(t.clientId),
    index().on(t.sessionId),
    index().on(t.userId),
    index().on(t.authorizationCodeId),
    index().on(t.refreshId),
  ],
);

/** What a person lets an app do. Deleting the row ends it at once. */
export const oauthConsent = pgTable(
  'oauth_consent',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    scopes: text('scopes').array().notNull(),
    createdAt: time('created_at'),
    updatedAt: time('updated_at'),
  },
  (t) => [index().on(t.clientId), index().on(t.userId)],
);

export const oauthClientAssertion = pgTable('oauth_client_assertion', {
  id: text('id').primaryKey(),
  expiresAt: time('expires_at').notNull(),
});

// --- our tables ---

export interface Live {
  recording: boolean;
  /** Resting on the charger. */
  paused?: boolean | undefined;
  /** Why a sensor gives nothing, in words for the person. */
  problem: string | null;
  /** The newest sample of each stream, without its time. */
  values: Record<string, number[]>;
}

export const DEVICE_KINDS = ['watch', 'phone'] as const;

export const device = pgTable(
  'device',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** A phone only adds its own motion. It isn't something to pair, watch or worry about. */
    kind: text('kind', { enum: DEVICE_KINDS }).notNull().default('watch'),
    /** SHA-256 of the device's upload token. The token itself is shown once and never stored. */
    tokenHash: bytea('token_hash').notNull().unique(),
    createdAt: time('created_at').notNull().defaultNow(),
    lastSeenAt: time('last_seen_at'),
    /** What the watch last said about itself, and when. */
    live: jsonb('live').$type<Live>(),
    liveAt: time('live_at'),
    /** Until then somebody has the phone app open, so the watch reports every few seconds. */
    watchedUntil: time('watched_until'),
    revokedAt: time('revoked_at'),
  },
  (t) => [index().on(t.userId), unique('device_id_user_id').on(t.id, t.userId)],
);

export const block = pgTable(
  'block',
  {
    /** Grows with every upload, so "give me what is new" is one number to remember. */
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    userId: text('user_id').notNull(),
    deviceId: uuid('device_id').notNull(),
    /** Random name of one recording session on the device. */
    boot: text('boot').notNull(),
    /** Counts up from 0 within a session, so a missing number is a lost block. */
    seq: integer('seq').notNull(),
    sha256: bytea('sha256').notNull(),
    bytes: integer('bytes').notNull(),
    streams: jsonb('streams').$type<StreamStats[]>().notNull(),
    startsAt: time('starts_at').notNull(),
    endsAt: time('ends_at').notNull(),
    receivedAt: time('received_at').notNull().defaultNow(),
    /** Per-minute numbers made from the samples. Null until that is done. */
    minutes: jsonb('minutes').$type<Minutes>(),
  },
  (t) => [
    unique('block_device_boot_seq').on(t.deviceId, t.boot, t.seq),
    index().on(t.userId, t.startsAt),
    index('block_without_minutes')
      .on(t.id)
      .where(sql`minutes is null`),
    // The database itself refuses a block whose user isn't the owner of its device.
    foreignKey({
      columns: [t.deviceId, t.userId],
      foreignColumns: [device.id, device.userId],
    }).onDelete('cascade'),
  ],
);

/** What someone was doing, from when to when, on the same clock as the samples. */
export const label = pgTable(
  'label',
  {
    /** Made by the watch or the phone, so sending it twice makes one label. */
    id: uuid('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** Null until someone names it on the phone. */
    name: text('name'),
    startsAt: time('starts_at').notNull(),
    /** Null while it runs, or when nobody pressed the end. */
    endsAt: time('ends_at'),
    /** Where on the body, and how strong from 1 to 10, if an app asked. */
    place: text('place'),
    strength: smallint('strength'),
    /** The client id of the app that saved it for the person. Null if it's the person's own. */
    app: text('app'),
    /** Kept as an empty row, so that the watch can't bring it back with a late end. */
    deleted: boolean('deleted').notNull().default(false),
  },
  (t) => [index().on(t.userId, t.startsAt)],
);

export const ACTIVITY_KINDS = ['app', 'screen', 'place', 'note'] as const;

/** What the phone adds, if its owner turned that on: apps in front, screen on, places, notes. */
export const activity = pgTable(
  'activity',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ACTIVITY_KINDS }).notNull(),
    /** The app's name, the place's name, or the words of the note. Never a location. */
    name: text('name').notNull(),
    startsAt: time('starts_at').notNull(),
    /** Null while someone is still at the place. For a note the same as the start. */
    endsAt: time('ends_at'),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind, t.startsAt] })],
);

/** The shape of the body that the page at /body draws. */
export const body = pgTable('body', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  gender: text('gender').$type<'female' | 'male' | 'other'>().notNull(),
  /** Centimetres. */
  height: real('height').notNull(),
  /** Kilograms. */
  weight: real('weight').notNull(),
  /** Percent. Null if the person doesn't know it. */
  bodyFat: real('body_fat'),
  age: integer('age').notNull(),
  /** Where the watch is. */
  wrist: text('wrist').$type<'left' | 'right'>().notNull(),
  /** Where its side with the buttons points. */
  crown: text('crown').$type<'hand' | 'elbow'>().notNull(),
  updatedAt: time('updated_at').notNull().defaultNow(),
});
