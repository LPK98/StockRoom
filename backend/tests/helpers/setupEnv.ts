// MUST be the first import of every integration test file: it points the app
// at the dedicated test database before any application module reads env.
import dotenv from 'dotenv';

dotenv.config({ quiet: true });

if (!process.env.TEST_DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL is not set. See backend/.env.example.');
}

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';
process.env.QUEUES_ENABLED = 'false';
process.env.SERVE_FRONTEND ??= 'false';
