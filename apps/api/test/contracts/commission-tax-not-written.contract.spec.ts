import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { money, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  assertWritable,
  LEDGER_KINDS,
  READ_ONLY_KINDS,
  type LedgerEntry,
} from '../../src/modules/commission-payouts/domain/ledger';
import { PrismaLedgerRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-ledger.repository';
import type { PrismaService } from '../../src/platform/persistence/prisma.service';
import { marketOf } from '../db/persistence-support';
import { TEST_MARKETS } from '../support/test-config';

// ADR-0073 decision 11: the ledger READS the tax on Mondapac's commission before the tax adviser
// answers, on the condition that no use case, job, facade, script or setting can write it. Two
// controls, both proved here: the one place that inserts ledger rows refuses the two kinds, and
// every other mention of them in the sources is on a reader's list. PR 3.4 changes this file when it
// writes them; until then a new mention fails here and the review sees it.

const ROOT = path.resolve(__dirname, '../../../..');
const TAX_KINDS = ['commission-tax', 'refund-commission-tax'] as const;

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
const naming = (files: typeof api, pattern: RegExp) =>
  files
    .filter(({ text }) => pattern.test(text))
    .map(({ file }) => file)
    .sort();

const rowOf = (kind: LedgerEntry['kind']): LedgerEntry => ({
  id: '01990000-0000-7000-8000-000000000001' as Id<'LedgerEntry'>,
  sellerId: '01990000-0000-7000-8000-000000000002' as Id<'Seller'>,
  orderId: '01990000-0000-7000-8000-000000000003' as Id<'Order'>,
  sellerOrderId: '01990000-0000-7000-8000-000000000004' as Id<'SellerOrder'>,
  orderLineId: '01990000-0000-7000-8000-000000000005' as Id<'OrderLine'>,
  kind,
  amount: money(150n, 'AUD'),
  rateBps: 1000,
  baseAmount: 1500n,
  sourceId: null,
  occurredAt: Temporal.Instant.from('2026-10-14T10:00:00Z'),
  recordedAt: Temporal.Instant.from('2026-10-14T10:00:00Z'),
});

describe('nothing writes the tax on the commission yet', () => {
  it('names exactly the two kinds as read only', () => {
    expect(READ_ONLY_KINDS).toEqual(TAX_KINDS);
    for (const kind of LEDGER_KINDS) {
      const check = () => assertWritable([rowOf('sale'), rowOf(kind)]);
      if (READ_ONLY_KINDS.includes(kind)) expect(check).toThrow(RangeError);
      else expect(check).not.toThrow();
    }
  });

  it.each(TEST_MARKETS)(
    'is refused by the ledger store in market %s before anything is written',
    async (code) => {
      const createMany = jest.fn(() => Promise.resolve({ count: 1 }));
      const prisma = {
        tx: () => ({ commissionPayoutsLedgerEntry: { createMany } }),
      } as unknown as PrismaService;
      const ledger = new PrismaLedgerRepository(prisma);
      for (const kind of TAX_KINDS) {
        await expect(
          ledger.append(marketOf(code), [rowOf('commission'), rowOf(kind)]),
        ).rejects.toThrow(RangeError);
      }
      expect(createMany).not.toHaveBeenCalled();
      await ledger.append(marketOf(code), [rowOf('commission')]);
      expect(createMany).toHaveBeenCalledTimes(1);
    },
  );

  it('has one place that inserts ledger rows, and it is the guarded one', () => {
    const store =
      'apps/api/src/modules/commission-payouts/infrastructure/prisma-ledger.repository.ts';
    // Every way the Prisma client writes; the reads (find, group, count) are not on the list.
    expect(
      naming(api, /commissionPayoutsLedgerEntry\s*\.\s*(create|update|upsert|delete)\w*/),
    ).toEqual([store]);
    const writes =
      /(insert\s+into|copy|update|merge\s+into)\s+("?commission_payouts"?\s*\.\s*)"?ledger_entries/i;
    expect(naming([...api, ...scripts], writes)).toEqual([]);
    const text = api.find(({ file }) => file === store)?.text ?? '';
    expect(text.match(/\.\s*createMany\(/g)).toHaveLength(2); // the ledger and platform-borne refunds
    expect(text).toMatch(/assertWritable\(entries\);\s+const created = await/);
  });

  it('is named only by the readers', () => {
    expect(naming(api, /commission-tax/)).toEqual([
      'apps/api/src/modules/commission-payouts/application/seller-page-lists-flow.ts',
      'apps/api/src/modules/commission-payouts/contracts/commission-payouts-reporting.facade.ts',
      'apps/api/src/modules/commission-payouts/domain/dispute.ts',
      'apps/api/src/modules/commission-payouts/domain/ledger.ts',
      'apps/api/src/modules/commission-payouts/presentation/commission-payouts.dto.ts',
      'apps/api/src/modules/reporting/domain/ledger.ts',
    ]);
    expect(naming(scripts, /commission-tax/)).toEqual([]);
  });
});
