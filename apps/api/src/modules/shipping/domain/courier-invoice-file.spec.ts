import type { ParsedTable } from '@mondapac/platform-import';
import type { CourierInvoiceMapping } from './courier-invoice';
import {
  describeColumns,
  headerKey,
  headerLooksLikeData,
  kindWordsOf,
  maskedSample,
  MAX_KIND_WORDS,
  parseInvoiceAmount,
  parseInvoiceDate,
  parseInvoiceMapping,
  readInvoiceLines,
} from './courier-invoice-file';

const table = (
  header: readonly string[],
  ...rows: readonly (readonly string[])[]
): ParsedTable => ({
  format: 'csv',
  header,
  rows: rows.map((cells, index) => ({ rowNumber: index + 2, cells })),
  rowCount: rows.length,
});

const mapping = (
  fields: {
    columns?: Partial<CourierInvoiceMapping['columns']>;
    dateFormat?: CourierInvoiceMapping['dateFormat'];
    amountsIncludeGst?: boolean;
    noGst?: boolean;
    kindWords?: CourierInvoiceMapping['kindWords'];
  } = {},
): CourierInvoiceMapping => ({
  dateFormat: null,
  amountsIncludeGst: true,
  noGst: false,
  kindWords: [],
  ...fields,
  columns: {
    amount: 1,
    courierReference: 0,
    orderReference: null,
    kind: null,
    date: null,
    gst: null,
    ...fields.columns,
  },
});

describe('the amount of an invoice line', () => {
  it.each([
    ['13.40', 'AUD', 1340n],
    ['13.4', 'AUD', 1340n],
    ['13', 'AUD', 1300n],
    ['13.4000', 'AUD', 1340n],
    ['$1,234.50', 'AUD', 123450n],
    ['A$5.00', 'AUD', 500n],
    ['AUD 5.00', 'AUD', 500n],
    ['5.00 AUD', 'AUD', 500n],
    ['-5.00', 'AUD', -500n],
    ['−5.00', 'AUD', -500n],
    ['-$5.00', 'AUD', -500n],
    ['$-5.00', 'AUD', -500n],
    ['(5.00)', 'AUD', -500n],
    ['($5.00)', 'AUD', -500n],
    ['0', 'AUD', 0n],
    ['1300', 'JPY', 1300n],
    ['1,300', 'JPY', 1300n],
    ['1.234', 'KWD', 1234n],
  ])('reads %s in %s', (text, currency, expected) => {
    expect(parseInvoiceAmount(text, currency)).toBe(expected);
  });

  it.each([
    ['13.405', 'AUD'],
    ['13.40', 'JPY'],
    ['13,40', 'AUD'],
    ['1.234,50', 'AUD'],
    ['USD 5.00', 'AUD'],
    ['5.00 USD', 'AUD'],
    ['US$5.00', 'AUD'],
    ['€5.00', 'AUD'],
    ['1e3', 'AUD'],
    ['--5', 'AUD'],
    ['-$-5', 'AUD'],
    ['(-5)', 'AUD'],
    ['', 'AUD'],
    ['free', 'AUD'],
    ['1234567890123', 'AUD'],
  ])('refuses %s in %s and never rounds', (text, currency) => {
    expect(parseInvoiceAmount(text, currency)).toBeNull();
  });
});

describe('the date of an invoice line', () => {
  it.each([
    ['03/04/2026', 'dmy', '2026-04-03'],
    ['03/04/2026', 'mdy', '2026-03-04'],
    ['3.4.26', 'dmy', '2026-04-03'],
    ['2026/4/3', 'ymd', '2026-04-03'],
    ['2026-04-03T10:15:00Z', 'mdy', '2026-04-03'],
    ['03/04/2026 10:15', 'dmy', '2026-04-03'],
  ] as const)('reads %s as %s', (text, format, expected) => {
    expect(parseInvoiceDate(text, format)).toBe(expected);
  });

  it.each([
    ['31/02/2026', 'dmy'],
    ['13/13/2026', 'dmy'],
    ['25/12/2026', 'mdy'],
    ['03/04/1999', 'dmy'],
    ['03/04/2026', 'ymd'],
    ['3 April 2026', 'dmy'],
    ['46115', 'dmy'],
  ] as const)('refuses %s as %s', (text, format) => {
    expect(parseInvoiceDate(text, format)).toBeNull();
  });
});

