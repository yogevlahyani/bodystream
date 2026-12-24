import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  // Compiled, because drizzle-kit can't resolve the ".js" imports of ESM TypeScript.
  schema: './dist/schema.js',
  out: './drizzle',
});
