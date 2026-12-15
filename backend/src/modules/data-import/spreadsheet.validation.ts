import {
  DATA_IMPORT_HEADERS,
  type ParsedWorkbook,
  type SpreadsheetCellValue,
  type SpreadsheetRow,
} from './excel.parser.js';

export type SpreadsheetFinding =
  { kind: 'missing'; column: string; message: string } | { kind: 'invalid-format'; column: string; message: string };

export interface HeaderValidation {
  valid: boolean;
  findings: SpreadsheetFinding[];
}

export interface RowValidation {
  rowNumber: number;
  findings: SpreadsheetFinding[];
  valid: boolean;
}

const quantityHeaders = ['QTY_S01', 'QTY_S02', 'QTY_S03', 'QTY_S04', 'QTY_S05', 'QTY_S06', 'QTY_WH'] as const;
const missingCell = (value: SpreadsheetCellValue): boolean => value === undefined || value === null || value === '';

function isValidExpiry(value: string): boolean {
  const dayMonthYear = /^(\d{2})-(\d{2})-(\d{4})$/.exec(value);
  if (dayMonthYear) {
    const [, dayText, monthText, yearText] = dayMonthYear;
    const day = Number(dayText);
    const month = Number(monthText);
    const year = Number(yearText);
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
      month >= 1 &&
      month <= 12 &&
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    );
  }

  const monthYearName = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-(\d{4})$/i;
  const monthYearNumeric = /^(0[1-9]|1[0-2])\/(\d{2})$/;
  return monthYearName.test(value) || monthYearNumeric.test(value);
}

function isValidExpiryCell(value: SpreadsheetCellValue): boolean {
  if (value instanceof Date) return Number.isFinite(value.getTime());
  return typeof value === 'string' && isValidExpiry(value);
}

/** Require the verified header names in their verified order, with no extras. */
export function validateHeaders(workbook: ParsedWorkbook): HeaderValidation {
  const findings: SpreadsheetFinding[] = [];
  if (workbook.headerRowNumber !== 1 || workbook.firstColumnNumber !== 1) {
    findings.push({
      kind: 'invalid-format',
      column: 'headers',
      message: 'Expected the header row to begin at cell A1',
    });
  }
  DATA_IMPORT_HEADERS.forEach((expected, index) => {
    const actual = workbook.headers[index];
    if (missingCell(actual)) {
      findings.push({ kind: 'missing', column: expected, message: `Missing header ${expected}` });
    } else if (actual !== expected) {
      findings.push({
        kind: 'invalid-format',
        column: expected,
        message: `Expected header ${expected} at position ${index + 1}; received ${String(actual)}`,
      });
    }
  });
  if (workbook.headers.length > DATA_IMPORT_HEADERS.length) {
    findings.push({
      kind: 'invalid-format',
      column: 'headers',
      message: `Expected ${DATA_IMPORT_HEADERS.length} headers; received ${workbook.headers.length}`,
    });
  }
  return { valid: findings.length === 0, findings };
}

/** Missing cells are reported but do not invalidate a row because no required-field rules are approved. */
export function validateSpreadsheetRow(row: SpreadsheetRow): RowValidation {
  const findings: SpreadsheetFinding[] = [];

  for (const header of DATA_IMPORT_HEADERS) {
    const value = row.values[header];
    if (missingCell(value)) findings.push({ kind: 'missing', column: header, message: `${header} is blank` });
  }

  const expiry = row.values.EXP;
  if (!missingCell(expiry) && !isValidExpiryCell(expiry)) {
    findings.push({
      kind: 'invalid-format',
      column: 'EXP',
      message: 'EXP must be a valid Excel date or match DD-MM-YYYY, Mon-YYYY, or MM/YY',
    });
  }

  for (const column of quantityHeaders) {
    const value = row.values[column];
    if (!missingCell(value) && (typeof value !== 'number' || !Number.isFinite(value))) {
      findings.push({ kind: 'invalid-format', column, message: `${column} must be a numeric spreadsheet cell` });
    }
  }

  return {
    rowNumber: row.rowNumber,
    findings,
    valid: !findings.some((finding) => finding.kind === 'invalid-format'),
  };
}

export function validateWorkbookRows(workbook: ParsedWorkbook): RowValidation[] {
  return workbook.rows.map(validateSpreadsheetRow);
}
