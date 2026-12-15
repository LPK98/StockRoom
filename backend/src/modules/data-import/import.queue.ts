import type { Job } from 'bullmq';
import { env } from '../../config/env.js';
import { getQueue } from '../../queues/connection.js';
import { DataImportJob, QueueName } from '../../queues/queueNames.js';
import type { ImportReport } from './import.report.js';

export interface WorkbookJobData {
  filePath: string;
}

/** Enqueue a workbook for validation and report generation by the data-import worker. */
export async function enqueueDataImport(filePath: string): Promise<Job<WorkbookJobData, ImportReport>> {
  if (!filePath.trim()) throw new Error('A workbook filePath is required');
  if (!env.QUEUES_ENABLED) throw new Error('BullMQ queues are disabled');

  const queue = getQueue(QueueName.DataImport);
  return queue.add(DataImportJob.ProcessWorkbook, { filePath }) as Promise<Job<WorkbookJobData, ImportReport>>;
}
