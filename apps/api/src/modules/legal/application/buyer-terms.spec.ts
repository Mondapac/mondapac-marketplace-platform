import { parseContentHash, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { LegalPageVersion } from '../contracts/legal-page-versions';
import { PageVersionsRegistry } from '../infrastructure/legal-page-versions-registry';
import { BuyerTermsFacadeImplementation } from '../presentation/buyer-terms.facade';
import { InMemoryBuyerTerms } from './testing/in-memory-buyer-terms';
import { ReadBuyerTermsChange } from './use-cases/buyer-terms-change.use-case';
import { RecordBuyerTerms } from './use-cases/record-buyer-terms.use-case';

// Which version of the Terms of use a buyer accepted, in memory on both Market fixtures: the version
// people read at that moment, once per customer and version, and never a guess.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-10T09:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const hash = (digit: number) => {
  const parsed = parseContentHash(`sha256:${String(digit).repeat(64)}`);
  if (!parsed.ok) throw new Error('bad hash');
  return parsed.value;
};
const BUYER = id<'Account'>(0xa1);
const ORDER = id<'Order'>(0x01);
/** Version 1 from the start, 2 a day later, 3 another day later. */
const VERSIONS: readonly LegalPageVersion[] = [1, 2, 3].map((versionNo) => ({
  versionId: id<'StorefrontPageVersion'>(0x900 + versionNo),
  versionNo,
  publishedAt: T0.add({ hours: 24 * (versionNo - 1) }),
  textHash: hash(versionNo),
}));

describe.each([['AU'], ['ZZ']] as const)('buyer terms in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system');
  let versions: readonly LegalPageVersion[];
  let readFails: boolean;
  let store: InMemoryBuyerTerms;
  let facade: BuyerTermsFacadeImplementation;

  beforeEach(() => {
    versions = VERSIONS;
    readFails = false;
    store = new InMemoryBuyerTerms();
    const at = (key: string, instant: Temporal.Instant | null) => {
      if (readFails) return Promise.reject(new Error('database down'));
      const read = versions.filter(
        ({ publishedAt }) =>
          instant === null || Temporal.Instant.compare(publishedAt, instant) <= 0,
      );
      return Promise.resolve(key === 'terms' ? (read.at(-1) ?? null) : null);
    };
    const pages = new PageVersionsRegistry();
    pages.register({
      publishedVersion: (_context, key) => at(key, null),
      versionReadAt: (_context, key, instant) => at(key, instant),
    });
    const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
    const deps = {
      unitOfWork: new FakeUnitOfWork(),
      acceptances: store,
      pages,
      ids: new SequenceIdGenerator(new FixedClock(T0)),
    };
    facade = new BuyerTermsFacadeImplementation(
      new RecordBuyerTerms(gate, deps),
      new ReadBuyerTermsChange(gate, deps),
    );
  });

  const signUp = (hours: number) =>
    facade.recordBuyerTerms(system, {
      accountId: BUYER,
      act: 'sign-up',
      orderId: null,
      at: T0.add({ hours }),
    });
  const order = (hours: number) =>
    facade.recordBuyerTerms(system, {
      accountId: BUYER,
      act: 'order',
      orderId: ORDER,
      at: T0.add({ hours }),
    });

  it('records the version of that moment, not the one of today', async () => {
    expect(await signUp(1)).toEqual({ ok: true, value: { recorded: true } });
    expect(store.rows).toEqual([
      expect.objectContaining({
        marketId: market.marketId,
        accountId: BUYER,
        act: 'sign-up',
        orderId: null,
        versionNo: 1,
        pageVersionId: VERSIONS[0]!.versionId,
        textHash: VERSIONS[0]!.textHash,
        acceptedAt: T0.add({ hours: 1 }),
      }),
    ]);
  });

  it('keeps the first act of a version, and adds a row for the next version', async () => {
    await signUp(1);
    expect(await order(2)).toEqual({ ok: true, value: { recorded: false } });
    expect(await order(25)).toEqual({ ok: true, value: { recorded: true } });
    expect(store.rows.map(({ act, versionNo, orderId }) => [act, versionNo, orderId])).toEqual([
      ['sign-up', 1, null],
      ['order', 2, ORDER],
    ]);
  });

  it('records nothing before any Terms were published, and is retried when they cannot be read', async () => {
    expect(await signUp(-1)).toEqual({ ok: true, value: { recorded: false } });
    readFails = true;
    expect(await signUp(1)).toEqual({ ok: false, error: { code: 'terms.unavailable' } });
    expect(store.rows).toEqual([]);
  });

  it('names a change only when the Terms replaced a version', async () => {
    expect(await facade.buyerTermsChange(system)).toEqual({
      ok: true,
      value: { versionNo: 3, publishedAt: VERSIONS[2]!.publishedAt },
    });
    versions = VERSIONS.slice(0, 1);
    expect(await facade.buyerTermsChange(system)).toEqual({ ok: true, value: null });
    versions = [];
    expect(await facade.buyerTermsChange(system)).toEqual({ ok: true, value: null });
    readFails = true;
    expect(await facade.buyerTermsChange(system)).toMatchObject({ ok: false });
  });

  it('names no change when the text of the day before was put back', async () => {
    const [first, , last] = VERSIONS;
    const slip = { ...last!, versionNo: 2, publishedAt: T0.add({ hours: 48 }) };
    const putBack = { ...first!, versionNo: 3, publishedAt: T0.add({ hours: 50 }) };
    versions = [first!, slip, putBack];
    expect(await facade.buyerTermsChange(system)).toEqual({ ok: true, value: null });
    // Buyers read the other text for days: going back is news.
    versions = [first!, slip, { ...putBack, publishedAt: T0.add({ hours: 96 }) }];
    expect(await facade.buyerTermsChange(system)).toMatchObject({ value: { versionNo: 3 } });
  });

  it('is for the system only', async () => {
    const customer = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId: BUYER,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
    );
    const denied = { ok: false, error: { code: 'access.denied' } };
    expect(await facade.buyerTermsChange(customer)).toEqual(denied);
    expect(
      await facade.recordBuyerTerms(customer, {
        accountId: BUYER,
        act: 'sign-up',
        orderId: null,
        at: T0,
      }),
    ).toEqual(denied);
    expect(store.rows).toEqual([]);
  });
});
