import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  clip,
  MAX_DOCUMENT_CATEGORIES,
  MAX_DOCUMENT_VARIANTS,
  MAX_CULTURE_CODES,
  MAX_FACET_CODES,
  MAX_NAME,
  MAX_SHORT_TEXT,
  MAX_VARIANT_FACETS,
  type OfferDocument,
} from '../domain/offer-document';
import { dietFacetsOf, withoutRawFoodFacets } from '../domain/diet-facets';
import { categoryKeywordsOf, categoryNamesOf, composeSearchText } from '../domain/index-names';
import type { NamedCategory } from '../domain/scope-counts';
import type { StoreDocument } from '../domain/store-document';
import type { OfferDietIndexFacts } from './ports/offer-diet-facts';
import type { FeedFacts } from './ports/offer-feed';
import type { PublicStore } from './ports/store-directory';
import { StoreRowConflictError } from './ports/store-document.repository';
import { sellUnitRefKey, type SellUnitRef, type SellUnitState } from './ports/sell-unit-states';
import type { SearchDependencies } from './search-dependencies';

const syncLogger = new Logger('SyncOffers');

/** Offers per catalog read (its facade takes at most 200). */
export const SYNC_BATCH = 200;

/**
 * Documents, and store rows, per write unit. Each document is five or six statements, so a unit of a whole
 * {@link SYNC_BATCH} is over a thousand: when the worker is busy, right after its start for one, that runs
 * past the unit's 5 s and fails (P2028). Small units also hold their row locks for less time.
 */
export const WRITE_BATCH = 40;

/** Attempts of one batch when its store rows meet a concurrent sync (a handed-over address). */
export const STORE_CONFLICT_ATTEMPTS = 3;

export interface SyncCounts {
  readonly upserted: number;
  readonly deleted: number;
}

const NO_STATE: SellUnitState = { inStock: false, price: null };

/**
 * What joins a document's searchable text: public store names, the live category tree and the
 * admin's search keywords of its categories.
 */
export interface IndexLabels {
  readonly storeNames: ReadonlyMap<Id<'Seller'>, string>;
  readonly tree: readonly NamedCategory[];
  readonly categoryKeywords?: ReadonlyMap<Id<'Category'>, readonly string[]>;
}
const NO_LABELS: IndexLabels = { storeNames: new Map(), tree: [] };

/** Whether an Offer can have a document (before its text is checked). Pure. */
const indexable = (
  facts: FeedFacts | undefined,
  eligibleSellers: ReadonlySet<Id<'Seller'>>,
): facts is FeedFacts =>
  facts !== undefined &&
  facts.sellable &&
  facts.name !== null &&
  eligibleSellers.has(facts.sellerId);

/**
 * The document of an Offer, or null when it must not be indexed: catalog says it is not
 * sellable, its seller may not sell now (suspended, for one), or the published revision has no
 * text in the Market's locale. Each published variant becomes a sell unit with the stock and price
 * `states` hold for it (absent: out of stock, unpriced). A price in another currency than the
 * Market's is stored as no price: the price filter compares minor units of one currency. The
 * seller's public store name and the names of the product's categories (all levels, from the live
 * tree) join the searchable text at weight C (search 1a), and after them the search keywords the
 * admin set on those categories (panel-site links PR 5) and the names and synonyms of the
 * product's active tags (PR 7). `cultureCodes` are the cultures the
 * Offer is visible in, as catalog's visibility facade answered (multi-culture package 3a). `diet`
 * is the Offer's buyer-facing diet and allergen facts from catalog's `dietFacts` (absent: no food
 * facts): its facets come first, so the facet limit never cuts an allergen, and no facet of a raw
 * Food facts attribute is kept (DA2 part 3). Pure.
 */
