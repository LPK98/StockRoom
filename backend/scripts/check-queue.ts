/**
 * End-to-end BullMQ check: producer -> Redis -> worker process -> result.
 * Requires the worker to be running (`npm run dev:worker`).
 *   npm run queue:check
 */
import { QueueEvents } from 'bullmq';
import { closeQueues, getQueue, workerConnection } from '../src/queues/connection.js';
import { QueueName, SystemJob } from '../src/queues/queueNames.js';

const TIMEOUT_MS = 10_000;

const queue = getQueue(QueueName.System);
const events = new QueueEvents(QueueName.System, { connection: workerConnection });

try {
  await events.waitUntilReady();
  const started = performance.now();
  const job = await queue.add(SystemJob.Ping, {}, { removeOnComplete: true, removeOnFail: true });
  const result = await job.waitUntilFinished(events, TIMEOUT_MS);
  console.log(
    `[queue:check] OK – job ${job.id} processed by worker in ${Math.round(performance.now() - started)} ms`,
    result,
  );
} catch (error) {
  console.error(
    `[queue:check] FAILED – ${error instanceof Error ? error.message : String(error)}. Is the worker running (npm run dev:worker)?`,
  );
  process.exitCode = 1;
} finally {
  await Promise.allSettled([closeQueues(), events.close()]);
}
