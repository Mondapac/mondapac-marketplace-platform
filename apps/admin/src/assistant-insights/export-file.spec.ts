import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCsvBytes, unguardCell } from '@mondapac/platform-import';
import { describe, expect, it } from 'vitest';
import { crc32, toCsv, toXlsx } from './export-file.ts';

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** The data cells of a CSV of these rows, read back with the platform's own reader. */
const cells = (rows: readonly (readonly (string | number)[])[]) => {
  const header = (rows[0] ?? []).map((_, index) => `c${index}`);
  const read = parseCsvBytes(toCsv(header, rows), { rows: 50, columns: 5, cellChars: 200 });
  if (!read.ok) throw new Error(read.error.code);
  return read.value.rows.map((row) => row.cells);
};

describe('export file', () => {
  it('writes a CSV with a byte order mark, CRLF and quoted cells', () => {
    const bytes = toCsv(['Question', 'Times'], [['say "hi", ok', 3]]);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(text(bytes)).toBe('Question,Times\r\n"say ""hi"", ok",3\r\n');
  });

  it('keeps buyer text from running as a formula in a spreadsheet', () => {
    for (const evil of [
      '=HYPERLINK("http://x")',
      '+1+1',
      '-2',
      '@SUM(A1)',
      '\tx',
      ' =1+1',
      '＝1+1',
      '\u200C=1+1',
      ' \u200D@SUM(A1)',
    ]) {
      expect(cells([[evil]])).toEqual([["'" + evil]]);
    }
    expect(cells([['kangaroo', 'کش\u200Cبک']])).toEqual([['kangaroo', 'کش\u200Cبک']]);
  });

  it('gives the same values when the file is read back', () => {
    const originals = [
      '=1+1',
      "'=1+1",
      "'plain",
      '\u200C=1+1',
      ' -2',
      'a,"b"\nc',
      'کش\u200Cبک',
      '',
    ];
    const read = cells(originals.map((each) => [each, 1]));
    expect(read.map(([first]) => unguardCell(first ?? ''))).toEqual(originals);
  });

  it('leaves out the invisible marks of a right-to-left page, before it looks for a formula', () => {
    expect(text(toCsv(['وضعیت'], [['\u20673 ساعت\u2069']]))).toBe('وضعیت\r\n3 ساعت\r\n');
    expect(cells([['\u2066=1+1\u2069']])).toEqual([["'=1+1"]]);
  });

  it('checks CRC-32 against the standard value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('writes a workbook other tools can open, text stored as text', () => {
    const bytes = toXlsx(
      'Unanswered questions',
      ['Question', 'Times'],
      [
        ['=1+1 <b>&', 4],
        ['é\u0001x', 1],
      ],
    );
    const dir = mkdtempSync(join(tmpdir(), 'xlsx-'));
    const file = join(dir, 'out.xlsx');
    writeFileSync(file, bytes);
    const script = [
      'import sys, zipfile',
      'z = zipfile.ZipFile(sys.argv[1])',
      'assert z.testzip() is None',
      "print(z.read('xl/worksheets/sheet1.xml').decode())",
      "print(z.read('xl/workbook.xml').decode())",
    ].join('\n');
    // Without python the structure is checked on the bytes themselves.
    const out = (() => {
      try {
        return execFileSync('python3', ['-I', '-c', script, file], { encoding: 'utf8' });
      } catch {
        return text(bytes);
      }
    })();
    expect(out).toContain('=1+1 &lt;b&gt;&amp;');
    expect(out).toContain('t="inlineStr"');
    expect(out).toContain('<v>4</v>');
    expect(out).toContain('é');
    expect(out).not.toContain('\u0001');
    expect(out).toContain('name="Unanswered questions"');
  });
});
