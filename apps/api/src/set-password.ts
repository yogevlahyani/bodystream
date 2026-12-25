import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { hashPassword } from 'better-auth/crypto';
import { and, eq } from 'drizzle-orm';
import { MAX_PASSWORD, MIN_PASSWORD } from './auth.js';
import { createDb, type Db } from './db.js';
import { account, session, user } from './schema.js';

/**
 * For whoever runs the server, when a reset by email isn't possible: sets a new password for an
 * account and ends its sign-ins. Watches and connected apps don't use the password, so they carry on.
 */
export async function setPassword(db: Db, email: string, password: string) {
  if (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD)
    throw new Error(`The password needs ${MIN_PASSWORD} to ${MAX_PASSWORD} characters.`);
  const hash = await hashPassword(password);
  await db.transaction(async (tx) => {
    const [found] = await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, email.trim().toLowerCase()));
    if (!found) throw new Error('No account has this email.');
    const changed = await tx
      .update(account)
      .set({ password: hash, updatedAt: new Date() })
      .where(and(eq(account.userId, found.id), eq(account.providerId, 'credential')))
      .returning({ id: account.id });
    if (changed.length !== 1) throw new Error('This account has no password to change.');
    await tx.delete(session).where(eq(session.userId, found.id));
  });
}

/** Asks in the terminal. What is typed for a hidden question is never shown. */
function ask(question: string, hidden = false): Promise<string> {
  let quiet = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!quiet) process.stdout.write(chunk);
      done();
    },
  });
  const terminal = createInterface({
    input: process.stdin,
    output,
    terminal: true,
    historySize: 0,
  });
  return new Promise((resolve, reject) => {
    terminal.once('SIGINT', () => {
      terminal.close();
      process.stdout.write('\n');
      reject(new Error('Stopped. Nothing was changed.'));
    });
    terminal.question(question, (answer) => {
      terminal.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer);
    });
    quiet = hidden;
  });
}

async function main() {
  // Without a terminal the password could show up on the screen or in a log.
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new Error('Run this in a terminal, so that the password can stay hidden.');
  const url = process.env['DATABASE_URL'];
  if (!url) throw new Error("DATABASE_URL isn't set here. Run this inside the server's container.");
  const db = createDb(url);
  try {
    const email = await ask('Email of the account: ');
    const password = await ask(
      `New password, at least ${MIN_PASSWORD} characters (hidden): `,
      true,
    );
    if (password !== (await ask('The same again (hidden): ', true)))
      throw new Error('Those were not the same. Nothing was changed.');
    await setPassword(db, email, password);
    console.log('Done. Sign in with the new password. Every phone and browser was signed out.');
  } finally {
    await db.$client.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