export function documentOf(
  offerId: Id<'Offer'>,
  facts: FeedFacts | undefined,
  settings: {
    readonly locale: string;
    readonly textSearchConfig: string;
    readonly currency: string;
  },
  eligibleSellers: ReadonlySet<Id<'Seller'>>,
  states: ReadonlyMap<string, SellUnitState> = new Map(),
  labels: IndexLabels = NO_LABELS,
  cultureCodes: readonly string[] = [],
  diet?: OfferDietIndexFacts,
): OfferDocument | null {
  if (!indexable(facts, eligibleSellers) || facts.name === null) return null;
  const name = clip(facts.name, MAX_NAME);
  if (name === '') return null;
  const shortText = facts.shortText === null ? '' : clip(facts.shortText, MAX_SHORT_TEXT);
  return {
    offerId,
    productId: facts.productId,
    sellerId: facts.sellerId,
    locale: settings.locale,
    name,
    shortText: shortText === '' ? null : shortText,
    categoryIds: [...new Set(facts.categoryIds)].slice(0, MAX_DOCUMENT_CATEGORIES),
    textSearchConfig: settings.textSearchConfig,
    searchText: composeSearchText(
      facts.attributes.searchText,
      labels.storeNames.get(facts.sellerId) ?? null,
      categoryNamesOf(facts.categoryIds, labels.tree),
      categoryKeywordsOf(facts.categoryIds, labels.tree, labels.categoryKeywords ?? new Map()),
      facts.topicWords,
    ),
    facetCodes: [
      ...new Set([...dietFacetsOf(diet), ...withoutRawFoodFacets(facts.attributes.facets)]),
    ].slice(0, MAX_FACET_CODES),
    numbers: facts.attributes.numbers,
    variants: facts.variants.slice(0, MAX_DOCUMENT_VARIANTS).map((variant) => {
      const state =
        states.get(sellUnitRefKey({ offerId, variantId: variant.variantId })) ?? NO_STATE;
      return {
        variantId: variant.variantId,
        position: variant.position,
        facetCodes: [...new Set(variant.facets)].slice(0, MAX_VARIANT_FACETS),
        gtin: variant.gtin,
        inStock: state.inStock,
        price: state.price?.currency === settings.currency ? state.price : null,
      };
    }),
    cultureCodes: [...new Set(cultureCodes)].slice(0, MAX_CULTURE_CODES),
  };
}

/**
 * Brings the documents of these Offers in line with catalog and sellers: re-reads each Offer's
 * current state through the index facade (never trusts an event's payload for content), asks
 * the may-sell contract about their sellers and inventory and pricing about their sell units, then upserts the sellable ones and deletes the
 * others in small write units ({@link WRITE_BATCH}). Idempotent, so a repeated or
 * out-of-order delivery converges. A failed read or write throws (the delivery is retried).
 */
export async function syncOffers(
  deps: SearchDependencies,
  context: CallContext,
  offerIds: readonly Id<'Offer'>[],
): Promise<SyncCounts> {
  const { market } = context;
  const settings = deps.policy.settings(market);
  const unique = [...new Set(offerIds)];
  let upserted = 0;
  let deleted = 0;
  for (let at = 0; at < unique.length; at += SYNC_BATCH) {
    const batch = unique.slice(at, at + SYNC_BATCH);
    // A store row met a concurrent sync on a unique key (an address handed over): the batch is
    // read again from catalog and sellers and written again, so the newer holder wins.
    for (let attempt = 1; ; attempt += 1) {
      try {
        const counts = await syncBatch(deps, context, settings, batch);
        upserted += counts.upserted;
        deleted += counts.deleted;
        break;
      } catch (error) {
        if (!(error instanceof StoreRowConflictError) || attempt >= STORE_CONFLICT_ATTEMPTS) {
          throw error;
        }
      }
    }
  }
  return { upserted, deleted };
}

