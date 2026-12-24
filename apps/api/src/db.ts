import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.js';

export type Db = NodePgDatabase<typeof schema> & { $client: Pool };
export const DB = Symbol('DB');

export const createDb = (url: string): Db =>
  drizzle(new Pool({ connectionString: url }), { schema });
