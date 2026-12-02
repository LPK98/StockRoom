import { Worker, type Job } from 'bullmq';
import { logger } from '../../utils/logger.js';
import { workerConnection } from '../connection.js';
import { QueueName, SystemJob } from '../queueNames.js';

/** Infrastructure worker: proves the worker process can consume jobs. */
async function processSystemJob(job: Job): Promise<unknown> {
  switch (job.name) {
    case SystemJob.Ping:
      return { pong: true, receivedAt: new Date().toISOString() };
    default:
      logger.warn('Unknown system job', { jobId: job.id, name: job.name });
      return undefined;
  }
}

export function createSystemWorker(): Worker {
  const worker = new Worker(QueueName.System, processSystemJob, { connection: workerConnection, concurrency: 1 });
  worker.on('failed', (job, error) => logger.error('System job failed', { jobId: job?.id, error: error.message }));
  worker.on('error', (error) => logger.warn('System worker error', { error: error.message }));
  return worker;
}
