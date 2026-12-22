import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { isPersonalShowcaseSource, type LiveShowcase } from '../../storefront';
import type { OfferHit } from '../domain/offer-document';
import type { SearchValidationFailed } from '../domain/search-query';
import type { PersonalSignals, PrivacySignals } from './ports/personal-signals';
import { SIGNAL_PRODUCTS, OFFERS_PER_VIEWED_PRODUCT } from './recommendation-flow';
import { showcaseViewOf, type ShowcaseView } from './showcase-answer';
import type { ShowcaseDependencies } from './showcase-dependencies';
import {
  buildProductShowcase,
  dedupeShowcases,
  type PersonalCandidates,
} from './showcase-products';
import { FILL_DEPTH, RANKED_DEPTH } from './use-cases/list-bestsellers.use-case';

// The personal showcases of showcases phase 5 ("for you", "recently viewed"; design v5 section 8).
// The public `search/showcases` answer and its shared cache never hold a buyer's products: they
// give a personal showcase's look only. This flow fills one personal showcase for the buyer of
// the request, from the same signals as the existing personal shelves (engagement's recent views,
// already empty under Global Privacy Control, with the customer's switch off or for a guest
// without consent), then builds its cards exactly as every showcase is built (catalog and sellers
// re-check, prices, card facts). Nothing is cached and nothing personal is logged.

/** The ports of the personal showcase: the showcase reads and the shopper's signals. */
export interface PersonalShowcaseDependencies extends ShowcaseDependencies {
  readonly signals: PersonalSignals;
}

export interface PersonalShowcaseInput {
  readonly showcaseId?: unknown;
  readonly privacy: PrivacySignals;
}

export interface PersonalShowcasePage {
  readonly now: Temporal.Instant;
  readonly timeZone: string;
  /**
   * The filled showcase, or null when it is not shown to this buyer: no consent, Global Privacy
   * Control, the switch off, no views, too few products, or a showcase that is not a live
   * personal one (all alike).
   */
  readonly showcase: ShowcaseView | null;
}

export type PersonalShowcaseFailure =
  SearchValidationFailed | { readonly code: 'search.unavailable' };

const UNAVAILABLE = { code: 'search.unavailable' } as const;

/** One personal showcase for the buyer of the request. */
export async function personalShowcase(
  deps: PersonalShowcaseDependencies,
  context: CallContext,
  input: PersonalShowcaseInput,
): Promise<Result<PersonalShowcasePage, PersonalShowcaseFailure>> {
  const parsed =
    typeof input.showcaseId === 'string' ? parseId<'StorefrontShowcase'>(input.showcaseId) : null;
  if (parsed === null || !parsed.ok) {
    return err({ code: 'validation.failed', fields: [{ path: 'id', code: 'format' }] });
  }
  const page = (showcase: ShowcaseView | null): PersonalShowcasePage => ({
    now: deps.clock.now(),
    timeZone: deps.policy.settings(context.market).timeZone,
    showcase,
  });
  const live = await deps.definitions.live(context, [parsed.value]);
  if (live === null) return err(UNAVAILABLE);
  const showcase = live[0];
  if (
    showcase === undefined ||
    showcase.content !== 'product' ||
    !isPersonalShowcaseSource(showcase.config.source.kind)
  ) {
    return ok(page(null));
  }
  const candidates = await candidatesOf(deps, context, showcase, input.privacy);
  if (candidates === null) return err(UNAVAILABLE);
  if (candidates.groups.length === 0) return ok(page(null));
  const built = await buildProductShowcase(deps, context, {
    config: showcase.config,
    items: showcase.items,
    pageCategoryId: null,
    personal: candidates,
  });
  if (built === null) return err(UNAVAILABLE);
  // Cut to the count; under the minimum the showcase is hidden, never filled with others.
  const [one] = dedupeShowcases([built]);
  if (one === null || one === undefined || one.from !== 'source') return ok(page(null));
  return ok(page(showcaseViewOf(showcase.id, showcase.config, { ...one, from: 'source' })));
}

/** Groups Offer hits by product, in the order of `productIds` (each product's Offers in order). */
function groupsOf(
  productIds: readonly Id<'Product'>[],
  hits: readonly OfferHit[],
): readonly OfferHit[][] {
  const byProduct = new Map<Id<'Product'>, OfferHit[]>();
  for (const hit of hits) {
    const own = byProduct.get(hit.productId) ?? [];
    own.push(hit);
    byProduct.set(hit.productId, own);
  }
  return productIds.flatMap((productId) => {
    const own = byProduct.get(productId);
    return own === undefined ? [] : [own];
  });
}

/**
 * The candidates of the buyer's personal source. "Recently viewed": the viewed products, newest
 * view first. "For you": the best sellers, then the browse order, of the categories the buyer
 * viewed (a category that certification marks is never a signal, as on the "for you" shelf);
 * unlike that shelf it is never filled with products outside those categories, so a buyer with
 * no views gets nothing. Null when a source cannot be read.
 */
async function candidatesOf(
  deps: PersonalShowcaseDependencies,
  context: CallContext,
  showcase: LiveShowcase,
  privacy: PrivacySignals,
): Promise<PersonalCandidates | null> {
  const { market } = context;
  const views = await deps.signals.recentViews(context, privacy);
  if (views === null) return null;
  if (showcase.config.source.kind === 'recently-viewed') {
    if (views.productIds.length === 0) return { groups: [] };
    const read = await deps.unitOfWork.run(
      market,
      async () =>
        ok(await deps.shelves.byProductIds(market, views.productIds, OFFERS_PER_VIEWED_PRODUCT)),
      { readOnly: true },
    );
    return read.ok ? { groups: groupsOf(views.productIds, read.value) } : null;
  }

  if (views.productIds.length === 0 && views.categoryIds.length === 0) return { groups: [] };
  const certified = await deps.signals.certifiedCategoryIds(context);
  // Without the list of certified categories no category is known to be safe: no signal.
  if (certified === null) return { groups: [] };
  const ranked = await deps.sources.bestSellingOfferIds(context, RANKED_DEPTH);
  if (ranked === null) return null;
  const read = await deps.unitOfWork.run(
    market,
    async () => {
      const viewed = await deps.shelves.byProductIds(
        market,
        views.productIds.slice(0, SIGNAL_PRODUCTS),
        1, // a product's categories are the same on each of its Offers
      );
      const documents = await deps.shelves.byOfferIds(market, ranked);
      const fill = await deps.shelves.browseAll(market, FILL_DEPTH);
      return ok({ viewed, documents, fill });
    },
    { readOnly: true },
  );
  if (!read.ok) return null;
  const signals = new Set<Id<'Category'>>();
  for (const categoryId of [
    ...views.categoryIds,
    ...read.value.viewed.flatMap((hit) => hit.categoryIds),
  ]) {
    if (!certified.has(categoryId)) signals.add(categoryId);
  }
  if (signals.size === 0) return { groups: [] };
  const byId = new Map(read.value.documents.map((hit) => [hit.offerId, hit] as const));
  const inSignal = (hit: OfferHit) => hit.categoryIds.some((id) => signals.has(id));
  const ordered = [
    ...ranked.flatMap((offerId) => {
      const hit = byId.get(offerId);
      return hit === undefined ? [] : [hit];
    }),
    ...read.value.fill,
  ].filter(inSignal);
  const seen = new Set<Id<'Offer'>>();
  const groups: OfferHit[][] = [];
  for (const hit of ordered) {
    if (seen.has(hit.offerId)) continue;
    seen.add(hit.offerId);
    groups.push([hit]);
  }
  return { groups };
}
