import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { LiveShowcase } from '../../../storefront';
import {
  parseShowcasesQuery,
  SHOWCASE_CACHE_MS,
  type ShowcasesRequest,
} from '../../domain/showcase-query';
import { isPersonalShowcaseSource, isRelatedShowcaseSource } from '../../../storefront';
import {
  personalShowcaseViewOf,
  showcaseViewOf,
  tileShowcaseViewOf,
  type ShowcaseView,
} from '../showcase-answer';
import type { ShowcaseDependencies } from '../showcase-dependencies';
import {
  buildProductShowcase,
  dedupeShowcases,
  type BuiltProductShowcase,
} from '../showcase-products';
import { buildTileShowcase, type BuiltTileShowcase } from '../showcase-tiles';
import type { ShelfFailure } from './list-bestsellers.use-case';

export interface ShowcasesPage {
  /** The API's clock when the answer was made: the buyer site counts special timers from it. */
  readonly now: Temporal.Instant;
  /** The Market's IANA time zone: the buyer site writes end dates in it. */
  readonly timeZone: string;
  /** The shown showcases, in the order asked; a hidden or not-live one is simply absent. */
  readonly showcases: readonly ShowcaseView[];
}

/** Whether the showcase's products depend on the page's category ("this page" source). */
const usesPage = (showcase: LiveShowcase): boolean =>
  showcase.config.source.kind === 'page-context' ||
  showcase.config.fallback?.source.kind === 'page-context';

/** Whether the showcase's products depend on the open product (a related source or fallback). */
const usesRelated = (showcase: LiveShowcase): boolean =>
  isRelatedShowcaseSource(showcase.config.source.kind) ||
  (showcase.config.fallback !== null &&
    isRelatedShowcaseSource(showcase.config.fallback.source.kind));

/**
 * `search.list-showcases`: the products of every showcase of one storefront page in one request
 * (design v5, section 8). Rule `anonymous`: no session, the request's Market. The request names
 * only showcase ids (at most 8, the page's order) and the page's category; each showcase's
 * source, filters, order and count come from its live version (storefront). A showcase that is
 * not live (draft, paused, archived, scheduled, ended, unknown, another Market's) or that shows
 * too few products is left out, all alike. Every product is re-checked with catalog and sellers;
 * prices are pricing's, was prices promotions' rule, ranks ordering's sales ranks (never filled
 * with unsold products), seals catalog's live badges.
 *
 * Each showcase's answer is kept in this instance's memory for at most 30 seconds, under its live
 * version and state counter (a publish or pause is a new key at once) and never past its nearest
 * special or window end; the page de-duplication runs after the cache, in the order asked, so a
 * cached answer does not depend on the page. A showcase whose source cannot be read is left out
 * and not cached; if storefront cannot answer, the whole request is `search.unavailable`.
 * Brand and category showcases answer tiles (catalog's active brands and live categories) with
 * no fallback and no de-duplication; they are cached the same way under the showcase part.
 *
 * With the buyer's `language`, the admin's own title, subtitle and fallback title come in it where
 * a translator's text is Reviewed (read fresh from storefront on every request, never cached
 * here), else in English; the names of category tiles come in it too, from catalog; an automatic title is worded by the buyer site from its own catalogue.
 */
