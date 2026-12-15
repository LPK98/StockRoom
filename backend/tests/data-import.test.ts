import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { Job } from 'bullmq';
import * as XLSX from 'xlsx';
import {
  DATA_IMPORT_HEADERS,
  parseExcelWorkbook,
  type SpreadsheetRow,
} from '../src/modules/data-import/excel.parser.js';
import { createImportReport } from '../src/modules/data-import/import.report.js';
import type { WorkbookJobData } from '../src/modules/data-import/import.queue.js';
import {
  validateHeaders,
  validateSpreadsheetRow,
  validateWorkbookRows,
} from '../src/modules/data-import/spreadsheet.validation.js';
import { processDataImportJob } from '../src/queues/workers/data-import.worker.js';
import { DataImportJob } from '../src/queues/queueNames.js';

function makeWorkbook(rows: unknown[][], sheetName = 'ITEM_EXPORT'): Buffer {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), sheetName);
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

function values(overrides: Partial<SpreadsheetRow['values']> = {}): SpreadsheetRow['values'] {
  return {
    ITEM_NM: 'Example item',
    GEN_NM: 'Example generic',
    MFR: 'Example manufacturer',
    BARCD: '0123456789012',
    PK: '10',
    SCH: 'S0',
    EXP: '19-11-2027',
    QTY_S01: 2.5,
    QTY_S02: -1,
    QTY_S03: 0,
    QTY_S04: 0,
    QTY_S05: 0,
    QTY_S06: 0,
    QTY_WH: 4.25,
    COST: 12.5,
    SUPP: 'Supplier',
    ...overrides,
  };
}

describe('Greenkettle ITEM_EXPORT parsing', () => {
  it('requires ITEM_EXPORT and the exact verified header sequence', () => {
    const wrongSheet = makeWorkbook([[...DATA_IMPORT_HEADERS]], 'Sheet1');
    assert.throws(() => parseExcelWorkbook(wrongSheet), /missing required worksheet ITEM_EXPORT/);

    const parsed = parseExcelWorkbook(makeWorkbook([[...DATA_IMPORT_HEADERS], Array(16).fill('value')]));
    assert.deepEqual(validateHeaders(parsed), { valid: true, findings: [] });

    const reordered = [...DATA_IMPORT_HEADERS];
    [reordered[0], reordered[1]] = [reordered[1]!, reordered[0]!];
    const reorderedWorkbook = parseExcelWorkbook(makeWorkbook([reordered]));
    assert.equal(validateHeaders(reorderedWorkbook).valid, false);
  });

  it('preserves source spreadsheet row numbers and raw values', () => {
    const raw = Array<unknown>(16).fill('unchanged');
    raw[0] = 'Repeated item';
    raw[7] = 1.75;
    raw[8] = -0.5;
    const parsed = parseExcelWorkbook(makeWorkbook([[...DATA_IMPORT_HEADERS], raw, raw]));
    assert.equal(parsed.rows[0]?.rowNumber, 2);
    assert.equal(parsed.rows[1]?.rowNumber, 3);
    assert.equal(parsed.rows[0]?.values.QTY_S01, 1.75);
    assert.equal(parsed.rows[0]?.values.QTY_S02, -0.5);
    assert.equal(parsed.rows[0]?.values.ITEM_NM, 'Repeated item');
  });

  it('reads valid Excel date-formatted expiry cells as dates', () => {
    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.aoa_to_sheet([
      [...DATA_IMPORT_HEADERS],
      ['Item', 'Generic', 'Maker', '123', '1', 'S0', 46745, 2, 0, 0, 0, 0, 0, 4, 12, 'Supplier'],
    ]);
    worksheet.G2!.z = 'dd-mm-yyyy';
    XLSX.utils.book_append_sheet(workbook, worksheet, 'ITEM_EXPORT');
    const parsed = parseExcelWorkbook(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer);
    const expiry = parsed.rows[0]?.values.EXP;
    assert.ok(expiry instanceof Date);
    assert.equal(validateSpreadsheetRow(parsed.rows[0]!).valid, true);
    assert.equal(expiry.toISOString().slice(0, 10), '2027-12-24');
  });

  it('does not treat an unformatted numeric expiry cell as an Excel date', () => {
    const parsed = parseExcelWorkbook(
      makeWorkbook([
        [...DATA_IMPORT_HEADERS],
        ['Item', 'Generic', 'Maker', '123', '1', 'S0', 46745, 2, 0, 0, 0, 0, 0, 4, 12, 'Supplier'],
      ]),
    );
    const expiry = parsed.rows[0]?.values.EXP;
    assert.equal(expiry, 46745);
    const validation = validateSpreadsheetRow(parsed.rows[0]!);
    assert.equal(validation.valid, false);
    assert.ok(validation.findings.some((finding) => finding.column === 'EXP' && finding.kind === 'invalid-format'));
  });

  it('requires the header to start at A1', () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([[], [...DATA_IMPORT_HEADERS]]), 'ITEM_EXPORT');
    const parsed = parseExcelWorkbook(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer);
    assert.equal(validateHeaders(parsed).valid, false);
    assert.ok(validateHeaders(parsed).findings.some((finding) => finding.message.includes('cell A1')));
  });
});