describe('the columns the mapping step shows', () => {
  it('shows an amount and the letters of a code, and never a name, an address or a phone', () => {
    const columns = describeColumns(
      table(
        ['Delivery ID', 'Fee', 'Customer', 'Phone', 'Date', 'Address', 'Note', 'Order'],
        ['', '', '', '', '', '', '', ''],
        [
          'del_8Hs92Kq',
          '$13.40',
          'Maryam Karimi',
          '+61 400 111 222',
          '03/04/2026',
          '12 Hill St',
          '',
          '0198f000-0000-7000-8000-000000000001',
        ],
      ),
    );
    expect(columns.map(({ sample, hint }) => [sample, hint])).toEqual([
      ['code', 'del_…'],
      ['amount', '$13.40'],
      ['text', null],
      ['number', null],
      ['date', null],
      ['text', null],
      ['empty', null],
      ['code', null],
    ]);
    expect(columns[0]).toMatchObject({ index: 0, name: 'Delivery ID' });
  });

  it('does not take coordinates or an e-mail address for something to show', () => {
    expect(maskedSample('-27.469771')).toEqual({ sample: 'number', hint: null });
    expect(maskedSample('sara1@example.com')).toEqual({ sample: 'text', hint: null });
  });

  it('cleans and cuts a column name', () => {
    const [column] = describeColumns(table([`A\u0000B${'x'.repeat(200)}`], ['1']));
    expect(column!.name).toHaveLength(100);
    expect(column!.name.startsWith('A Bx')).toBe(true);
  });

  it('knows a first row that is data, not names', () => {
    expect(headerLooksLikeData(['Delivery ID', 'Fee (AUD)', 'Date'])).toBe(false);
    expect(headerLooksLikeData(['del_8Hs92Kq', '13.40', 'Maryam'])).toBe(true);
    expect(headerLooksLikeData(['Maryam', 'maryam@example.com'])).toBe(true);
  });

  it('gives the same key to a header that differs in case and spaces only', () => {
    expect(headerKey([' Delivery  ID', 'FEE'])).toBe(headerKey(['delivery id', 'Fee']));
    expect(headerKey(['a', 'b'])).not.toBe(headerKey(['b', 'a']));
  });
});

describe('the words of the kind column', () => {
  it('lists each word once, a blank cell too, but not the blank of the last row', () => {
    const rows = [['Waiting time'], ['waiting  TIME'], ['Trip'], ['']];
    expect(kindWordsOf(table(['Type'], ...rows), 0)).toEqual(['trip', 'waiting time']);
    expect(kindWordsOf(table(['Type'], ...rows, ['Trip']), 0)).toEqual([
      '',
      'trip',
      'waiting time',
    ]);
  });

  it('gives nothing for a column that does not hold kinds', () => {
    const names = Array.from({ length: MAX_KIND_WORDS + 1 }, (_, n) => [`name ${String(n)}`]);
    expect(kindWordsOf(table(['Customer'], ...names), 0)).toBeNull();
    expect(kindWordsOf(table(['Note'], ['x'.repeat(41)]), 0)).toBeNull();
    expect(kindWordsOf(table(['Mail'], ['a@b.co']), 0)).toBeNull();
    expect(kindWordsOf(table(['Phone'], ['0400111222']), 0)).toBeNull();
  });
});

describe('a mapping', () => {
  const valid = {
    columns: { amount: 1, courierReference: 0, kind: 2, date: 3 },
    dateFormat: 'dmy',
    amountsIncludeGst: true,
    kindWords: [{ word: ' Wait  Fee', kind: 'waiting' }],
  };
  const codes = (input: unknown) => {
    const parsed = parseInvoiceMapping(input, 5);
    return parsed.ok ? [] : parsed.error.map(({ path, code }) => `${path}:${code}`);
  };

  it('is read, with the words normalised and the missing columns null', () => {
    expect(parseInvoiceMapping(valid, 5)).toEqual({
      ok: true,
      value: {
        columns: {
          amount: 1,
          courierReference: 0,
          orderReference: null,
          kind: 2,
          date: 3,
          gst: null,
        },
        dateFormat: 'dmy',
        amountsIncludeGst: true,
        noGst: false,
        kindWords: [{ word: 'wait fee', kind: 'waiting' }],
      },
    });
  });

  it.each([
    [null, 'mapping:type'],
    [{ ...valid, columns: { ...valid.columns, amount: null } }, 'mapping.columns.amount:required'],
    [
      { ...valid, columns: { ...valid.columns, courierReference: null } },
      'mapping.columns.courierReference:reference-required',
    ],
    [{ ...valid, columns: { ...valid.columns, amount: 5 } }, 'mapping.columns.amount:out-of-range'],
    [{ ...valid, columns: { ...valid.columns, amount: 0.5 } }, 'mapping.columns.amount:type'],
    [
      { ...valid, columns: { ...valid.columns, courierReference: 1 } },
      'mapping.columns.courierReference:duplicate',
    ],
    [{ ...valid, columns: { ...valid.columns, name: 4 } }, 'mapping.columns:unknown-field'],
    [{ ...valid, dateFormat: null }, 'mapping.dateFormat:required'],
    [{ ...valid, dateFormat: 'iso' }, 'mapping.dateFormat:invalid'],
    [{ ...valid, amountsIncludeGst: 'yes' }, 'mapping.amountsIncludeGst:type'],
    [{ ...valid, amountsIncludeGst: false }, 'mapping.columns.gst:required'],
    [{ ...valid, noGst: 'yes' }, 'mapping.noGst:type'],
    [{ ...valid, noGst: true }, 'mapping.noGst:unexpected'],
    [
      {
        ...valid,
        amountsIncludeGst: false,
        noGst: true,
        columns: { ...valid.columns, gst: 4 },
      },
      'mapping.columns.gst:unexpected',
    ],
    [{ ...valid, kindWords: [{ word: 'x', kind: 'tip' }] }, 'mapping.kindWords.0:invalid'],
    [
      {
        ...valid,
        kindWords: [
          { word: 'x', kind: 'other' },
          { word: 'X', kind: 'return' },
        ],
      },
      'mapping.kindWords.1:duplicate',
    ],
    [{ ...valid, columns: { ...valid.columns, kind: null } }, 'mapping.kindWords:unexpected'],
  ])('is refused when wrong (%#)', (input, expected) => {
    expect(codes(input)).toEqual([expected]);
  });

  it('may have a GST column beside amounts that include GST, or say that there is no GST', () => {
    const read = (fields: object) => {
      const result = parseInvoiceMapping({ ...valid, ...fields }, 5);
      return result.ok ? [result.value.columns.gst, result.value.noGst] : result.error;
    };
    expect(read({ columns: { ...valid.columns, gst: 4 } })).toEqual([4, false]);
    expect(read({ amountsIncludeGst: false, noGst: true })).toEqual([null, true]);
  });
});

