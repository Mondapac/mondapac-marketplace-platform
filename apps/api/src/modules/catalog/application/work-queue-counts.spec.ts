import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import type { AccessDeclaration } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { WorkQueueCountDependencies } from '../../../platform/work-queue/count-work-queue';
import type { WorkQueueCountQuery } from '../../../platform/work-queue/work-queue-count';
import {
  CATALOG_BRAND_READ,
  CATALOG_CATEGORY_PROPOSAL_DECIDE,
  CATALOG_PRODUCT_VIEW,
} from '../contracts/permissions';
import type { CatalogWorkQueueCountReader } from './ports/work-queue-count.reader';
import { CountPendingOffers } from './use-cases/count-pending-offers.use-case';
import { CountPendingRevisions } from './use-cases/count-pending-revisions.use-case';
import { CountBrandMerges } from './use-cases/count-brand-merges.use-case';
import { CountClaimsWithoutCertificate } from './use-cases/count-claims-without-certificate.use-case';
import { CountCategoryProposals } from './use-cases/count-category-proposals.use-case';
import { CountOfferChanges } from './use-cases/count-offer-changes.use-case';
import { CountOfferPostReviews } from './use-cases/count-offer-post-reviews.use-case';
import { CountDietReviews } from './use-cases/count-diet-reviews.use-case';
import { CountPhotosNeedAttention } from './use-cases/count-photos-need-attention.use-case';

// The catalog counts of the dashboard's work queue (dashboards upgrade, phase 1), on both Market
// fixtures: each use case's key, platform admins only, the query's times passed to the reader in
// the caller's Market, and `access.unavailable` once the dashboard stopped waiting or the store
// fails.

type Deps = WorkQueueCountDependencies<CatalogWorkQueueCountReader>;

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const NOW = Temporal.Instant.from('2026-11-22T01:00:00Z');
const STALE = NOW.subtract({ hours: 48 });
const COUNT = { count: 3, overdue: 1, oldestAt: NOW.subtract({ hours: 50 }) };

let declarations: AccessDeclaration[];
let reads: { method: string; market: MarketContext; times: Temporal.Instant[] }[];
let failing: boolean;

const gate = createUseCaseGate(markets, {
  check: (_context, declaration) => {
    declarations.push(declaration);
    return Promise.resolve({ allowed: true as const });
  },
});
const unitOfWork = {
  run: (_market: MarketContext, work: () => Promise<unknown>, options?: { readOnly?: boolean }) => {
    if (options?.readOnly !== true) throw new Error('expected a read-only unit');
    return work();
  },
} as unknown as UnitOfWork;
const counts: CatalogWorkQueueCountReader = {
  claimsWithoutCertificate: (m, now, staleBefore) => {
    reads.push({ method: 'claimsWithoutCertificate', market: m, times: [now, staleBefore] });
    return failing ? Promise.reject(new Error('down')) : Promise.resolve(COUNT);
  },
  pendingOffers: (m, now, staleBefore) => {
    reads.push({ method: 'pendingOffers', market: m, times: [now, staleBefore] });
    return failing ? Promise.reject(new Error('down')) : Promise.resolve(COUNT);
  },
  pendingRevisions: (m, now, staleBefore) => {
    reads.push({ method: 'pendingRevisions', market: m, times: [now, staleBefore] });
    return failing ? Promise.reject(new Error('down')) : Promise.resolve(COUNT);
  },
  brandMerges: (m, now, staleBefore) => {
    reads.push({ method: 'brandMerges', market: m, times: [now, staleBefore] });
    return failing ? Promise.reject(new Error('down')) : Promise.resolve(COUNT);
  },
  categoryProposals: (m, now, staleBefore) => {
    reads.push({ method: 'categoryProposals', market: m, times: [now, staleBefore] });
    return failing ? Promise.reject(new Error('down')) : Promise.resolve(COUNT);
  },
  offerChanges: (m, now, staleBefore) => {
    reads.push({ method: 'offerChanges', market: m, times: [now, staleBefore] });
    return failing ? Promise.reject(new Error('down')) : Promise.resolve(COUNT);
  },
  offerPostReviews: (m, now, staleBefore) => {
    reads.push({ method: 'offerPostReviews', market: m, times: [now, staleBefore] });
    return failing ? Promise.reject(new Error('down')) : Promise.resolve(COUNT);
  },
  dietReviews: (m, now, staleBefore) => {
    reads.push({ method: 'dietReviews', market: m, times: [now, staleBefore] });
    return failing ? Promise.reject(new Error('down')) : Promise.resolve(COUNT);
  },
  photosNeedAttention: (m, now, staleBefore) => {
    reads.push({ method: 'photosNeedAttention', market: m, times: [now, staleBefore] });
    return failing ? Promise.reject(new Error('down')) : Promise.resolve(COUNT);
  },
};
const USE_CASES = [
  {
    method: 'claimsWithoutCertificate',
    make: (deps: Deps) => new CountClaimsWithoutCertificate(gate, deps),
    key: CATALOG_PRODUCT_VIEW.key,
  },
  {
    method: 'pendingOffers',
    make: (deps: Deps) => new CountPendingOffers(gate, deps),
    key: CATALOG_PRODUCT_VIEW.key,
  },
  {
    method: 'pendingRevisions',
    make: (deps: Deps) => new CountPendingRevisions(gate, deps),
    key: CATALOG_PRODUCT_VIEW.key,
  },
  {
    method: 'brandMerges',
    make: (deps: Deps) => new CountBrandMerges(gate, deps),
    key: CATALOG_BRAND_READ.key,
  },
  {
    method: 'categoryProposals',
    make: (deps: Deps) => new CountCategoryProposals(gate, deps),
    key: CATALOG_CATEGORY_PROPOSAL_DECIDE.key,
  },
  {
    method: 'offerChanges',
    make: (deps: Deps) => new CountOfferChanges(gate, deps),
    key: CATALOG_PRODUCT_VIEW.key,
  },
  {
    method: 'offerPostReviews',
    make: (deps: Deps) => new CountOfferPostReviews(gate, deps),
    key: CATALOG_PRODUCT_VIEW.key,
  },
  {
    method: 'dietReviews',
    make: (deps: Deps) => new CountDietReviews(gate, deps),
    key: CATALOG_PRODUCT_VIEW.key,
  },
  {
    method: 'photosNeedAttention',
    make: (deps: Deps) => new CountPhotosNeedAttention(gate, deps),
    key: CATALOG_PRODUCT_VIEW.key,
  },
];

