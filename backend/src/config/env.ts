import dotenv from 'dotenv';
import { z } from 'zod';

// Loads backend/.env for local development. On Render, variables come from the
// service environment (render.yaml / dashboard) and no .env file exists.
dotenv.config({ quiet: true });

const booleanFromString = z.enum(['true', 'false', '1', '0']).transform((value) => value === 'true' || value === '1');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** Render injects PORT (default 10000); locally defaults to 5000. */
  PORT: z.coerce.number().int().positive().default(5000),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  REDIS_HOST: z.string().min(1).default('localhost'),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_PASSWORD: z
    .string()
    .optional()
    .transform((value) => (value ? value : undefined)),
  /** BullMQ queues. When false the API runs without queue producers. */
  QUEUES_ENABLED: booleanFromString.default(true),

  /** Directory workers may read workbook files from. */
  DATA_IMPORT_DIRECTORY: z.string().min(1).default('data/imports'),
  /** Maximum workbook size accepted by data-import workers, in bytes. */
  DATA_IMPORT_MAX_FILE_SIZE_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(25 * 1024 * 1024),

  /** Comma-separated browser origins allowed to call the API cross-origin. */
  CORS_ORIGIN: z.string().default('http://localhost:5173'),

  /** Serve the built React app (frontend/dist) from the API – used on Render. */
  SERVE_FRONTEND: booleanFromString.default(false),
  /** Path to the built frontend, relative to the backend working directory. */
  FRONTEND_DIST_DIR: z.string().default('../frontend/dist'),

  /** Set automatically by Render; shown by /api/health. */
  RENDER_GIT_COMMIT: z.string().optional(),
  RENDER_SERVICE_NAME: z.string().optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const problems = parsed.error.issues.map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`).join('\n');
  // Fail fast: the API must not start with an invalid configuration.
  throw new Error(`Invalid environment configuration:\n${problems}`);
}

export const env = parsed.data;
export type Env = typeof env;

export const corsOrigins = env.CORS_ORIGIN.split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

export const appVersion = env.RENDER_GIT_COMMIT?.slice(0, 7) ?? 'local';
