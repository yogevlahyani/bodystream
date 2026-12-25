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
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import type { StreamStats } from '@bodystream/blocks';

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

// --- our tables ---

export interface Live {
  recording: boolean;
  /** Why a sensor gives nothing, in words for the person. */
  problem: string | null;
  /** The newest sample of each stream, without its time. */
  values: Record<string, number[]>;
}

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
  },
  (t) => [
    unique('block_device_boot_seq').on(t.deviceId, t.boot, t.seq),
    index().on(t.userId, t.startsAt),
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
