import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb, type Db } from './db.js';

export const runMigrations = (db: Db) =>
  migrate(db, { migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)) });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const db = createDb(process.env['DATABASE_URL'] ?? '');
  await runMigrations(db);
  await db.$client.end();
  console.log('Migrations done');
}
