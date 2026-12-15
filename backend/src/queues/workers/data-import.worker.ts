import { open, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { Worker, type Job } from 'bullmq';
import type { ImportReport } from '../../modules/data-import/import.report.js';
import { createImportReport } from '../../modules/data-import/import.report.js';
import { parseExcelWorkbook } from '../../modules/data-import/excel.parser.js';
import type { WorkbookJobData } from '../../modules/data-import/import.queue.js';
import { validateHeaders, validateWorkbookRows } from '../../modules/data-import/spreadsheet.validation.js';
import { logger } from '../../utils/logger.js';
import { env } from '../../config/env.js';
import { workerConnection } from '../connection.js';
import { DataImportJob, QueueName } from '../queueNames.js';

export interface DataImportOptions {
  importDirectory?: string;
  maxFileSizeBytes?: number;
}

async function readWorkbookWithinLimit(filePath: string, maxFileSizeBytes: number): Promise<Buffer> {
  const file = await open(filePath, 'r');
  try {
    const initialInfo = await file.stat();
    if (!initialInfo.isFile()) throw new Error('Workbook filePath must point to a regular file');
    if (initialInfo.size > maxFileSizeBytes) {
      throw new Error(`Workbook exceeds the maximum file size of ${maxFileSizeBytes} bytes`);
    }

    const chunks: Buffer[] = [];
    const chunkSize = 64 * 1024;
    let bytesRead = 0;
    while (bytesRead < maxFileSizeBytes) {
      const chunk = Buffer.allocUnsafe(Math.min(chunkSize, maxFileSizeBytes - bytesRead));
      const { bytesRead: count } = await file.read(chunk, 0, chunk.length, bytesRead);
      if (count === 0) break;
      chunks.push(chunk.subarray(0, count));
      bytesRead += count;
    }

    const finalInfo = await file.stat();
    if (finalInfo.size > maxFileSizeBytes || bytesRead > maxFileSizeBytes) {
      throw new Error(`Workbook exceeds the maximum file size of ${maxFileSizeBytes} bytes`);
    }
    return Buffer.concat(chunks, bytesRead);
  } finally {
    await file.close();
  }
}

export async function processDataImportJob(
  job: Job<WorkbookJobData>,
  options: DataImportOptions = {},
): Promise<ImportReport> {
  if (job.name !== DataImportJob.ProcessWorkbook) throw new Error(`Unknown data import job ${job.name}`);
  if (!job.data.filePath.trim()) throw new Error('A workbook filePath is required');
  const importDirectory = await realpath(resolve(options.importDirectory ?? env.DATA_IMPORT_DIRECTORY));
  const requestedPath = resolve(job.data.filePath);
  const workbookPath = await realpath(requestedPath);
  const pathFromImportDirectory = relative(importDirectory, workbookPath);
  if (
    pathFromImportDirectory === '..' ||
    pathFromImportDirectory.startsWith(`..${sep}`) ||
    isAbsolute(pathFromImportDirectory)
  ) {
    throw new Error('Workbook filePath must be inside the configured data import directory');
  }

  const maxFileSizeBytes = options.maxFileSizeBytes ?? env.DATA_IMPORT_MAX_FILE_SIZE_BYTES;
  const workbook = parseExcelWorkbook(await readWorkbookWithinLimit(workbookPath, maxFileSizeBytes));
  const headerValidation = validateHeaders(workbook);
  if (!headerValidation.valid) {
    throw new Error(
      `Invalid ${workbook.worksheetName} headers: ${headerValidation.findings.map((finding) => finding.message).join('; ')}`,
    );
  }
  return createImportReport(workbook.worksheetName, workbook.rows, validateWorkbookRows(workbook));
}

export function createDataImportWorker(): Worker {
  const worker = new Worker<WorkbookJobData, ImportReport>(QueueName.DataImport, (job) => processDataImportJob(job), {
    connection: workerConnection,
    concurrency: 1,
  });
  worker.on('failed', (job, error) => logger.error('Data import job failed', { jobId: job?.id, error: error.message }));
  worker.on('error', (error) => logger.warn('Data import worker error', { error: error.message }));
  return worker;
}
