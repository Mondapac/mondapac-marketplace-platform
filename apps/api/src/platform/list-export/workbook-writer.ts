import { Workbook, type CellValue } from 'exceljs';
import { currencyDigits, decimalOf, type FileCell } from './money-cell';

export interface WorkbookSheet {
  readonly name: string;
  /** The first row is the header. */
  readonly rows: readonly (readonly FileCell[])[];
}

/** Writes a whole workbook in memory: for files of a bounded size that a worker makes. */
export interface WorkbookWriter {
  /**
   * An `.xlsx` file with a sheet each. An amount and a count are numbers, so that people can add them up;
   * every other cell is a text and never a formula, whatever it starts with.
   */
  xlsx(sheets: readonly WorkbookSheet[]): Promise<Buffer>;
}

export const WORKBOOK_WRITER = Symbol('LIST_EXPORT_WORKBOOK_WRITER');

/** A number keeps this many digits exactly; a longer amount is written as text. */
const EXACT_DIGITS = 15;

export class ExceljsWorkbookWriter implements WorkbookWriter {
  async xlsx(sheets: readonly WorkbookSheet[]): Promise<Buffer> {
    const workbook = new Workbook();
    for (const { name, rows } of sheets) {
      const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
      for (const cells of rows) {
        const row = sheet.addRow(
          cells.map((cell): CellValue => {
            if (cell === null || typeof cell !== 'object') return cell;
            const decimal = decimalOf(cell);
            return decimal.replace(/\D/g, '').length > EXACT_DIGITS ? decimal : Number(decimal);
          }),
        );
        cells.forEach((cell, n) => {
          if (cell === null || typeof cell !== 'object') return;
          const places = currencyDigits(cell.currency);
          row.getCell(n + 1).numFmt = places === 0 ? '0' : `0.${'0'.repeat(places)}`;
        });
      }
    }
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }
}
