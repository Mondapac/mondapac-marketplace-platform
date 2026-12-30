import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Money, Result } from '@mondapac/shared-kernel';
import {
  sellingSinceOf,
  type ApprovedStoreFacts,
  type PublishedStore,
} from '../../domain/published-store';
import type { OnboardingAreas, ServiceAreas } from '../ports/seller-market-formats';
import type { AreaNameSource } from '../ports/service-area-names.repository';
import type { MinimumOrderPolicy } from '../ports/minimum-order-policy';
import type { PublishedStoreRepository } from '../ports/published-store.repository';
import type { StoreProfileRepository } from '../ports/store-profile.repository';
import {
  sellingEligibilityFor,
  type SellingEligibilityDependencies,
} from '../use-cases/selling-eligibility.use-case';
import { MAX_SELLER_SUMMARY_IDS } from '../summaries/read-seller-summaries';
import type { PublishedStoreContentReader } from '../store-profile/published-store-content';

/**
 * The most stores one list read considers. Above it the list answers the first stores in seller
 * id order and logs an error: a read model (sellers design 16.2 item 7) must replace this read
 * before a Market has that many approved sellers.
 */
export const MAX_PUBLISHED_STORES = 1000;

export interface PublishedStoresDependencies extends SellingEligibilityDependencies {
  readonly publishedStores: PublishedStoreRepository;
  readonly storeProfiles: StoreProfileRepository;
  readonly minimumOrderPolicy: MinimumOrderPolicy;
  /** The About text, logo and banner of a store (slice 12 part 2). */
  readonly publishedContent: PublishedStoreContentReader;
  readonly clock: Clock;
  /** The area names: configured, and the admin's English overlay. */
  readonly onboardingAreas: OnboardingAreas;
  readonly areaNames: AreaNameSource;
  /** The ServiceArea directory: the area is read from the postcode, not only from the stored code. */
  readonly areas: ServiceAreas;
}

export type PublishedStoresUnavailable = { readonly code: 'sellers.unavailable' };

const logger = new Logger('PublishedStores');

const chunks = <T>(values: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let start = 0; start < values.length; start += size) {
    out.push(values.slice(start, start + size));
  }
  return out;
};

/** Reads the qualifying stores of the Market in one read-only unit; a failed unit throws. */
export async function readApproved<T>(
  deps: PublishedStoresDependencies,
  context: CallContext,
  read: (repository: PublishedStoreRepository) => Promise<T>,
): Promise<T> {
  const result = await deps.unitOfWork.run(
    context.market,
    async () => ok(await read(deps.publishedStores)),
    { readOnly: true },
  );
  if (!result.ok) throw new Error('the read unit failed');
  return result.value;
}

/**
 * The stores that may sell now (the may-sell contract, sellers design 7.2), in the given order.
 * A store the contract does not answer yes for is left out. A refused batch throws, so the caller
 * answers a logged `sellers.unavailable` rather than a silently shorter list (Hassan, #449 L3).
 */
export async function eligibleOnly(
  deps: PublishedStoresDependencies,
  context: CallContext,
  stores: readonly ApprovedStoreFacts[],
): Promise<ApprovedStoreFacts[]> {
  const yes = new Set<Id<'Seller'>>();
  for (const batch of chunks(stores, MAX_SELLER_SUMMARY_IDS)) {
    const ids = batch.map((store) => store.sellerId);
    // A job never acts on a guess: it gets a fault and tries again.
    const answer = await (context.actor.kind === 'system'
      ? sellingEligibilityFor(deps, context, ids, { faults: 'unavailable' })
      : sellingEligibilityFor(deps, context, ids));
    if (!answer.ok) throw new Error('the may-sell contract refused the batch');
    for (const [sellerId, { eligible }] of answer.value) if (eligible) yes.add(sellerId);
  }
  return stores.filter((store) => yes.has(store.sellerId));
}

/**
 * The public answer for each store: the allow-listed fields and the minimum order, read for these
 * stores only. A stored currency that is not the Market's leaves `minimumOrder` out and writes an
 * error log (ids and codes only), as `sellerSummaries` does.
 */
export async function publishedStoresOf(
  deps: PublishedStoresDependencies,
  context: CallContext,
  stores: readonly ApprovedStoreFacts[],
): Promise<PublishedStore[]> {
  const { market } = context;
  const minimums = new Map<Id<'Seller'>, Money | null>();
  for (const batch of chunks(stores, MAX_SELLER_SUMMARY_IDS)) {
    const result = await deps.unitOfWork.run(
      market,
      async () =>
        ok(
          await deps.storeProfiles.approvedMinimumOrders(
            market,
            batch.map((store) => store.sellerId),
          ),
        ),
      { readOnly: true },
    );
    if (!result.ok) throw new Error('the read unit failed');
    for (const [sellerId, minimum] of result.value) minimums.set(sellerId, minimum);
  }
  const edited = await deps.areaNames.edited(market);
  const currency = deps.minimumOrderPolicy.currency(market);
  // Unreadable areas place no postcode: every store keeps the code stored at submission.
  const areaOf = await deps.areas.lookup(market).catch(() => () => null);
  // Configured names read once for the page; unreadable areas give none (the edited name stays).
  const names = await deps.onboardingAreas.namesOf(market);
  return stores.map((store): PublishedStore => {
    // The area the postcode falls in now; a revision without a postcode, or a postcode that falls
    // in no area, keeps the code stored at submission (never a guess).
    const areaCode =
      (store.operatingPostcode === null ? null : areaOf(store.operatingPostcode)?.code) ??
      store.serviceAreaCode;
    const base: PublishedStore = {
      sellerId: store.sellerId,
      slug: store.slug,
      name: store.name,
      serviceAreaCode: areaCode,
      serviceAreaName: edited.get(areaCode)?.['en'] ?? names.get(areaCode) ?? null,
      sellingSince: sellingSinceOf(store),
    };
    const minimum = minimums.get(store.sellerId);
    if (minimum === undefined) return base;
    if (minimum === null) return { ...base, minimumOrder: null };
    if (minimum.currency !== currency) {
      logger.error({
        msg: 'sellers.published-stores.minimum-order-currency-mismatch',
        sellerId: store.sellerId,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return base;
    }
    return { ...base, minimumOrder: minimum };
  });
}

/** Runs a public read; any fault is `sellers.unavailable` with an error log, never a partial answer. */
export async function failClosed<T>(
  context: CallContext,
  name: string,
  read: () => Promise<T>,
): Promise<Result<T, PublishedStoresUnavailable>> {
  try {
    return ok(await read());
  } catch (error) {
    logger.error({
      msg: `sellers.${name}.read-failed`,
      error: error instanceof Error ? error.name : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'sellers.unavailable' });
  }
}

export { logger as publishedStoresLogger };
