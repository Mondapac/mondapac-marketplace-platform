import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { allActivityIds } from '../../domain/seller-business-activities';
import type { PublishedStoreDirectoryEntry } from '../../domain/published-store';
import type { StoreImageRef } from '../../domain/store-image';
import type { SellerBusinessActivityRepository } from '../ports/seller-business-activity.repository';
import {
  eligibleOnly,
  failClosed,
  MAX_PUBLISHED_STORES,
  publishedStoresLogger,
  publishedStoresOf,
  readApproved,
  type PublishedStoresDependencies,
  type PublishedStoresUnavailable,
} from '../published/read-published-stores';

/** How long one Market's directory is reused: the same window as the public store list. */
export const PUBLISHED_STORE_DIRECTORY_TTL_MS = 30_000;

/** At most this many sellers per read of the logos and of the activity assignments. */
const SELLER_BATCH = 100;

export interface PublishedStoreDirectoryDependencies extends PublishedStoresDependencies {
  readonly businessActivities: SellerBusinessActivityRepository;
}

/**
 * `sellers.published-store-directory` (the facade's `publishedStoreDirectory`; storefront sellers
 * page filters, phase 1): every store that may sell now in the request Market, with the public
 * fields of the store list (slug, store name, ServiceArea, year of first approval, minimum order,
 * logo ref), the instant of the first approval and the ids of the business activities the seller
 * is assigned (main first). Rule `anonymous`, in-process only: `search` composes the buyer site's
 * store directory from it. Same published-store rules and allow-list as `sellers.published-store-list`
 * (AC 25): nothing personal, no key unwrapped, a store that may not sell is absent. At most
 * {@link MAX_PUBLISHED_STORES} stores (the cap is logged, as for the list). The set is cached per
 * Market for {@link PUBLISHED_STORE_DIRECTORY_TTL_MS}. A fault is `sellers.unavailable`.
 */
export class PublishedStoreDirectory extends UseCase<
  Record<string, never>,
  readonly PublishedStoreDirectoryEntry[],
  PublishedStoresUnavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.published-store-directory',
    rule: { kind: 'anonymous' },
  };

  readonly #cache = new Map<
    string,
    { readonly at: number; readonly entries: readonly PublishedStoreDirectoryEntry[] }
  >();
  /** One read per Market at a time: concurrent cold requests share it (single flight). */
  readonly #inFlight = new Map<
    string,
    Promise<Result<readonly PublishedStoreDirectoryEntry[], PublishedStoresUnavailable>>
  >();

  constructor(
    gate: UseCaseGate,
    private readonly deps: PublishedStoreDirectoryDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<readonly PublishedStoreDirectoryEntry[], PublishedStoresUnavailable>> {
    const now = this.deps.clock.now().epochMilliseconds;
    const key = `${context.market.marketId}:${context.market.tenantId}`;
    const cached = this.#cache.get(key);
    if (
      cached !== undefined &&
      now - cached.at >= 0 &&
      now - cached.at < PUBLISHED_STORE_DIRECTORY_TTL_MS
    ) {
      return ok(cached.entries);
    }
    const running = this.#inFlight.get(key);
    if (running !== undefined) return running;
    const flight = (async () => {
      try {
        const read = await failClosed(context, 'published-store-directory', () =>
          this.#read(context),
        );
        if (!read.ok) return err(read.error);
        this.#cache.set(key, { at: now, entries: read.value });
        return ok(read.value);
      } finally {
        this.#inFlight.delete(key);
      }
    })();
    this.#inFlight.set(key, flight);
    return flight;
  }

  async #read(context: CallContext): Promise<readonly PublishedStoreDirectoryEntry[]> {
    const stores = await readApproved(this.deps, context, (repository) =>
      repository.approvedStores(context.market, MAX_PUBLISHED_STORES + 1),
    );
    if (stores.length > MAX_PUBLISHED_STORES) {
      publishedStoresLogger.error({
        msg: 'sellers.published-store-directory.cap-reached',
        max: MAX_PUBLISHED_STORES,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
    }
    const eligible = await eligibleOnly(this.deps, context, stores.slice(0, MAX_PUBLISHED_STORES));
    if (eligible.length === 0) return [];
    const published = await publishedStoresOf(this.deps, context, eligible);
    const sellerIds = eligible.map((store) => store.sellerId);
    // Clear data only: the logo refs and the activity ids, nothing decrypted.
    const logos = new Map<Id<'Seller'>, StoreImageRef>();
    const activities = new Map<Id<'Seller'>, readonly Id<'BusinessActivity'>[]>();
    for (let at = 0; at < sellerIds.length; at += SELLER_BATCH) {
      const batch = sellerIds.slice(at, at + SELLER_BATCH);
      for (const [sellerId, logo] of await this.deps.publishedContent.logosOf(context, batch)) {
        logos.set(sellerId, logo);
      }
      const held = await this.deps.unitOfWork.run(
        context.market,
        async () => ok(await this.deps.businessActivities.find(context.market, batch)),
        { readOnly: true },
      );
      if (!held.ok) throw new Error('the read unit failed');
      for (const [sellerId, assignment] of held.value) {
        activities.set(sellerId, allActivityIds(assignment));
      }
    }
    return published.map((store, index): PublishedStoreDirectoryEntry => {
      const facts = eligible[index]!;
      return {
        ...store,
        logo: logos.get(facts.sellerId) ?? null,
        firstApprovedAt: facts.firstApprovedAt,
        activityIds: activities.get(facts.sellerId) ?? [],
      };
    });
  }
}
