import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { AdminStoreNameRow, AdminStoreNamesReader } from '../ports/admin-store-names.reader';
import { AdminSellerNames } from './admin-seller-names.use-case';

// `adminSellerNames` (BUG-043 follow-up) on both Market fixtures, in memory: the approved public
// name first, the file's store name for a seller not approved yet, null for an unknown id or
// another Market's seller, the `sellers.seller.view` rule, and a failed read that is
// `sellers.unavailable`, never an empty answer.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const denyAll: AuthorisationCheck = {
  check: () => Promise.resolve({ allowed: false, denial: { code: 'access.denied' } }),
};
const ids = new SequenceIdGenerator(new FixedClock(Temporal.Instant.from('2026-11-29T10:00:00Z')));
const unitOfWork: UnitOfWork = {
  run<T, E>(_market: MarketContext, work: () => Promise<Result<T, E>>) {
    return work();
  },
  runOnce: () => Promise.reject(new Error('not used')),
};

class InMemoryAdminStoreNames implements AdminStoreNamesReader {
  readonly rows = new Map<string, AdminStoreNameRow>();
  fail = false;
  asked: number[] = [];
  put(market: MarketContext, sellerId: Id<'Seller'>, row: AdminStoreNameRow): void {
    this.rows.set(`${market.marketId}:${sellerId}`, row);
  }
  storeNames(market: MarketContext, sellerIds: readonly Id<'Seller'>[]) {
    this.asked.push(sellerIds.length);
    if (this.fail) return Promise.reject(new Error('db down'));
    const out = new Map<Id<'Seller'>, AdminStoreNameRow>();
    for (const id of sellerIds) {
      const row = this.rows.get(`${market.marketId}:${id}`);
      if (row !== undefined) out.set(id, row);
    }
    return Promise.resolve(out);
  }
}

describe.each(TEST_MARKET_IDS)('AdminSellerNames in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(
    TEST_MARKET_IDS.find((m) => m !== code)!,
    'default',
  );
  const admin = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
  let reader: InMemoryAdminStoreNames;
  const useCase = (authorisation: AuthorisationCheck = admitAll) =>
    new AdminSellerNames(createUseCaseGate(markets, authorisation), {
      unitOfWork,
      adminStoreNames: reader,
    });

  beforeEach(() => {
    reader = new InMemoryAdminStoreNames();
  });

  it("answers the approved name, else the file's store name, else null, in request order", async () => {
    const approved = ids.next<'Seller'>();
    const changedDraft = ids.next<'Seller'>();
    const pending = ids.next<'Seller'>();
    const blank = ids.next<'Seller'>();
    const abroad = ids.next<'Seller'>();
    const unknown = ids.next<'Seller'>();
    reader.put(market, approved, { approved: 'Corner Butcher', file: 'Corner Butcher' });
    reader.put(market, changedDraft, { approved: 'Baker Bros', file: 'Baker Brothers' });
    reader.put(market, pending, { approved: null, file: 'Amina Kitchen' });
    reader.put(market, blank, { approved: null, file: null });
    reader.put(other, abroad, { approved: 'Abroad', file: 'Abroad' });

    const answer = await useCase().execute(admin(), {
      sellerIds: [pending, approved, changedDraft, blank, abroad, unknown, pending],
    });

    expect(answer).toEqual(
      ok([
        { sellerId: pending, storeName: 'Amina Kitchen', approved: false },
        { sellerId: approved, storeName: 'Corner Butcher', approved: true },
        { sellerId: changedDraft, storeName: 'Baker Bros', approved: true },
        { sellerId: blank, storeName: null, approved: false },
        { sellerId: abroad, storeName: null, approved: false },
        { sellerId: unknown, storeName: null, approved: false },
      ]),
    );
  });

  it('refuses a caller without sellers.seller.view and reads nothing', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const answer = await useCase(denyAll).execute(admin(), { sellerIds: [ids.next<'Seller'>()] });
    expect(answer).toEqual({ ok: false, error: { code: 'access.denied' } });
    expect(reader.asked).toEqual([]);
  });

  it('refuses more than 100 ids or a malformed one whole, before any read', async () => {
    const many = Array.from({ length: 101 }, () => ids.next<'Seller'>());
    expect(await useCase().execute(admin(), { sellerIds: many })).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'sellerIds', code: 'length' }] },
    });
    expect(await useCase().execute(admin(), { sellerIds: ['nope'] })).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'sellerIds', code: 'format' }] },
    });
    expect(reader.asked).toEqual([]);
  });

  it('answers an empty list without a read', async () => {
    expect(await useCase().execute(admin(), { sellerIds: [] })).toEqual(ok([]));
    expect(reader.asked).toEqual([]);
  });

  it('answers sellers.unavailable when the read fails', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    reader.fail = true;
    expect(await useCase().execute(admin(), { sellerIds: [ids.next<'Seller'>()] })).toEqual({
      ok: false,
      error: { code: 'sellers.unavailable' },
    });
  });
});