export class ListShowcases extends UseCase<ShowcasesRequest, ShowcasesPage, ShelfFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'search.list-showcases',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShowcaseDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ShowcasesRequest,
  ): Promise<Result<ShowcasesPage, ShelfFailure>> {
    const query = parseShowcasesQuery(input);
    if (!query.ok) return query;
    const { showcaseIds, pageCategoryId, excludeProductId, language } = query.value;
    const live = await this.deps.definitions.live(context, showcaseIds, language);
    if (live === null) return err({ code: 'search.unavailable' });

    // A personal showcase is never built here: the public answer and its cache hold no buyer's
    // products (showcases phase 5). It answers its presentation; the buyer site fills it.
    const personal = (showcase: LiveShowcase) =>
      showcase.content === 'product' && isPersonalShowcaseSource(showcase.config.source.kind);
    const products = live.filter(
      (showcase) => showcase.content === 'product' && !personal(showcase),
    );
    const [built, tiles] = await Promise.all([
      Promise.all(
        products.map((showcase) =>
          this.productsOf(context, showcase, pageCategoryId, excludeProductId),
        ),
      ),
      Promise.all(live.map((showcase) => this.tilesOf(context, showcase, language))),
    ]);
    const deduped = dedupeShowcases(built);
    const viewOf = new Map<Id<'StorefrontShowcase'>, ShowcaseView>();
    products.forEach((showcase, index) => {
      const answer = deduped[index];
      if (answer === null || answer === undefined || answer.from === 'none') return;
      viewOf.set(
        showcase.id,
        showcaseViewOf(
          showcase.id,
          showcase.config,
          { ...answer, from: answer.from },
          showcase.translated,
        ),
      );
    });
    for (const showcase of live) {
      if (personal(showcase)) {
        viewOf.set(showcase.id, personalShowcaseViewOf(showcase.id, showcase.config));
      }
    }
    live.forEach((showcase, index) => {
      const answer = tiles[index];
      if (showcase.content === 'product' || answer === null || answer === undefined) return;
      if (answer.from === 'none') return;
      viewOf.set(
        showcase.id,
        tileShowcaseViewOf(
          showcase.id,
          showcase.content,
          showcase.config,
          answer,
          showcase.translated,
        ),
      );
    });
    const showcases = live.flatMap((showcase) => {
      const view = viewOf.get(showcase.id);
      return view === undefined ? [] : [view];
    });
    return ok({
      now: this.deps.clock.now(),
      timeZone: this.deps.policy.settings(context.market).timeZone,
      showcases,
    });
  }

  /** A brand or category showcase's tiles, from the cache or built now; null for products. */
  private async tilesOf(
    context: CallContext,
    showcase: LiveShowcase,
    language: string | null,
  ): Promise<BuiltTileShowcase | null> {
    if (showcase.content === 'product') return null;
    // Category names come in the buyer's language. The language is the caller's word, any code is
    // accepted, so those answers go to the small `page` part and evict no shared answer.
    const named =
      showcase.content === 'category' &&
      language !== this.deps.policy.settings(context.market).locale
        ? language
        : null;
    const part = named === null ? 'showcase' : 'page';
    const key = `${showcase.id}:${showcase.versionId}:${showcase.stateCounter}:${named ?? '*'}`;
    const started = this.deps.clock.now().epochMilliseconds;
    const cached = this.deps.cache.get<BuiltTileShowcase>(context.market, part, key, started);
    if (cached !== undefined) return cached;
    const built = await buildTileShowcase(this.deps, context, {
      content: showcase.content,
      config: showcase.config,
      items: showcase.items,
      language: named,
    });
    if (built === null) return null;
    const ends = [
      started + SHOWCASE_CACHE_MS,
      ...(showcase.endsAt === null ? [] : [showcase.endsAt.epochMilliseconds]),
    ];
    this.deps.cache.set(context.market, part, key, built, Math.min(...ends), started);
    return built;
  }

  /** One showcase's answer, from the cache or built now (and cached when it could be built). */
  private async productsOf(
    context: CallContext,
    showcase: LiveShowcase,
    pageCategoryId: Id<'Category'> | null,
    excludeProductId: Id<'Product'> | null,
  ): Promise<BuiltProductShowcase | null> {
    const started = this.deps.clock.now().epochMilliseconds;
    // A related source (related products design v2) is built for the open product: its answer is
    // kept under the product, in its own small part, with the product already left out.
    if (usesRelated(showcase)) {
      const key = `${showcase.id}:${showcase.versionId}:${showcase.stateCounter}:${excludeProductId ?? '-'}`;
      const cached = this.deps.cache.get<BuiltProductShowcase>(
        context.market,
        'related',
        key,
        started,
      );
      if (cached !== undefined) return cached;
      const built = await buildProductShowcase(this.deps, context, {
        config: showcase.config,
        items: showcase.items,
        pageCategoryId: usesPage(showcase) ? pageCategoryId : null,
        excludeProductId,
      });
      if (built === null) return null;
      // An empty answer is not kept (Mojtaba, PR 2057 review): any product id is accepted, so
      // asking with made-up products would otherwise push the real answers out of this part. An
      // unknown product is cheap to answer again (one Offer read, no candidate search).
      if (built.items.length === 0) return built;
      this.deps.cache.set(
        context.market,
        'related',
        key,
        built,
        Math.min(...endsOf(started, built, showcase)),
        started,
      );
      return built;
    }
    const part = usesPage(showcase) ? 'page' : 'showcase';
    const page = part === 'page' ? (pageCategoryId ?? '-') : '*';
    const key = `${showcase.id}:${showcase.versionId}:${showcase.stateCounter}:${page}`;
    const cached = this.deps.cache.get<BuiltProductShowcase>(context.market, part, key, started);
    // The cache holds the answer without a product left out (its key never names one), so a page
    // cannot fill it with its own variants. The open product is taken out of the cached answer;
    // when that would leave too few, the answer is built again without it (never cached), so the
    // fallback source still applies.
    if (cached !== undefined) {
      const without = withoutProduct(cached, excludeProductId);
      if (without !== null) return without;
    }
    const build = (exclude: Id<'Product'> | null) =>
      buildProductShowcase(this.deps, context, {
        config: showcase.config,
        items: showcase.items,
        pageCategoryId: usesPage(showcase) ? pageCategoryId : null,
        excludeProductId: exclude,
      });
    if (cached !== undefined) return build(excludeProductId);
    const built = await build(null);
    if (built === null) return null;
    this.deps.cache.set(
      context.market,
      part,
      key,
      built,
      Math.min(...endsOf(started, built, showcase)),
      started,
    );
    const without = withoutProduct(built, excludeProductId);
    return without ?? build(excludeProductId);
  }
}

/** When a cached answer ends: 30 seconds, its nearest special end, the showcase's window end. */
function endsOf(started: number, built: BuiltProductShowcase, showcase: LiveShowcase): number[] {
  return [
    started + SHOWCASE_CACHE_MS,
    ...(built.expiresAt === null ? [] : [built.expiresAt]),
    ...(showcase.endsAt === null ? [] : [showcase.endsAt.epochMilliseconds]),
  ];
}

/**
 * A built showcase without one product: the same answer when the product is not in it, its items
 * without the product (a ranked list counts again from 1) when enough remain, else null (the
 * caller builds it again without the product, so the fallback source can apply).
 */
function withoutProduct(
  built: BuiltProductShowcase,
  productId: Id<'Product'> | null,
): BuiltProductShowcase | null {
  if (productId === null || !built.items.some((item) => item.productId === productId)) return built;
  const items = built.items.filter((item) => item.productId !== productId);
  // A full row stays full (the answer keeps spare items for this); a row that was short stays
  // at or over its minimum. Otherwise it is built again without the product.
  const needed = built.items.length >= built.limit ? built.limit : built.minimum;
  if (built.from === 'none' || items.length < needed) return null;
  return {
    ...built,
    items: built.ranked ? items.map((item, index) => ({ ...item, rank: index + 1 })) : items,
  };
}

export type { ShowcaseView } from '../showcase-answer';
export type { ShowcaseProductItem } from '../showcase-products';
