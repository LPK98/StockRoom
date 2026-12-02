import { Redis } from 'ioredis';
import { logger } from '../utils/logger.js';
import { withTimeout } from '../utils/timeout.js';
import { env } from './env.js';

/**
 * Base connection settings shared by the app's Redis client and BullMQ.
 * Kept as a plain object: BullMQ 6 and ioredis 6 each declare their own
 * RedisOptions type, and a plain object satisfies both.
 * On Render, REDIS_HOST / REDIS_PORT come from the Key Value instance.
 */
export const redisConnectionOptions = {
  host: env.REDIS_HOST,
  port: env.REDIS_PORT,
  ...(env.REDIS_PASSWORD ? { password: env.REDIS_PASSWORD } : {}),
};

let client: Redis | undefined;
let lastErrorLoggedAt = 0;

/** Lazily-created general-purpose Redis client (health checks, caching). */
export function getRedis(): Redis {
  if (!client) {
    client = new Redis({
      ...redisConnectionOptions,
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 3000,
    });
    client.on('error', (error: Error) => {
      // Throttle: ioredis emits an error on every reconnect attempt.
      const now = Date.now();
      if (now - lastErrorLoggedAt > 30_000) {
        lastErrorLoggedAt = now;
        logger.warn('Redis connection error', { error: error.message });
      }
    });
  }
  return client;
}

export async function checkRedis(): Promise<{ latencyMs: number }> {
  const redis = getRedis();
  const started = performance.now();
  if (redis.status === 'wait') {
    await withTimeout(redis.connect(), 3000, 'Redis connection timed out');
  }
  const reply = await withTimeout(redis.ping(), 3000, 'Redis PING timed out');
  if (reply !== 'PONG') {
    throw new Error(`Unexpected Redis PING reply: ${reply}`);
  }
  return { latencyMs: Math.round(performance.now() - started) };
}

export async function disconnectRedis(): Promise<void> {
  if (client) {
    await client.quit().catch(() => client?.disconnect());
    client = undefined;
  }
}