describe('spreadsheet validation and reporting', () => {
  it('reports blank values separately without treating them as required-field failures', () => {
    const row = { rowNumber: 18, values: values({ GEN_NM: '', BARCD: undefined, SCH: null, COST: '' }) };
    const validation = validateSpreadsheetRow(row);
    assert.equal(validation.valid, true);
    assert.deepEqual(
      validation.findings.filter((finding) => finding.kind === 'missing').map((finding) => finding.column),
      ['GEN_NM', 'BARCD', 'SCH', 'COST'],
    );
  });

  it('accepts observed expiry formats without converting them', () => {
    for (const expiry of ['19-11-2027', 'Nov-2027', '11/27']) {
      const row = { rowNumber: 2, values: values({ EXP: expiry }) };
      assert.equal(validateSpreadsheetRow(row).valid, true, expiry);
      assert.equal(row.values.EXP, expiry);
    }
  });

  it('reports invalid expiry and nonnumeric quantity formats while preserving raw values', () => {
    const row = { rowNumber: 29, values: values({ EXP: '31-02-2027', QTY_S01: '2.5' }) };
    const validation = validateSpreadsheetRow(row);
    assert.equal(validation.valid, false);
    assert.deepEqual(
      validation.findings.filter((finding) => finding.kind === 'invalid-format').map((finding) => finding.column),
      ['EXP', 'QTY_S01'],
    );
    assert.equal(row.values.EXP, '31-02-2027');
    assert.equal(row.values.QTY_S01, '2.5');
  });

  it('does not treat repeated names, decimals, or negative quantities as invalid', () => {
    const first = { rowNumber: 2, values: values({ QTY_S01: 2.25, QTY_S02: -3 }) };
    const second = { rowNumber: 3, values: values({ QTY_S01: 2.25, QTY_S02: -3 }) };
    const result = validateWorkbookRows({
      worksheetName: 'ITEM_EXPORT',
      headerRowNumber: 1,
      firstColumnNumber: 1,
      headers: [...DATA_IMPORT_HEADERS],
      rows: [first, second],
    });
    assert.deepEqual(
      result.map((entry) => entry.valid),
      [true, true],
    );
  });

  it('reports loaded and skipped rows, with corrected available but not generated', () => {
    const rows: SpreadsheetRow[] = [
      { rowNumber: 2, values: values() },
      { rowNumber: 3, values: values({ EXP: 'not-a-date' }) },
    ];
    const report = createImportReport('ITEM_EXPORT', rows, rows.map(validateSpreadsheetRow));
    assert.deepEqual(report.summary, { loaded: 1, corrected: 0, skipped: 1 });
    assert.equal(report.rows[0]?.status, 'loaded');
    assert.equal(report.rows[1]?.status, 'skipped');
  });
});

