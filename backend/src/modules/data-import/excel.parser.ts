import { createRequire } from 'node:module';
import type * as XLSXTypes from 'xlsx';

// SheetJS's Node API is its CommonJS export. Some Node ESM interop versions
// omit the dynamically attached SSF property from the namespace import.
const XLSX = createRequire(import.meta.url)('xlsx') as typeof XLSXTypes;

export const DATA_IMPORT_WORKSHEET = 'ITEM_EXPORT';

export const DATA_IMPORT_HEADERS = [
  'ITEM_NM',
  'GEN_NM',
  'MFR',
  'BARCD',
  'PK',
  'SCH',
  'EXP',
  'QTY_S01',
  'QTY_S02',
  'QTY_S03',
  'QTY_S04',
  'QTY_S05',
  'QTY_S06',
  'QTY_WH',
  'COST',
  'SUPP',
] as const;

export type DataImportHeader = (typeof DATA_IMPORT_HEADERS)[number];
export type SpreadsheetCellValue = string | number | boolean | Date | null | undefined;

export interface SpreadsheetRow {
  /** One-based Excel row number, including the workbook's header row. */
  rowNumber: number;
  values: Record<DataImportHeader, SpreadsheetCellValue>;
}

export interface ParsedWorkbook {
  worksheetName: string;
  headerRowNumber: number;
  firstColumnNumber: number;
  headers: SpreadsheetCellValue[];
  rows: SpreadsheetRow[];
}

function readCellValue(cell: XLSXTypes.CellObject | undefined, uses1904DateSystem: boolean): SpreadsheetCellValue {
  if (!cell) return undefined;
  if (cell.t !== 'n' || typeof cell.v !== 'number' || typeof cell.z !== 'string' || !XLSX.SSF.is_date(cell.z)) {
    return cell.v as SpreadsheetCellValue;
  }

  const dateParts = XLSX.SSF.parse_date_code(cell.v, { date1904: uses1904DateSystem });
  if (!dateParts) return cell.v;

  // Excel dates are calendar values, not instants. Build them in UTC to avoid
  // shifting the represented day when the process runs outside UTC.
  const date = new Date(0);
  date.setUTCFullYear(dateParts.y, dateParts.m - 1, dateParts.d);
  date.setUTCHours(0, 0, 0, 0);
  if (
    date.getUTCFullYear() !== dateParts.y ||
    date.getUTCMonth() !== dateParts.m - 1 ||
    date.getUTCDate() !== dateParts.d
  ) {
    return cell.v;
  }
  return date;
}

/** Preserve raw cell values, converting only explicitly date-formatted numeric cells. */
export function parseExcelWorkbook(input: Buffer | Uint8Array): ParsedWorkbook {
  const workbook = XLSX.read(input, { type: 'buffer', cellDates: false, cellNF: true, raw: true });
  const uses1904DateSystem = Boolean(workbook.Workbook?.WBProps?.date1904);
  const worksheet = workbook.Sheets[DATA_IMPORT_WORKSHEET];
  if (!worksheet) {
    throw new Error(`Workbook is missing required worksheet ${DATA_IMPORT_WORKSHEET}`);
  }

  const range = worksheet['!ref'] ? XLSX.utils.decode_range(worksheet['!ref']) : null;
  if (!range) {
    return { worksheetName: DATA_IMPORT_WORKSHEET, headerRowNumber: 0, firstColumnNumber: 0, headers: [], rows: [] };
  }

  let firstPopulatedCell: { row: number; column: number } | undefined;
  for (const [address, cell] of Object.entries(worksheet)) {
    if (address.startsWith('!') || (cell.v === undefined && !cell.f) || cell.v === null || cell.v === '') continue;
    const { r: row, c: column } = XLSX.utils.decode_cell(address);
    if (
      !firstPopulatedCell ||
      row < firstPopulatedCell.row ||
      (row === firstPopulatedCell.row && column < firstPopulatedCell.column)
    ) {
      firstPopulatedCell = { row, column };
    }
  }
  if (!firstPopulatedCell) {
    return { worksheetName: DATA_IMPORT_WORKSHEET, headerRowNumber: 0, firstColumnNumber: 0, headers: [], rows: [] };
  }

  const readCell = (row: number, column: number): SpreadsheetCellValue => {
    const cell = worksheet[XLSX.utils.encode_cell({ r: row, c: column })];
    return readCellValue(cell, uses1904DateSystem);
  };

  const headers = Array.from({ length: range.e.c - firstPopulatedCell.column + 1 }, (_, offset) =>
    readCell(firstPopulatedCell.row, firstPopulatedCell.column + offset),
  );
  const rows: SpreadsheetRow[] = [];

  for (let sourceRow = firstPopulatedCell.row + 1; sourceRow <= range.e.r; sourceRow += 1) {
    const values = Object.fromEntries(
      DATA_IMPORT_HEADERS.map((header, offset) => [header, readCell(sourceRow, firstPopulatedCell.column + offset)]),
    ) as Record<DataImportHeader, SpreadsheetCellValue>;
    rows.push({ rowNumber: sourceRow + 1, values });
  }

  return {
    worksheetName: DATA_IMPORT_WORKSHEET,
    headerRowNumber: firstPopulatedCell.row + 1,
    firstColumnNumber: firstPopulatedCell.column + 1,
    headers,
    rows,
  };
}
