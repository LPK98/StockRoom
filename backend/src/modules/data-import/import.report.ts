import type { SpreadsheetFinding, RowValidation } from './spreadsheet.validation.js';
import type { SpreadsheetRow } from './excel.parser.js';

export interface LoadedRowReport {
  status: 'loaded';
  rowNumber: number;
  values: SpreadsheetRow['values'];
  findings: SpreadsheetFinding[];
}

export interface CorrectedRowReport {
  status: 'corrected';
  rowNumber: number;
  originalValues: SpreadsheetRow['values'];
  values: SpreadsheetRow['values'];
  corrections: string[];
}

export interface SkippedRowReport {
  status: 'skipped';
  rowNumber: number;
  findings: SpreadsheetFinding[];
}

export type ImportRowReport = LoadedRowReport | CorrectedRowReport | SkippedRowReport;

export interface ImportReport {
  worksheetName: string;
  rows: ImportRowReport[];
  summary: { loaded: number; corrected: number; skipped: number };
}

/** Produce statuses without changing values. No corrected rows are emitted by this slice. */
export function createImportReport(
  worksheetName: string,
  rows: SpreadsheetRow[],
  validations: RowValidation[],
): ImportReport {
  const validationByRow = new Map(validations.map((validation) => [validation.rowNumber, validation]));
  const reports: ImportRowReport[] = rows.map((row) => {
    const validation = validationByRow.get(row.rowNumber);
    if (!validation || !validation.valid) {
      return {
        status: 'skipped',
        rowNumber: row.rowNumber,
        findings: validation?.findings ?? [
          { kind: 'invalid-format', column: 'row', message: 'Row validation result is missing' },
        ],
      };
    }
    return { status: 'loaded', rowNumber: row.rowNumber, values: row.values, findings: validation.findings };
  });

  const summary = {
    loaded: reports.filter((row) => row.status === 'loaded').length,
    corrected: reports.filter((row) => row.status === 'corrected').length,
    skipped: reports.filter((row) => row.status === 'skipped').length,
  };
  return { worksheetName, rows: reports, summary };
}