describe('data-import BullMQ worker processor', () => {
  it('reads a workbook and returns its row-by-row validation report', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'stockroom-data-import-'));
    const filePath = join(directory, 'items.xlsx');
    try {
      await writeFile(
        filePath,
        makeWorkbook([
          [...DATA_IMPORT_HEADERS],
          ['Item', 'Generic', 'Maker', '123', '1', 'S0', '19-11-2027', 2, 0, 0, 0, 0, 0, 4, 12, 'Supplier'],
          ['Invalid', 'Generic', 'Maker', '123', '1', 'S0', '31-02-2027', 2, 0, 0, 0, 0, 0, 4, 12, 'Supplier'],
        ]),
      );

      const job = {
        name: DataImportJob.ProcessWorkbook,
        data: { filePath },
      } as Job<WorkbookJobData>;
      const report = await processDataImportJob(job, { importDirectory: directory });

      assert.equal(report.worksheetName, 'ITEM_EXPORT');
      assert.deepEqual(report.summary, { loaded: 1, corrected: 0, skipped: 1 });
      assert.equal(report.rows[0]?.rowNumber, 2);
      assert.equal(report.rows[0]?.status, 'loaded');
      assert.equal(report.rows[1]?.rowNumber, 3);
      assert.equal(report.rows[1]?.status, 'skipped');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('rejects an unknown job name and an empty file path', async () => {
    await assert.rejects(
      processDataImportJob({ name: 'other', data: { filePath: 'file.xlsx' } } as Job<WorkbookJobData>),
      /Unknown data import job/,
    );
    await assert.rejects(
      processDataImportJob({ name: DataImportJob.ProcessWorkbook, data: { filePath: ' ' } } as Job<WorkbookJobData>),
      /filePath is required/,
    );
  });

  it('rejects paths outside the import directory and oversized workbooks', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'stockroom-data-import-'));
    const outsideDirectory = await mkdtemp(join(tmpdir(), 'stockroom-outside-'));
    const outsideFile = join(outsideDirectory, 'items.xlsx');
    try {
      await writeFile(outsideFile, makeWorkbook([[...DATA_IMPORT_HEADERS]]));
      const job = { name: DataImportJob.ProcessWorkbook, data: { filePath: outsideFile } } as Job<WorkbookJobData>;
      await assert.rejects(
        processDataImportJob(job, { importDirectory: directory }),
        /inside the configured data import directory/,
      );

      const insideFile = join(directory, 'large.xlsx');
      await writeFile(insideFile, makeWorkbook([[...DATA_IMPORT_HEADERS]]));
      await assert.rejects(
        processDataImportJob({ ...job, data: { filePath: insideFile } } as Job<WorkbookJobData>, {
          importDirectory: directory,
          maxFileSizeBytes: 1,
        }),
        /maximum file size/,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
      await rm(outsideDirectory, { recursive: true, force: true });
    }
  });

  it('rejects a symlink whose target resolves outside the import directory', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'stockroom-data-import-'));
    const outsideDirectory = await mkdtemp(join(tmpdir(), 'stockroom-outside-'));
    const outsideFile = join(outsideDirectory, 'items.xlsx');
    const linkedFile = join(directory, 'linked.xlsx');
    try {
      await writeFile(outsideFile, makeWorkbook([[...DATA_IMPORT_HEADERS]]));
      await symlink(outsideFile, linkedFile);
      await assert.rejects(
        processDataImportJob(
          { name: DataImportJob.ProcessWorkbook, data: { filePath: linkedFile } } as Job<WorkbookJobData>,
          { importDirectory: directory },
        ),
        /inside the configured data import directory/,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
      await rm(outsideDirectory, { recursive: true, force: true });
    }
  });

  it('accepts a workbook exactly at the configured size limit', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'stockroom-data-import-'));
    const filePath = join(directory, 'items.xlsx');
    try {
      await writeFile(
        filePath,
        makeWorkbook([
          [...DATA_IMPORT_HEADERS],
          ['Item', 'Generic', 'Maker', '123', '1', 'S0', '19-11-2027', 2, 0, 0, 0, 0, 0, 4, 12, 'Supplier'],
        ]),
      );
      const fileSizeBytes = (await stat(filePath)).size;
      const report = await processDataImportJob(
        { name: DataImportJob.ProcessWorkbook, data: { filePath } } as Job<WorkbookJobData>,
        { importDirectory: directory, maxFileSizeBytes: fileSizeBytes },
      );
      assert.deepEqual(report.summary, { loaded: 1, corrected: 0, skipped: 0 });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