beforeEach(() => {
  declarations = [];
  reads = [];
  failing = false;
});

describe.each(TEST_MARKETS)('catalog work-queue counts in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const actor = (population: 'admin' | 'seller'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id(0xa1),
        sessionId: id(0xa2),
        sellerId: population === 'seller' ? id(0xa3) : null,
      }),
    );
  /** The admin acting as a seller (Login as Seller): never a platform-wide count. */
  const actingAs = (): CallContext => {
    const own = actor('admin');
    return Object.assign(Object.create(Object.getPrototypeOf(own) as object) as object, own, {
      actor: { ...own.actor, actingAs: { sellerId: id(0xa4) } },
    });
  };
  const query = (signal: AbortSignal = new AbortController().signal): WorkQueueCountQuery => ({
    now: NOW,
    staleBefore: STALE,
    signal,
  });

  describe.each(USE_CASES)('$method', ({ method, make, key }) => {
    const useCase = make({ unitOfWork, counts });

    it("counts behind its key, with the times of the query, in the caller's Market", async () => {
      expect(await useCase.execute(actor('admin'), query())).toEqual(ok(COUNT));
      expect(declarations.map((d) => d.rule)).toEqual([{ kind: 'permissions', allOf: [key] }]);
      expect(reads).toEqual([{ method, market, times: [NOW, STALE] }]);
    });

    it('refuses a seller and an acting-as session, before any read', async () => {
      expect(await useCase.execute(actor('seller'), query())).toEqual(
        err({ code: 'access.denied' }),
      );
      expect(await useCase.execute(actingAs(), query())).toEqual(err({ code: 'access.denied' }));
      expect(reads).toHaveLength(0);
    });

    it('answers access.unavailable once the dashboard stopped waiting, or the store fails', async () => {
      const stopped = new AbortController();
      stopped.abort();
      expect(await useCase.execute(actor('admin'), query(stopped.signal))).toEqual(
        err({ code: 'access.unavailable' }),
      );
      expect(reads).toHaveLength(0);
      failing = true;
      expect(await useCase.execute(actor('admin'), query())).toEqual(
        err({ code: 'access.unavailable' }),
      );
    });
  });
});
