// Prepares the dedicated test database: creates it if needed and applies any
// pending migrations (`prisma migrate deploy` – non-destructive, no reset).
// Tests create uniquely-named companies per run, so no data reset is needed.
// Refuses to run unless TEST_DATABASE_URL is set and names a database
// different from the development database.
import { spawnSync } from 'node:child_process';
import dotenv from 'dotenv';

dotenv.config({ quiet: true });

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) {
  console.error('[test-db] TEST_DATABASE_URL is not set (see .env.example).');
  process.exit(1);
}

const dbName = (url) => new URL(url).pathname.replace(/^\//, '');
if (process.env.DATABASE_URL && dbName(process.env.DATABASE_URL) === dbName(testUrl)) {
  console.error('[test-db] TEST_DATABASE_URL must point at a different database than DATABASE_URL.');
  process.exit(1);
}

console.log(`[test-db] applying migrations to test database "${dbName(testUrl)}"...`);
// Fixed command string (no user input); a shell is needed to resolve npx on Windows.
const result = spawnSync('npx prisma migrate deploy', {
  stdio: ['ignore', 'ignore', 'inherit'],
  shell: true,
  env: { ...process.env, DATABASE_URL: testUrl, PRISMA_HIDE_UPDATE_MESSAGE: '1' },
});

if (result.status !== 0) {
  console.error('[test-db] failed to prepare the test database.');
  process.exit(result.status ?? 1);
}
console.log('[test-db] ready.');
