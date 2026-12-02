/**
 * Central registry of BullMQ queue names.
 *
 * Only the infrastructure "system" queue exists in the shared environment.
 * Feature queues (e.g. the client data import owned by Mujittapha) add their
 * name here and their processor under src/queues/workers/.
 */
export const QueueName = {
  System: 'system',
} as const;

export type QueueName = (typeof QueueName)[keyof typeof QueueName];

export const SystemJob = {
  /** Infrastructure check: the worker answers with "pong" (see scripts/check-queue.ts). */
  Ping: 'system.ping',
} as const;
