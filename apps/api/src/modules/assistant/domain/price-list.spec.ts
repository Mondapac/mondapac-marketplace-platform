import {
  checkMapping,
  columnLetter,
  looksLikeHeader,
  parsePriceMinor,
  parseStock,
  PASTED_ROWS_MAX,
  readRows,
  readTabbedText,
  suggestMapping,
} from './price-list';

describe('price list reader', () => {
  describe('suggestMapping', () => {
    it('maps the usual headers and skips cost and people columns', () => {
      const header = [
        'Barcode',
        'Item Name',
        'Pack Size',
        'Cost',
        'Sell Price',
        'On hand',
        'Supplier',
      ];
      expect(suggestMapping(header)).toEqual({
        barcode: 0,
        name: 1,
        size: 2,
        price: 4,
        stock: 5,
      });
    });
    it('gives a role once, to the first column', () => {
      expect(suggestMapping(['Name', 'Product', 'Price'])).toEqual({ name: 0, price: 2 });
    });
    it('knows a header row from data', () => {
      expect(looksLikeHeader(['Barcode', 'Name'])).toBe(true);
      expect(looksLikeHeader(['9300675024235', 'Rice 5 kg', '18.50'])).toBe(false);
    });
  });

  describe('parsePriceMinor', () => {
    it.each([
      ['18.50', 2, 1850n],
      ['$18.5', 2, 1850n],
      ['18,50', 2, 1850n],
      ['1,234.50', 2, 123450n],
      ['1.234,50', 2, 123450n],
      ['1,234', 2, 123400n],
      ['AUD 7', 2, 700n],
      ['500', 0, 500n],
      ['1,500', 0, 1500n],
    ])('reads %s (exponent %i)', (cell, exponent, expected) => {
      expect(parsePriceMinor(cell, exponent)).toBe(expected);
    });
    it.each(['', 'abc', '-5', '0', '0.00', '18.555', '1,23,456', '=1+1', '1e3', '12.3.4'])(
      'refuses %j',
      (cell) => {
        expect(parsePriceMinor(cell, 2)).toBeNull();
      },
    );
  });

  it('reads whole stock counts only', () => {
    expect(parseStock('40')).toBe(40);
    expect(parseStock(' 1,200 ')).toBe(1200);
    for (const bad of ['', '-1', '2.5', 'many', '99999999', '1,5', '12,34'])
      expect(parseStock(bad)).toBeNull();
  });

  it('names columns like a spreadsheet', () => {
    expect([0, 25, 26, 27, 701, 702].map(columnLetter)).toEqual([
      'A',
      'Z',
      'AA',
      'AB',
      'ZZ',
      'AAA',
    ]);
  });

  describe('readTabbedText', () => {
    it('reads a table with a header', () => {
      const table = readTabbedText('Barcode\tName\tPrice\n9300675024235\tRice 5 kg\t18.50\n');
      expect(table.ok && table.value.header).toEqual(['Barcode', 'Name', 'Price']);
      expect(table.ok && table.value.rows).toEqual([
        { line: 2, cells: ['9300675024235', 'Rice 5 kg', '18.50'] },
      ]);
    });
    it('names the columns when there is no header', () => {
      const table = readTabbedText('9300675024235\tRice 5 kg\t18.50');
      expect(table.ok && table.value.header).toEqual(['A', 'B', 'C']);
      expect(table.ok && table.value.rows[0]?.line).toBe(1);
    });
    it('refuses free text, control characters and too many rows', () => {
      expect(readTabbedText('Sunbulah rice 5 kg 18 and a half')).toEqual({
        ok: false,
        error: { code: 'price-list.not-a-table' },
      });
      expect(readTabbedText('a\tb\u0000')).toEqual({
        ok: false,
        error: { code: 'price-list.not-a-table' },
      });
      expect(readTabbedText('')).toEqual({ ok: false, error: { code: 'price-list.empty' } });
      const many = Array.from({ length: PASTED_ROWS_MAX + 1 }, (_, i) => `x${i}\t1.00`).join('\n');
      expect(readTabbedText(many)).toEqual({
        ok: false,
        error: { code: 'price-list.too-many-rows', max: PASTED_ROWS_MAX },
      });
    });
  });

  describe('checkMapping and readRows', () => {
    it('needs a product column and a price or stock column, in range and once each', () => {
      expect(checkMapping({ price: 1 }, 3)).toEqual({
        ok: false,
        error: { code: 'price-list.mapping-needs-product-column' },
      });
      expect(checkMapping({ name: 0 }, 3)).toEqual({
        ok: false,
        error: { code: 'price-list.mapping-needs-price-or-stock' },
      });
      expect(checkMapping({ name: 0, price: 0 }, 3).ok).toBe(false);
      expect(checkMapping({ name: 0, price: 9 }, 3).ok).toBe(false);
      expect(checkMapping({ name: 0, price: 1 }, 3).ok).toBe(true);
    });

    it('keeps the used columns and skips the rest with a code', () => {
      const table = {
        header: ['Barcode', 'Name', 'Price', 'Stock', 'Cost'],
        rows: [
          { line: 2, cells: ['9300675024235', 'Rice 5 kg', '18.50', '40', '12.00'] },
          { line: 3, cells: ['', '', '', '', ''] },
          { line: 4, cells: ['', '', '5.00', '1', ''] },
          { line: 5, cells: ['', 'Tahini', 'free', '1', ''] },
          { line: 6, cells: ['', 'Dates', '3.00', 'lots', ''] },
          { line: 7, cells: ['', 'Lamb', '', '', ''] },
          { line: 8, cells: ['', 'Salt', '2', '', ''] },
        ],
      };
      const mapping = suggestMapping(table.header);
      expect(mapping).not.toHaveProperty('cost');
      const read = readRows(table, mapping, 2, 100);
      expect(read.rows.map((row) => [row.line, row.priceMinor, row.stock])).toEqual([
        [2, 1850n, 40],
        [8, 200n, null],
      ]);
      expect(Object.keys(read.rows[0] ?? {})).not.toContain('cost');
      expect(read.skipped).toEqual([
        { line: 4, reason: 'price-list.row-no-product' },
        { line: 5, reason: 'price-list.row-bad-price' },
        { line: 6, reason: 'price-list.row-bad-stock' },
        { line: 7, reason: 'price-list.row-blank' },
      ]);
    });

    it('stops at the row limit and cuts long cells', () => {
      const rows = Array.from({ length: 5 }, (_, i) => ({
        line: i + 2,
        cells: ['x'.repeat(500), '1.00'],
      }));
      const read = readRows({ header: ['Name', 'Price'], rows }, { name: 0, price: 1 }, 2, 3);
      expect(read.rows).toHaveLength(3);
      expect(read.rows[0]?.name?.length).toBe(200);
    });
  });
});
