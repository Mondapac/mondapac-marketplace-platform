import { COMMISSION_PAYOUTS_LISTS } from './list-definitions';
import {
  COMMISSION_PAYOUTS_DISPUTE_VIEW,
  COMMISSION_PAYOUTS_EARNINGS_VIEW,
  COMMISSION_PAYOUTS_MONEY_CHECK_VIEW,
  COMMISSION_PAYOUTS_OWN_SAVED_FILTER_SHARE,
  COMMISSION_PAYOUTS_PAYOUT_VIEW,
  COMMISSION_PAYOUTS_SAVED_FILTER_SHARE,
} from '../../contracts/permissions';
import { ExportOwnPayouts } from '../use-cases/export-own-payouts.use-case';
import { ListDisputes } from '../use-cases/list-disputes.use-case';
import { ListMoneyDifferences } from '../use-cases/list-money-differences.use-case';
import { ListPayouts } from '../use-cases/list-payouts.use-case';

// The saved-filter documents of the admin Payouts and Disputes lists (super list phase 4, PR10):
// closed and versioned, in the words of each list's filter panel, stored in canonical form.

const ID = '01990000-0000-7000-8000-00000000A001';
const listOf = (key: string) => {
  const list = COMMISSION_PAYOUTS_LISTS.find((candidate) => candidate.listKey === key);
  if (list === undefined) throw new Error(`missing ${key}`);
  return list;
};
const PAYOUTS = listOf('admin.commission-payouts.payouts');
const DISPUTES = listOf('admin.commission-payouts.disputes');
const DIFFERENCES = listOf('admin.commission-payouts.money-differences');
const OWN_PAYOUTS = listOf('seller.commission-payouts.payouts');
const fieldsOf = (result: ReturnType<typeof PAYOUTS.parsePayload>) =>
  result.ok ? null : result.error.fields;

