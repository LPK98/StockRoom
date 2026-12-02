import { Queue, type QueueOptions } from 'bullmq';
import { env } from '../config/env.js';
import { redisConnectionOptions } from '../config/redis.js';
import { logger } from '../utils/logger.js';
import { withTimeout } from '../utils/timeout.js';
import { QueueName } from './queueNames.js';

/** Connection for producers (Queue). Fails fast instead of hanging when Redis is down. */
export const producerConnection = { ...redisConnectionOptions, enableOfflineQueue: false };

/** Connection for Worker / QueueEvents: BullMQ requires maxRetriesPerRequest = null. */
export const workerConnection = { ...redisConnectionOptions, maxRetriesPerRequest: null };

const queues = new Map<string, Queue>();

/**
 * Returns a shared Queue instance for `name` (created once per process).
 * Use this from feature modules instead of `new Queue(...)`.
 */
export function getQueue(name: QueueName, options: Omit<QueueOptions, 'connection'> = {}): Queue {
  let queue = queues.get(name);
  if (!queue) {
    queue = new Queue(name, {
      connection: producerConnection,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
      ...options,
    });
    queue.on('error', (error: Error) => logger.warn('Queue error', { queue: name, error: error.message }));
    queues.set(name, queue);
  }
  return queue;
}

/**
 * Health check: BullMQ can reach Redis through the system queue.
 * Returns null when queues are disabled (QUEUES_ENABLED=false).
 */
export async function checkQueues(): Promise<{
  latencyMs: number;
  queue: string;
  jobCounts: Record<string, number>;
} | null> {
  if (!env.QUEUES_ENABLED) return null;
  const started = performance.now();
  const queue = getQueue(QueueName.System);
  await withTimeout(queue.waitUntilReady(), 3000, 'BullMQ could not connect to Redis in time');
  const jobCounts = await withTimeout(
    queue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
    3000,
    'BullMQ did not respond in time',
  );
  return { latencyMs: Math.round(performance.now() - started), queue: QueueName.System, jobCounts };
}

export async function closeQueues(): Promise<void> {
  await Promise.allSettled([...queues.values()].map((queue) => queue.close()));
  queues.clear();
}