/** One batch of {@link syncOffers}: read, then its write units. Throws on a failed read or write. */
async function syncBatch(
  deps: SearchDependencies,
  context: CallContext,
  settings: ReturnType<SearchDependencies['policy']['settings']>,
  batch: readonly Id<'Offer'>[],
): Promise<SyncCounts> {
  const { market } = context;
  // The instant the reads begin is the document's `indexed_at`: a write from an earlier read never
  // replaces one from a later read (security review L2 on #848).
  const indexedAt = deps.clock.now();
  const facts = await deps.feed.facts(context, batch, settings.locale);
  if (facts === null) throw new Error('search: catalog facts unavailable');
  const sellerIds = [
    ...new Set([...facts.values()].filter((f) => f.sellable).map((f) => f.sellerId)),
  ];
  const eligible =
    sellerIds.length === 0
      ? new Set<Id<'Seller'>>()
      : await deps.sellers.eligible(context, sellerIds);
  if (eligible === null) throw new Error('search: seller eligibility unavailable');
  // The stock and price of every variant of the Offers that will have a document (V8).
  const units: SellUnitRef[] = batch.flatMap((offerId) => {
    const fact = facts.get(offerId);
    return indexable(fact, eligible)
      ? fact.variants
          .slice(0, MAX_DOCUMENT_VARIANTS)
          .map((variant) => ({ offerId, variantId: variant.variantId }))
      : [];
  });
  const states = units.length === 0 ? new Map() : await deps.sellUnits.states(context, units);
  if (states === null) throw new Error('search: stock or price unavailable');
  // The names that make a store or a category findable through its products (search 1a). A
  // failed read throws, so the delivery is retried rather than indexing without names.
  const sellersOfDocuments = [
    ...new Set([...facts.values()].filter((f) => indexable(f, eligible)).map((f) => f.sellerId)),
  ];
  const stores: ReadonlyMap<Id<'Seller'>, PublicStore> | null =
    sellersOfDocuments.length === 0
      ? new Map<Id<'Seller'>, PublicStore>()
      : await deps.storeDirectory.publicStores(context, sellersOfDocuments);
  if (stores === null) throw new Error('search: store names unavailable');
  const tree = await deps.categoryTree.tree(context);
  if (tree === null) throw new Error('search: category tree unavailable');
  const categoryKeywords = await deps.categoryKeywords.keywords(context);
  if (categoryKeywords === null) throw new Error('search: category keywords unavailable');
  const labels: IndexLabels = {
    storeNames: new Map([...stores].map(([sellerId, store]) => [sellerId, store.name])),
    tree,
    categoryKeywords,
  };
  // The cultures of the Offers that will have a document (multi-culture package 3a). The rule is
  // catalog's; a failed read throws, so the delivery is retried rather than indexing an Offer as
  // visible in no culture by mistake.
  const documented = batch.filter((offerId) => indexable(facts.get(offerId), eligible));
  const cultures =
    documented.length === 0
      ? new Map<Id<'Offer'>, readonly string[]>()
      : await deps.cultures.visibleCodes(context, documented);
  if (cultures === null) throw new Error('search: culture visibility unavailable');
  // The buyer-facing diet and allergen facts (DA2 part 3), catalog's rule with the shop-level "may
  // contain". A failed read, or an Offer the answer does not name (catalog no longer read it as
  // published: a race with a change), throws, so the delivery is retried rather than indexing an
  // Offer without its allergens.
  const diets =
    documented.length === 0
      ? new Map<Id<'Offer'>, OfferDietIndexFacts | null>()
      : await deps.diets.dietFacts(context, documented);
  if (diets === null) throw new Error('search: diet facts unavailable');
  const unanswered = documented.filter((offerId) => !diets.has(offerId)).length;
  if (unanswered > 0) {
    // A count only, so an Offer that stays unanswered (and holds its batch back) can be seen.
    syncLogger.warn({
      msg: 'search.diet-facts-missing',
      offers: unanswered,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    throw new Error('search: diet facts unavailable');
  }
  const documents: OfferDocument[] = [];
  const removals: Id<'Offer'>[] = [];
  for (const offerId of batch) {
    const document = documentOf(
      offerId,
      facts.get(offerId),
      settings,
      eligible,
      states,
      labels,
      cultures.get(offerId) ?? [],
      diets.get(offerId) ?? undefined,
    );
    if (document === null) removals.push(offerId);
    else documents.push(document);
  }
  // The store rows follow the same facts (search 1a): a seller of a document that has a public
  // store is written; a seller met in the batch that has none (suspended, unapproved, no address)
  // is removed. A seller with no Offer left keeps a stale row that no query returns (the store
  // query needs an indexed Offer) and the rebuild deletes it.
  const storeRows: StoreDocument[] = sellersOfDocuments.flatMap((sellerId) => {
    const store = stores.get(sellerId);
    return store === undefined
      ? []
      : [
          {
            sellerId,
            slug: store.slug,
            name: store.name,
            textSearchConfig: settings.textSearchConfig,
          },
        ];
  });
  const storeRemovals = [
    ...new Set(
      [...facts.values()].map((f) => f.sellerId).filter((sellerId) => !stores.has(sellerId)),
    ),
  ];
  // Offer id order, like the store rows' seller id order: concurrent syncs lock rows in one order.
  const ordered = [...documents].sort((a, b) =>
    a.offerId < b.offerId ? -1 : a.offerId > b.offerId ? 1 : 0,
  );
  const upsertAll = async (some: readonly OfferDocument[]) => {
    for (const document of some) await deps.documents.upsert(market, document, indexedAt);
  };
  const storesInOrder = [...storeRows].sort((a, b) =>
    a.sellerId < b.sellerId ? -1 : a.sellerId > b.sellerId ? 1 : 0,
  );
  const write = async <T>(work: () => Promise<T>): Promise<T> => {
    const unit = await deps.unitOfWork.run(market, async () => ok(await work()));
    if (!unit.ok) throw new Error('search: the index write failed');
    return unit.value;
  };
  // The full units first, then one with what is left. A failure leaves the units before it written,
  // which is safe: each document and each store row stands alone, and the retry writes all again.
  while (ordered.length > WRITE_BATCH) {
    const some = ordered.splice(0, WRITE_BATCH);
    await write(() => upsertAll(some));
  }
  while (storesInOrder.length > WRITE_BATCH) {
    const some = storesInOrder.splice(0, WRITE_BATCH);
    await write(() => deps.storeDocuments.upsertMany(market, some, indexedAt));
  }
  const removed = await write(async () => {
    await upsertAll(ordered);
    const count = await deps.documents.deleteMany(market, removals, indexedAt);
    await deps.storeDocuments.upsertMany(market, storesInOrder, indexedAt);
    await deps.storeDocuments.deleteMany(market, storeRemovals);
    return count;
  });
  return { upserted: documents.length, deleted: removed };
}