describe.each([
  ['AUD', '13.40', 1340n, '2.60', 260n],
  ['JPY', '1340', 1340n, '260', 260n],
])('the lines of a file in %s', (currency, first, firstMinor, second, secondMinor) => {
  const refusedRows = (result: ReturnType<typeof readInvoiceLines>) =>
    !result.ok && 'rows' in result.error
      ? result.error.rows.map(({ rowNumber, code }) => `${String(rowNumber)}:${code}`)
      : null;

  it('keeps the mapped columns only', () => {
    const read = readInvoiceLines(
      table(['Id', 'Fee', 'Customer'], ['del_1', first, 'Maryam Karimi'], ['del_2', second, 'Ali']),
      mapping(),
      currency,
    );
    expect(read).toEqual({
      ok: true,
      value: {
        lines: [
          {
            rowNumber: 2,
            courierReference: 'del_1',
            orderReference: null,
            kind: 'delivery',
            billedMinor: firstMinor,
            gstMinor: null,
            chargedOn: null,
          },
          expect.objectContaining({ rowNumber: 3, billedMinor: secondMinor }),
        ],
        totalMinor: firstMinor + secondMinor,
        skipped: [],
      },
    });
    expect(
      JSON.stringify(read, (_, v: unknown) => (typeof v === 'bigint' ? String(v) : v)),
    ).not.toContain('Maryam');
  });

  it('adds the GST column of the file and never works it out', () => {
    const withGst = mapping({ columns: { gst: 2 }, amountsIncludeGst: false });
    const read = readInvoiceLines(
      table(['Id', 'Fee', 'GST'], ['a', first, second]),
      withGst,
      currency,
    );
    expect(read.ok && read.value.lines[0]).toMatchObject({
      billedMinor: firstMinor + secondMinor,
      gstMinor: secondMinor,
    });
    const bad = table(
      ['Id', 'Fee', 'GST'],
      ['a', first, ''],
      ['b', first, 'n/a'],
      ['c', first, `-${second}`],
    );
    expect(refusedRows(readInvoiceLines(bad, withGst, currency))).toEqual([
      '2:gst-required',
      '3:gst-invalid',
      '4:gst-invalid',
    ]);
  });

  it('keeps the GST a file states inside its amounts, and a blank one is not known', () => {
    const inside = mapping({ columns: { gst: 2 } });
    const read = readInvoiceLines(
      table(['Id', 'Fee', 'GST'], ['a', first, second], ['b', first, ''], ['c', first, '0']),
      inside,
      currency,
    );
    expect(read.ok && read.value.lines.map((line) => [line.billedMinor, line.gstMinor])).toEqual([
      [firstMinor, secondMinor],
      [firstMinor, null],
      [firstMinor, 0n],
    ]);
    const bad = table(
      ['Id', 'Fee', 'GST'],
      ['a', first, first],
      ['b', second, first],
      ['c', first, `-${second}`],
      ['d', `-${second}`, `-${first}`],
      ['e', first, 'n/a'],
      ['f', '0', second],
      ['g', '0', `-${second}`],
    );
    expect(refusedRows(readInvoiceLines(bad, inside, currency))).toEqual(
      [2, 3, 4, 5, 6, 7, 8].map((row) => `${String(row)}:gst-invalid`),
    );
  });

  it('gives no GST only when the admin said the courier charged none', () => {
    const file = table(['Id', 'Fee'], ['a', first]);
    const gst = (choice: CourierInvoiceMapping) => {
      const read = readInvoiceLines(file, choice, currency);
      return read.ok ? read.value.lines.map((line) => [line.billedMinor, line.gstMinor]) : read;
    };
    expect(gst(mapping({ amountsIncludeGst: false, noGst: true }))).toEqual([[firstMinor, 0n]]);
    expect(gst(mapping())).toEqual([[firstMinor, null]]);
  });

  it('gives each line its kind, and a credit is always an adjustment', () => {
    const read = readInvoiceLines(
      table(['Id', 'Fee', 'Type'], ['a', first, 'WAIT'], ['a', `-${second}`, 'Trip']),
      mapping({
        columns: { kind: 2 },
        kindWords: [
          { word: 'wait', kind: 'waiting' },
          { word: 'trip', kind: 'delivery' },
        ],
      }),
      currency,
    );
    expect(read.ok && read.value.lines.map((line) => line.kind)).toEqual(['waiting', 'adjustment']);
    expect(read.ok && read.value.totalMinor).toBe(firstMinor - secondMinor);
  });

  it('leaves the total row out and says so', () => {
    const sum = currency === 'AUD' ? '16.00' : '1600';
    const rows = [
      ['a', first],
      ['', ''],
      ['b', second],
    ];
    for (const totalRow of [
      ['', sum],
      ['Total', sum],
    ]) {
      const read = readInvoiceLines(table(['Id', 'Fee'], ...rows, totalRow), mapping(), currency);
      expect(read.ok && read.value.lines).toHaveLength(2);
      expect(read.ok && read.value.skipped).toEqual([
        { rowNumber: 3, reason: 'blank' },
        { rowNumber: 5, reason: 'total' },
      ]);
    }
  });

  it('knows a total before or after GST', () => {
    const withGst = mapping({ columns: { gst: 2 }, amountsIncludeGst: false });
    const sum = currency === 'AUD' ? '16.00' : '1600';
    for (const total of [first, sum]) {
      const file = table(['Id', 'Fee', 'GST'], ['a', first, second], ['', total, '']);
      const read = readInvoiceLines(file, withGst, currency);
      expect(read.ok && read.value.skipped).toEqual([{ rowNumber: 3, reason: 'total' }]);
    }
  });

  it('refuses a stated total that is not the sum of the lines', () => {
    const file = table(['Id', 'Fee'], ['a', first], ['Total', second]);
    expect(refusedRows(readInvoiceLines(file, mapping(), currency))).toEqual(['3:total-mismatch']);
  });

  it('keeps a charge without a reference as a line', () => {
    const read = readInvoiceLines(
      table(['Id', 'Fee'], ['a', first], ['', second]),
      mapping(),
      currency,
    );
    expect(read.ok && read.value.lines[1]).toMatchObject({ courierReference: null, rowNumber: 3 });
  });

  it('refuses the file with the rows it cannot read, and names no value', () => {
    const file = table(
      ['Id', 'Fee', 'Type', 'Date'],
      ['a', '', 'trip', ''],
      ['a', 'free', 'trip', ''],
      ['12 Hill St', first, 'trip', ''],
      ['a', first, 'surprise', ''],
      ['a', first, 'trip', '31/02/2026'],
      ['a', first, 'trip', ''],
    );
    const read = readInvoiceLines(
      file,
      mapping({
        columns: { kind: 2, date: 3 },
        dateFormat: 'dmy',
        kindWords: [{ word: 'trip', kind: 'delivery' }],
      }),
      currency,
    );
    expect(refusedRows(read)).toEqual([
      '2:amount-required',
      '3:amount-invalid',
      '4:reference-invalid',
      '5:kind-unknown',
      '6:date-invalid',
    ]);
    expect(JSON.stringify(read)).not.toMatch(/Hill|surprise|free/);
  });

  it('names at most twenty rows and counts them all', () => {
    const file = table(['Id', 'Fee'], ...Array.from({ length: 25 }, () => ['a', 'x']));
    const read = readInvoiceLines(file, mapping(), currency);
    expect(read).toMatchObject({ ok: false, error: { rowCount: 25 } });
    expect(refusedRows(read)).toHaveLength(20);
  });

  it('refuses a file with no line in it', () => {
    expect(readInvoiceLines(table(['Id', 'Fee'], ['', '']), mapping(), currency)).toEqual({
      ok: false,
      error: { code: 'shipping.courier-invoice-no-lines' },
    });
  });
});