describe('the commission-payouts saved-filter lists', () => {
  it('guards each list with the key its list use case checks, and shares with the module key', () => {
    expect(PAYOUTS.viewKey).toBe(COMMISSION_PAYOUTS_PAYOUT_VIEW.key);
    expect(ListPayouts.access.rule).toEqual({ kind: 'permissions', allOf: [PAYOUTS.viewKey] });
    expect(DISPUTES.viewKey).toBe(COMMISSION_PAYOUTS_DISPUTE_VIEW.key);
    expect(ListDisputes.access.rule).toEqual({ kind: 'permissions', allOf: [DISPUTES.viewKey] });
    expect(DIFFERENCES.viewKey).toBe(COMMISSION_PAYOUTS_MONEY_CHECK_VIEW.key);
    expect(ListMoneyDifferences.access.rule).toEqual({
      kind: 'permissions',
      allOf: [DIFFERENCES.viewKey],
    });
    for (const list of [PAYOUTS, DISPUTES, DIFFERENCES]) {
      expect(list.population).toBe('admin');
      expect(list.shareKey).toBe(COMMISSION_PAYOUTS_SAVED_FILTER_SHARE.key);
    }
  });

  it('keeps the words of the payouts filter panel, dates as presets and amounts as steps', () => {
    const document = {
      v: 1,
      view: 'sending',
      filters: {
        status: 'instructed',
        approvalMode: 'MANUAL',
        created: 'last-7-days',
        minAmount: '100',
        maxAmount: '5000',
      },
      sort: 'amount',
      direction: 'asc',
    };
    expect(PAYOUTS.parsePayload(document)).toEqual({ ok: true, value: document });
  });

  it('keeps the words of the disputes filter panel, without empty parts', () => {
    const document = {
      v: 1,
      view: 'needs-response',
      filters: { money: 'withdrawn', evidenceDue: 'next-3-days', opened: 'this-month' },
      sort: 'evidence-due',
      direction: 'asc',
    };
    expect(
      DISPUTES.parsePayload({ ...document, filters: { ...document.filters, status: '' } }),
    ).toEqual({ ok: true, value: document });
    // A document that names no view opens on All.
    expect(DISPUTES.parsePayload({ v: 1 })).toEqual({ ok: true, value: { v: 1, view: 'all' } });
  });

  it('keeps the words of the Money checks filter panel, and opens on Open', () => {
    const document = {
      v: 1,
      view: 'closed',
      filters: { check: 'store-credit', found: 'last-7-days' },
      sort: 'last-found',
      direction: 'asc',
    };
    expect(DIFFERENCES.parsePayload(document)).toEqual({ ok: true, value: document });
    expect(DIFFERENCES.parsePayload({ v: 1 })).toEqual({ ok: true, value: { v: 1, view: 'open' } });
    expect(fieldsOf(DIFFERENCES.parsePayload({ v: 1, filters: { q: ID } }))).toEqual([
      { path: 'payload.filters.q', code: 'unknown' },
    ]);
  });

  it.each([
    [{ page: 2 }, 'payload.page', 'unknown'],
    [{ q: ID }, 'payload.q', 'unknown'],
    [{ v: 2 }, 'payload.v', 'value'],
    [{ view: 'held' }, 'payload.view', 'value'],
    [{ sort: 'opened' }, 'payload.sort', 'value'],
    [{ direction: 'up' }, 'payload.direction', 'value'],
    [{ filters: { search: 'Halal' } }, 'payload.filters.search', 'unknown'],
    [{ filters: { sellerId: ID } }, 'payload.filters.sellerId', 'unknown'],
    [{ filters: { from: '2026-11-01T00:00:00Z' } }, 'payload.filters.from', 'unknown'],
    [{ filters: { created: '2026-11-01' } }, 'payload.filters.created', 'value'],
    [{ filters: { approvalMode: 'auto' } }, 'payload.filters.approvalMode', 'value'],
    [{ filters: { minAmount: '250' } }, 'payload.filters.minAmount', 'value'],
    [{ filters: { minAmount: '500', maxAmount: '100' } }, 'payload.filters.maxAmount', 'range'],
    [{ view: 'paid', filters: { status: 'failed' } }, 'payload.filters.status', 'outside-view'],
  ])('refuses a payouts document the panel cannot open (%#)', (part, path, code) => {
    expect(fieldsOf(PAYOUTS.parsePayload({ v: 1, view: 'all', ...part }))).toEqual([
      { path, code },
    ]);
  });

  it.each([
    [{ filters: { filter: 'open' } }, 'payload.filters.filter', 'unknown'],
    [{ filters: { dueBefore: '2026-11-20T00:00:00Z' } }, 'payload.filters.dueBefore', 'unknown'],
    [{ filters: { evidenceDue: 'soon' } }, 'payload.filters.evidenceDue', 'value'],
    [{ sort: 'slot' }, 'payload.sort', 'value'],
  ])('refuses a disputes document the panel cannot open (%#)', (part, path, code) => {
    expect(fieldsOf(DISPUTES.parsePayload({ v: 1, view: 'all', ...part }))).toEqual([
      { path, code },
    ]);
  });

  describe('the seller Earnings › Payouts list (33)', () => {
    it('is a store list guarded by the earnings key and shared with the own share key', () => {
      expect(OWN_PAYOUTS.population).toBe('seller');
      expect(OWN_PAYOUTS.scope).toBe('store');
      expect(OWN_PAYOUTS.viewKey).toBe(COMMISSION_PAYOUTS_EARNINGS_VIEW.key);
      // The same key as the list's export.
      expect(ExportOwnPayouts.access.rule).toEqual({
        kind: 'permissions',
        allOf: [OWN_PAYOUTS.viewKey],
      });
      expect(OWN_PAYOUTS.shareKey).toBe(COMMISSION_PAYOUTS_OWN_SAVED_FILTER_SHARE.key);
    });

    it('keeps a document in its canonical form', () => {
      expect(
        OWN_PAYOUTS.parsePayload({
          v: 1,
          q: ` ${ID} `,
          filters: {
            status: 'paid',
            from: '2026-11-01T00:00:00+10:00',
            to: '',
            minAmount: '0100',
            maxAmount: '2500',
          },
          sort: 'amount',
          direction: 'asc',
        }),
      ).toEqual({
        ok: true,
        value: {
          v: 1,
          q: ID.toLowerCase(),
          filters: {
            status: 'paid',
            from: '2026-10-31T14:00:00Z',
            minAmount: '100',
            maxAmount: '2500',
          },
          sort: 'amount',
          direction: 'asc',
        },
      });
    });

    it.each([
      [
        { v: 1, view: 'all', filters: {}, sort: 'created', direction: 'desc' },
        'payload.view',
        'unknown',
      ],
      [
        { v: 1, filters: { sellerId: ID }, sort: 'created', direction: 'desc' },
        'payload.filters.sellerId',
        'unknown',
      ],
      [
        { v: 1, filters: { status: 'VOIDED' }, sort: 'created', direction: 'desc' },
        'payload.filters.status',
        'value',
      ],
      [
        { v: 1, filters: { minAmount: '9', maxAmount: '1' }, sort: 'created', direction: 'desc' },
        'payload.filters.maxAmount',
        'range',
      ],
      [{ v: 1, filters: {}, sort: 'seller', direction: 'desc' }, 'payload.sort', 'value'],
    ])('refuses a document the list does not accept (%#)', (payload, path, code) => {
      expect(fieldsOf(OWN_PAYOUTS.parsePayload(payload))).toContainEqual({ path, code });
    });
  });

  describe('the seller page lists (seller page v2, phase 6)', () => {
    const LEDGER = listOf('admin.commission-payouts.seller-ledger');
    const MARKET_LEDGER = listOf('admin.commission-payouts.ledger');
    const HOLDS = listOf('admin.commission-payouts.seller-holds');

    it('guards both with the settlement key and shares with the module key', () => {
      for (const list of [LEDGER, MARKET_LEDGER, HOLDS]) {
        expect(list.population).toBe('admin');
        expect(list.viewKey).toBe('commission-payouts.settlement.view');
        expect(list.shareKey).toBe(COMMISSION_PAYOUTS_SAVED_FILTER_SHARE.key);
      }
    });

    it('keeps a ledger and a holds document in canonical form', () => {
      const ledger = LEDGER.parsePayload({
        v: 1,
        filters: { kind: 'sale', side: 'credit', recorded: 'last-7-days', minAmount: '10' },
        sort: 'amount',
        direction: 'asc',
      });
      expect(ledger.ok && ledger.value).toEqual({
        v: 1,
        view: 'all',
        filters: { kind: 'sale', side: 'credit', recorded: 'last-7-days', minAmount: '10' },
        sort: 'amount',
        direction: 'asc',
      });
      const holds = HOLDS.parsePayload({
        v: 1,
        filters: { status: 'active', reason: 'dispute', scope: 'order' },
        sort: 'active-first',
      });
      expect(holds.ok).toBe(true);
    });

    it.each([
      [LEDGER, { v: 1, filters: { sellerId: ID } }, 'payload.filters.sellerId', 'unknown'],
      [LEDGER, { v: 1, filters: { kind: 'tip' } }, 'payload.filters.kind', 'value'],
      [
        LEDGER,
        { v: 1, filters: { minAmount: '500', maxAmount: '10' } },
        'payload.filters.maxAmount',
        'range',
      ],
      [LEDGER, { v: 1, sort: 'seller' }, 'payload.sort', 'value'],
      [HOLDS, { v: 1, filters: { status: 'gone' } }, 'payload.filters.status', 'value'],
      [HOLDS, { v: 1, q: 'abc' }, 'payload.q', 'unknown'],
    ])('refuses a document the list does not accept (%#)', (list, payload, path, code) => {
      expect(fieldsOf(list.parsePayload(payload))).toContainEqual({ path, code });
    });
  });
});

describe('the orders of a payout', () => {
  it.each([
    ['admin.commission-payouts.payout-orders', COMMISSION_PAYOUTS_PAYOUT_VIEW.key],
    ['seller.commission-payouts.payout-orders', COMMISSION_PAYOUTS_EARNINGS_VIEW.key],
  ])('keeps the words of the filter panel of %s, never a search or a payout', (key, viewKey) => {
    const list = listOf(key);
    expect(list.viewKey).toBe(viewKey);
    const payload = {
      v: 1,
      view: 'refunded',
      filters: { paid: 'last-7-days', minAmount: '5000' },
      sort: 'net',
      direction: 'desc',
    };
    expect(list.parsePayload(payload)).toMatchObject({ ok: true });
    for (const bad of [
      { ...payload, q: 'MP-7K3D-9QXA' },
      { ...payload, filters: { payoutId: ID } },
      { ...payload, view: 'mine' },
      { ...payload, filters: { minAmount: '-1' } },
      { ...payload, filters: { minAmount: '100', maxAmount: '50' } },
    ]) {
      expect(list.parsePayload(bad)).toMatchObject({ ok: false });
    }
  });
});
