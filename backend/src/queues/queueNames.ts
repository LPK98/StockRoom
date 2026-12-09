/**
 * Central registry of BullMQ queue names.
 *
 * Register infrastructure and feature queues here; processors live under
 * src/queues/workers/.
 */
export const QueueName = {
  System: 'system',
  DataImport: 'data-import',
} as const;

export type QueueName = (typeof QueueName)[keyof typeof QueueName];

export const SystemJob = {
  /** Infrastructure check: the worker answers with "pong" (see scripts/check-queue.ts). */
  Ping: 'system.ping',
} as const;

export const DataImportJob = {
  ProcessWorkbook: 'data-import.process-workbook',
} as const;
