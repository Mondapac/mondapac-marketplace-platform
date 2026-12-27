import { parseContentHash, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, ContentHash, Id } from '@mondapac/shared-kernel';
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
import { LICENCE_STATEMENT } from '../domain/seller-documents';
import { PageVersionsRegistry } from '../infrastructure/legal-page-versions-registry';
import { SellerAcceptanceFacadeImplementation } from '../presentation/seller-acceptance.facade';
import type { SellerAcceptanceDependencies } from './seller-acceptance-flow';
import { InMemorySellerAcceptances } from './testing/in-memory-seller-acceptances';
import { AcceptSellerDocuments } from './use-cases/accept-seller-documents.use-case';
import { AdminSellerAcceptance } from './use-cases/admin-seller-acceptance.use-case';
import { AcceptSellerTerms } from './use-cases/accept-seller-terms.use-case';
import { SellerTermsAcceptedBy } from './use-cases/seller-terms-accepted-by.use-case';
import { EraseSellerAcceptances } from './use-cases/erase-seller-acceptances.use-case';
import { ViewSellerDocuments } from './use-cases/view-seller-documents.use-case';

// The seller's acceptance of the Seller terms and the licence statement, in memory on both Market
// fixtures: always two records, of the current versions only, for the session's own seller and
// member, once per version; nothing is recorded while no terms are published or readable.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-25T09:00:00Z');
const LATER = Temporal.Instant.from('2026-12-26T09:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const hash = (digit: string): ContentHash => {
  const parsed = parseContentHash(`sha256:${digit.repeat(64)}`);
  if (!parsed.ok) throw new Error('bad hash');
  return parsed.value;
};
const SELLER = id<'Seller'>(0x51);
const OWNER = id<'Account'>(0xa1);
const version = (versionNo: number): LegalPageVersion => ({
  versionId: id<'StorefrontPageVersion'>(0x900 + versionNo),
  versionNo,
  publishedAt: T0,
  textHash: hash(String(versionNo)),
});
const NOW = { sellerTerms: 3, licenceStatement: LICENCE_STATEMENT.versionNo };

