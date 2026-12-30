import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

// ADR-0073 decision 11: a row of the tax on Mondapac's commission is never changed or deleted, so what
// writes one is on a list. Rows of the ledger are inserted in one place, the two kinds are made by the
// ledger's own flow only (beside the commission they belong to), and every other mention of them in the
// sources is a reader's. A new mention fails here and the review sees it.

const ROOT = path.resolve(__dirname, '../../../..');

function filesOf(dir: string, extensions: readonly string[]): { file: string; text: string }[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = `${dir}/${entry.name}`;
    if (entry.name === 'node_modules' || entry.name === 'generated' || entry.name === 'dist') {
      return [];
    }
    if (entry.isDirectory()) return filesOf(file, extensions);
    const test = /\.(spec|test)\.\w+$/.test(entry.name);
    return !test && extensions.some((extension) => entry.name.endsWith(extension))
      ? [{ file, text: readFileSync(path.join(ROOT, file), 'utf8') }]
      : [];
  });
}
const api = filesOf('apps/api/src', ['.ts']);
const scripts = filesOf('scripts', ['.ts', '.mts', '.js', '.mjs', '.cjs', '.sql', '.sh', '.json']);
const packages = filesOf('packages', ['.ts', '.tsx', '.mjs']);
const migrations = filesOf('prisma/migrations', ['.sql']).filter(
  ({ file }) => !file.endsWith('/down.sql'),
);
const INFRASTRUCTURE = 'apps/api/src/modules/commission-payouts/infrastructure';
/** A write of a Prisma model: `model.create(`, `model?.create(`, `model['create'](`; group 1 = the model. */
const WRITE_CALL =
  /(\w+|\)|\])\s*(?:\?\.|\.|(?:\?\.\s*)?\[\s*["'`])\s*(create|update|upsert|delete)\w*(?:["'`]\s*\])?\s*(?:\?\.\s*)?\(/g;
const kindsFile = (file: string) => /modules\/(commission-payouts|reporting)\//.test(file);
const naming = (files: typeof api, pattern: RegExp) =>
  files
    .filter(({ text }) => pattern.test(text))
    .map(({ file }) => file)
    .sort();

describe('the tax on the commission is written in one place', () => {
  it('has one place that inserts ledger rows', () => {
    const store = `${INFRASTRUCTURE}/prisma-ledger.repository.ts`;
    // Every file that holds the table's Prisma client. A new one is looked at by a reviewer.
    const holders = [...api, ...packages, ...scripts].filter(({ text }) =>
      /commissionPayoutsLedgerEntry/i.test(text),
    );
    expect(holders.map(({ file }) => file).sort()).toEqual([
      `${INFRASTRUCTURE}/prisma-admin-dispute-list.reader.ts`,
      `${INFRASTRUCTURE}/prisma-commission-posting.reader.ts`,
      `${INFRASTRUCTURE}/prisma-commission-preview.reader.ts`,
      `${INFRASTRUCTURE}/prisma-dispute.repository.ts`,
      `${INFRASTRUCTURE}/prisma-held-money.reader.ts`,
      `${INFRASTRUCTURE}/prisma-ledger-report.reader.ts`,
      store,
      `${INFRASTRUCTURE}/prisma-market-ledger.reader.ts`,
      `${INFRASTRUCTURE}/prisma-month-end.reader.ts`,
      `${INFRASTRUCTURE}/prisma-payout-order.reader.ts`,
      `${INFRASTRUCTURE}/prisma-released-sales.reader.ts`,
      `${INFRASTRUCTURE}/prisma-seller-page-list.reader.ts`,
    ]);
    // Their write calls, each on a table named in the call: an alias of the client would show here
    // under its own name.
    const written = holders.flatMap(({ file, text }) =>
      [...text.matchAll(WRITE_CALL)].map((call) => ({
        file,
        table: call[1] ?? '',
      })),
    );
    expect(written.filter(({ table }) => table === 'commissionPayoutsLedgerEntry')).toEqual([
      { file: store, table: 'commissionPayoutsLedgerEntry' },
    ]);
    expect(written.filter(({ table }) => !table.startsWith('commissionPayouts'))).toEqual([]);
  });

  it('sees a write through an optional or a bracket call too', () => {
    for (const sample of [
      'ledger.create({})',
      'ledger?.createMany({})',
      "ledger['deleteMany']({})",
      'ledger?.["update"]?.({})',
      'ledger .upsert ({})',
    ]) {
      expect([...sample.matchAll(WRITE_CALL)].map((call) => call[1])).toEqual(['ledger']);
    }
  });

  it('has no SQL that writes a ledger table, with or without its schema', () => {
    const writes =
      /\b(insert\s+into|copy|update|merge\s+into)\s+(only\s+)?(\S+\s*\.\s*)?["'`]?ledger_entries\b/i;
    for (const sample of [
      'INSERT INTO ledger_entries (id)',
      'insert into "commission_payouts"."ledger_entries"',
      'INSERT INTO ${schema}.ledger_entries',
      'INSERT INTO commission_payouts . ledger_entries',
      'insert into "commission_payouts" . "ledger_entries"',
      'UPDATE commission_payouts.ledger_entries SET',
    ]) {
      expect(sample).toMatch(writes);
    }
    expect(naming([...api, ...packages, ...scripts, ...migrations], writes)).toEqual([]);
  });

  it('is made by the ledger flow, and every other file only reads it', () => {
    // The kind as a value of a row, in either order of the two names.
    expect(naming(api, /kind: '(refund-)?commission-tax'/)).toEqual([
      'apps/api/src/modules/commission-payouts/application/ledger-flow.ts',
    ]);
    // The same word is also the name of the law and tax rule and of tax's own files: not listed here.
    const ledgerSide = api.filter(({ file }) =>
      /modules\/(commission-payouts|reporting|ordering)\//.test(file),
    );
    const kinds = /['"`](refund-)?commission-tax['"`]/;
    expect(naming(ledgerSide, kinds)).toEqual([
      'apps/api/src/modules/commission-payouts/application/ledger-flow.ts',
      'apps/api/src/modules/commission-payouts/application/seller-page-lists-flow.ts',
      'apps/api/src/modules/commission-payouts/contracts/commission-payouts-reporting.facade.ts',
      'apps/api/src/modules/commission-payouts/domain/commission-document.ts',
      'apps/api/src/modules/commission-payouts/domain/dispute.ts',
      'apps/api/src/modules/commission-payouts/domain/ledger.ts',
      'apps/api/src/modules/reporting/domain/ledger.ts',
      // The lines of a month end package (accounting 3.2).
      'apps/api/src/modules/reporting/domain/month-end-figures.ts',
    ]);
    expect(naming(api, /refund-commission-tax/).filter((file) => !kindsFile(file))).toEqual([
      // The SELECT behind the report of Mondapac's own GST (tax PR 2.2).
      'apps/api/src/platform/persistence/named-statements.ts',
    ]);
    expect(naming([...packages, ...scripts], /refund-commission-tax/)).toEqual([]);
    expect(naming(migrations, /refund-commission-tax/)).toEqual([
      expect.stringMatching(/_ledger_commission_tax_kinds\/migration\.sql$/),
      expect.stringMatching(/_ledger_seller_points_kinds\/migration\.sql$/),
      // Its guard compares the lines of a commission invoice with the ledger (tax 3.5).
      expect.stringMatching(/_commission_payouts_commission_documents\/migration\.sql$/),
    ]);
  });
});
