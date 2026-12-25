import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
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
import { MAX_ACTIVE_OFFER_SELLER_IDS } from '../../contracts/catalog-seller-offers.facade';
import type { ActiveOfferCountsReader } from '../ports/active-offer-counts.reader';
import { ActiveOfferCountsQuery } from './active-offer-counts.use-case';

// `activeOfferCounts` (seller map PR 3) on both Market fixtures, in memory. The count itself is in
// test/db/catalog-active-offer-counts.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };

describe.each(TEST_MARKET_IDS)('ActiveOfferCountsQuery in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const ids = new SequenceIdGenerator(
    new FixedClock(Temporal.Instant.from('2026-12-25T10:00:00Z')),
  );
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
  );
  const [busy, empty] = [ids.next<'Seller'>(), ids.next<'Seller'>()];
  const read = jest.fn<
    ReturnType<ActiveOfferCountsReader['read']>,
    Parameters<ActiveOfferCountsReader['read']>
  >();
  const useCase = (authorisation = admitAll) =>
    new ActiveOfferCountsQuery(createUseCaseGate(markets, authorisation), {
      unitOfWork: { run: (_market, work) => work(), runOnce: () => Promise.reject(new Error()) },
      activeOfferCounts: { read },
    });

  beforeEach(() => {
    read.mockReset().mockResolvedValue(new Map([[busy, 3]]));
  });

  it('answers every distinct id, 0 for a seller without an active Offer', async () => {
    const answer = await useCase().execute(admin, { sellerIds: [empty, busy, empty] });
    expect(answer).toEqual(
      ok(
        new Map([
          [empty, 0],
          [busy, 3],
        ]),
      ),
    );
    expect(read.mock.calls).toEqual([[market, [empty, busy]]]);
  });

  it('refuses a caller without sellers.seller.view, and a bad call whole, before any read', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const denied = useCase({
      check: () => Promise.resolve({ allowed: false, denial: { code: 'access.denied' } }),
    });
    expect(await denied.execute(admin, { sellerIds: [busy] })).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    const tooMany = Array.from({ length: MAX_ACTIVE_OFFER_SELLER_IDS + 1 }, () => busy);
    expect(await useCase().execute(admin, { sellerIds: tooMany })).toEqual({
      ok: false,
      error: { code: 'batch.too-large' },
    });
    const refused = (issue: string) => ({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'sellerIds', code: issue }] },
    });
    expect(await useCase().execute(admin, { sellerIds: [busy, 'nope'] })).toEqual(
      refused('format'),
    );
    const noList = { sellerIds: 'nope' as unknown as Id<'Seller'>[] };
    expect(await useCase().execute(admin, noList)).toEqual(refused('type'));
    expect(await useCase().execute(admin, { sellerIds: [] })).toEqual(ok(new Map()));
    expect(read).not.toHaveBeenCalled();
  });

  it('rejects when the read fails, never a 0', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    read.mockRejectedValue(new Error('db down'));
    await expect(useCase().execute(admin, { sellerIds: [busy] })).rejects.toThrow('db down');
  });
});