describe.each([['AU'], ['ZZ']] as const)('seller acceptance in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const as = (population: 'customer' | 'seller' | 'admin', accountId = OWNER, sellerId = SELLER) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? sellerId : null,
      }),
      `acc-${population}-abcd`,
    );
  const owner = as('seller');
  let published: LegalPageVersion | null;
  let readFails: boolean;
  let allowed: boolean;
  let clock: FixedClock;
  let store: InMemorySellerAcceptances;
  let facade: SellerAcceptanceFacadeImplementation;

  beforeEach(() => {
    published = version(3);
    readFails = false;
    allowed = true;
    clock = new FixedClock(T0);
    store = new InMemorySellerAcceptances();
    const pages = new PageVersionsRegistry();
    pages.register({
      publishedVersion: (_context, key) =>
        readFails
          ? Promise.reject(new Error('database down'))
          : Promise.resolve(key === 'seller-terms' ? published : null),
      versionReadAt: () => Promise.reject(new Error('not asked here')),
    });
    const gate = createUseCaseGate(markets, {
      check: () => Promise.resolve(allowed ? { allowed } : { allowed, reason: 'permission' }),
    } as Parameters<typeof createUseCaseGate>[1]);
    const deps: SellerAcceptanceDependencies = {
      unitOfWork: new FakeUnitOfWork(),
      acceptances: store,
      pages,
      ids: new SequenceIdGenerator(clock),
      clock,
    };
    facade = new SellerAcceptanceFacadeImplementation(
      new ViewSellerDocuments(gate, deps),
      new AcceptSellerDocuments(gate, deps),
      new AdminSellerAcceptance(gate, deps),
      new EraseSellerAcceptances(gate, deps),
      new AcceptSellerTerms(gate, deps),
      new SellerTermsAcceptedBy(gate, deps),
    );
  });

  it('shows the versions to accept, with the words of the statement', async () => {
    expect(await facade.currentSellerDocuments(owner)).toEqual({
      ok: true,
      value: {
        sellerTerms: { versionNo: 3, publishedAt: T0 },
        licenceStatement: { versionNo: 1, text: LICENCE_STATEMENT.text },
      },
    });
  });

  it('erases every acceptance of one purged seller, for the system only', async () => {
    const other = id<'Seller'>(0x52);
    expect((await facade.acceptSellerDocuments(owner, NOW)).ok).toBe(true);
    expect((await facade.acceptSellerDocuments(as('seller', OWNER, other), NOW)).ok).toBe(true);
    for (const caller of [owner, as('admin'), as('customer')]) {
      expect(await facade.eraseSellerAcceptances(caller, SELLER)).toMatchObject({ ok: false });
    }
    expect(store.rows).toHaveLength(4);

    const system = testCallContext(market, 'system', 'acc-system-abcd');
    expect(await facade.eraseSellerAcceptances(system, SELLER)).toEqual({
      ok: true,
      value: { erased: 2 },
    });
    expect(store.rows.map((row) => row.sellerId)).toEqual([other, other]);
    expect(await facade.eraseSellerAcceptances(system, SELLER)).toEqual({
      ok: true,
      value: { erased: 0 },
    });
  });

  it('records both documents with who, which version, its hash and when', async () => {
    const result = await facade.acceptSellerDocuments(owner, NOW);
    expect(result).toMatchObject({
      ok: true,
      value: {
        sellerTerms: { versionNo: 3, acceptedAt: T0, acceptedBy: OWNER },
        licenceStatement: { versionNo: 1, acceptedAt: T0, acceptedBy: OWNER },
      },
    });
    const common = {
      marketId: code,
      sellerId: SELLER,
      accountId: OWNER,
      acceptedAt: T0,
      correlationId: 'acc-seller-abcd',
    };
    expect(store.rows).toEqual([
      {
        ...common,
        id: expect.any(String) as string,
        document: 'seller-terms',
        versionNo: 3,
        pageVersionId: version(3).versionId,
        textHash: hash('3'),
      },
      {
        ...common,
        id: expect.any(String) as string,
        document: 'licence-statement',
        versionNo: 1,
        pageVersionId: null,
        textHash: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) as string,
      },
    ]);
  });

  it('answers the first acceptance to a repeat, also by another member', async () => {
    const first = await facade.acceptSellerDocuments(owner, NOW);
    clock.set(LATER);
    expect(await facade.acceptSellerDocuments(owner, NOW)).toEqual(first);
    expect(await facade.acceptSellerDocuments(as('seller', id(0xa2)), NOW)).toEqual(first);
    expect(store.rows).toHaveLength(2);
  });

  it('adds a record for a new version and keeps the older one', async () => {
    await facade.acceptSellerDocuments(owner, NOW);
    published = version(4);
    clock.set(LATER);
    expect(await facade.acceptSellerDocuments(owner, NOW)).toEqual({
      ok: false,
      error: { code: 'terms.outdated', document: 'seller-terms', currentVersionNo: 4 },
    });
    expect(await facade.acceptSellerDocuments(owner, { ...NOW, sellerTerms: 4 })).toMatchObject({
      ok: true,
      value: { sellerTerms: { versionNo: 4 }, licenceStatement: { acceptedAt: T0 } },
    });
    expect(store.rows.map((row) => `${row.document} ${row.versionNo}`)).toEqual([
      'seller-terms 3',
      'licence-statement 1',
      'seller-terms 4',
    ]);
    // A revision names its own acceptances, whatever was accepted later.
    const ids = store.rows.slice(0, 2).map((row) => row.id);
    const read = (sellerId: Id<'Seller'>, wanted = ids) =>
      facade.sellerAcceptanceOf(as('admin'), { sellerId, ids: wanted });
    expect(await read(SELLER)).toMatchObject({
      ok: true,
      value: { sellerTerms: { id: ids[0], versionNo: 3 }, licenceStatement: { id: ids[1] } },
    });
    const none = { ok: true, value: { sellerTerms: null, licenceStatement: null } };
    expect(await read(id(0x52))).toEqual(none);
    expect(await read(SELLER, [])).toEqual(none);
  });

  it('records a new version of the terms alone, and answers who accepted it', async () => {
    const system = testCallContext(market, 'system', 'acc-system-abcd');
    const other = id<'Seller'>(0x52);
    await facade.acceptSellerDocuments(owner, NOW);
    await facade.acceptSellerDocuments(as('seller', OWNER, other), NOW);
    published = version(4);
    clock.set(LATER);
    const acceptedBy = () => facade.sellerTermsAcceptedBy(system, [SELLER, other]);
    expect(await acceptedBy()).toEqual({ ok: true, value: { versionNo: 4, accepted: new Set() } });

    expect(await facade.acceptSellerTerms(owner, { sellerTerms: 3 })).toEqual({
      ok: false,
      error: { code: 'terms.outdated', document: 'seller-terms', currentVersionNo: 4 },
    });
    const first = await facade.acceptSellerTerms(owner, { sellerTerms: 4 });
    expect(first).toMatchObject({
      ok: true,
      value: { versionNo: 4, acceptedAt: LATER, acceptedBy: OWNER },
    });
    expect(await facade.acceptSellerTerms(as('seller', id(0xa2)), { sellerTerms: 4 })).toEqual(
      first,
    );
    expect(store.rows.map((row) => `${row.document} ${row.versionNo}`).slice(4)).toEqual([
      'seller-terms 4',
    ]);
    expect(await acceptedBy()).toEqual({
      ok: true,
      value: { versionNo: 4, accepted: new Set([SELLER]) },
    });

    published = null;
    expect(await acceptedBy()).toEqual({ ok: true, value: null });
    expect(await facade.acceptSellerTerms(owner, { sellerTerms: 4 })).toMatchObject({ ok: false });
    readFails = true;
    expect(await acceptedBy()).toEqual({ ok: false, error: { code: 'terms.unavailable' } });
    for (const caller of [owner, as('admin'), as('customer')]) {
      expect((await facade.sellerTermsAcceptedBy(caller, [SELLER])).ok).toBe(false);
    }
  });

  it('refuses a version whose text changed without a new number', async () => {
    await facade.acceptSellerDocuments(owner, NOW);
    published = { ...version(3), textHash: hash('9') };
    expect(await facade.acceptSellerDocuments(owner, NOW)).toEqual({
      ok: false,
      error: { code: 'terms.unavailable' },
    });
    expect(store.rows).toHaveLength(2);
  });

  it('refuses an admin who acts as someone else', async () => {
    const acting = (base: CallContext): CallContext => ({
      ...base,
      actor: { ...base.actor, actingAs: { adminAccountId: id(0xad) } } as never,
    });
    for (const caller of [acting(owner), acting(as('admin'))]) {
      expect((await facade.currentSellerDocuments(caller)).ok).toBe(false);
      expect((await facade.acceptSellerDocuments(caller, NOW)).ok).toBe(false);
      expect((await facade.acceptSellerTerms(caller, { sellerTerms: 3 })).ok).toBe(false);
      expect((await facade.sellerAcceptanceOf(caller, { sellerId: SELLER, ids: [] })).ok).toBe(
        false,
      );
    }
    expect(store.rows).toEqual([]);
  });

  it.each([
    [{ sellerTerms: 4, licenceStatement: 1 }, 'terms.outdated'],
    [{ sellerTerms: 3, licenceStatement: 2 }, 'terms.outdated'],
    [{ sellerTerms: '3', licenceStatement: 1 }, 'validation.failed'],
    [{ sellerTerms: 3, licenceStatement: undefined }, 'validation.failed'],
  ])('records nothing for %j', async (shown, error) => {
    expect(await facade.acceptSellerDocuments(owner, shown)).toMatchObject({
      ok: false,
      error: { code: error },
    });
    expect(store.rows).toEqual([]);
  });

  it.each([['none is published'], ['they cannot be read']])(
    'fails closed for the terms when %s',
    async (why) => {
      published = null;
      readFails = why === 'they cannot be read';
      const unavailable = { ok: false, error: { code: 'terms.unavailable' } };
      expect(await facade.currentSellerDocuments(owner)).toEqual(unavailable);
      expect(await facade.acceptSellerDocuments(owner, NOW)).toEqual(unavailable);
      expect(store.rows).toEqual([]);
    },
  );

  it('refuses a member without the key, and every actor who is not a seller', async () => {
    const callers = [as('customer'), as('admin'), testCallContext(market, 'system')];
    for (const caller of callers) {
      expect((await facade.acceptSellerDocuments(caller, NOW)).ok).toBe(false);
      expect((await facade.currentSellerDocuments(caller)).ok).toBe(false);
    }
    expect((await facade.sellerAcceptanceOf(owner, { sellerId: SELLER, ids: [] })).ok).toBe(false);
    allowed = false;
    expect((await facade.acceptSellerDocuments(owner, NOW)).ok).toBe(false);
    expect((await facade.acceptSellerTerms(owner, { sellerTerms: 3 })).ok).toBe(false);
    expect((await facade.sellerAcceptanceOf(as('admin'), { sellerId: SELLER, ids: [] })).ok).toBe(
      false,
    );
    expect(store.rows).toEqual([]);
  });

  it('takes one source for the page versions, and fails without one', async () => {
    const pages = new PageVersionsRegistry();
    await expect(pages.publishedVersion(owner, 'seller-terms')).rejects.toThrow('no source');
    await expect(pages.versionReadAt(owner, 'seller-terms', T0)).rejects.toThrow('no source');
    const none = () => Promise.resolve(null);
    pages.register({ publishedVersion: none, versionReadAt: none });
    expect(() => pages.register({ publishedVersion: none, versionReadAt: none })).toThrow();
  });
});
