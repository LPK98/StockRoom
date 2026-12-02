// Prisma CLI configuration. When this file exists Prisma does not load .env
// itself, so dotenv is loaded here. Existing process env vars take precedence
// (used by scripts/prepare-test-db.mjs to point at the test database).
import 'dotenv/config';
import { defineConfig } from 'prisma/config';

const databaseUrl = process.env.DATABASE_URL;

// `prisma generate` must work without a database (fresh clones, CI, build
// steps). Without DATABASE_URL the engine settings are omitted; commands that
// need the database then fail with a clear P1012 error from schema.prisma.
const engineConfig = databaseUrl ? ({ engine: 'classic', datasource: { url: databaseUrl } } as const) : {};

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  ...engineConfig,
});
