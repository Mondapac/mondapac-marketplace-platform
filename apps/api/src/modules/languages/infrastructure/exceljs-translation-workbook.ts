import { Workbook } from 'exceljs';
import type {
  TranslationWorkbookContent,
  TranslationWorkbookWriter,
} from '../application/ports/translation-workbook';

/** Column widths of the translator's file: #, Type, Key, English, Notes, translation, fingerprint, status, version. */
const WIDTHS = [6, 8, 36, 60, 44, 60, 16, 16, 10] as const;
const TRANSLATION_COLUMN = 6;

/**
 * The exceljs adapter of the translator's file. **Every cell is written as a string value**, never
 * a number, a date or a formula (exceljs makes a formula only from an object with a `formula` key,
 * which this adapter never builds); the application has already put a leading quote on any text
 * that a spreadsheet would run as a formula. The language's sheet comes first, then "Read me".
 */
export class ExceljsTranslationWorkbook implements TranslationWorkbookWriter {
  async build(content: TranslationWorkbookContent): Promise<Uint8Array> {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet(content.languageName, {
      views: [{ state: 'frozen', xSplit: 0, ySplit: 1 }],
    });
    WIDTHS.forEach((width, index) => {
      sheet.getColumn(index + 1).width = width;
    });
    content.rows.forEach((cells, index) => {
      const row = sheet.addRow([...cells]);
      if (index === 0) row.font = { bold: true };
      row.getCell(TRANSLATION_COLUMN).alignment = {
        wrapText: true,
        vertical: 'top',
        ...(content.rightToLeft ? { readingOrder: 'rtl' as const } : {}),
      };
      row.getCell(4).alignment = { wrapText: true, vertical: 'top' };
    });
    const readMe = workbook.addWorksheet('Read me');
    readMe.getColumn(1).width = 120;
    content.readMe.forEach((line, index) => {
      const row = readMe.addRow([line]);
      row.getCell(1).alignment = { wrapText: true, vertical: 'top' };
      if (index === 0) row.font = { bold: true };
    });
    return new Uint8Array(await workbook.xlsx.writeBuffer());
  }
}
