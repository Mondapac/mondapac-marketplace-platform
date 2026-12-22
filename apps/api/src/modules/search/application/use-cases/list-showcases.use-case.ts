import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { LiveShowcase } from '../../../storefront';
import {
  parseShowcasesQuery,
  SHOWCASE_CACHE_MS,
  type ShowcasesRequest,
} from '../../domain/showcase-query';
import { showcaseViewOf, type ShowcaseView } from '../showcase-answer';
import type { ShowcaseDependencies } from '../showcase-dependencies';
import {
  buildProductShowcase,
  dedupeShowcases,
  type BuiltProductShowcase,
} from '../showcase-products';
import type { ShelfFailure } from './list-bestsellers.use-case';

export interface ShowcasesPage {
  /** The shown showcases, in the order asked; a hidden or not-live one is simply absent. */
  readonly showcases: readonly ShowcaseView[];
}

/** Whether the showcase's products depend on the page's category ("this page" source). */
const usesPage = (showcase: LiveShowcase): boolean =>
  showcase.config.source.kind === 'page-context' ||
  showcase.config.fallback?.source.kind === 'page-context';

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
 * Brand and category showcases are not answered yet (showcases phase 1, PR 3b).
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
    const { showcaseIds, pageCategoryId } = query.value;
    const live = await this.deps.definitions.live(context, showcaseIds);
    if (live === null) return err({ code: 'search.unavailable' });

    const products = live.filter((showcase) => showcase.content === 'product');
    const built = await Promise.all(
      products.map((showcase) => this.productsOf(context, showcase, pageCategoryId)),
    );
    const deduped = dedupeShowcases(built);
    const showcases = products.flatMap((showcase, index) => {
      const answer = deduped[index];
      if (answer === null || answer === undefined || answer.from === 'none') return [];
      return [
        showcaseViewOf(showcase.id, showcase.config, {
          ...answer,
          from: answer.from,
        }),
      ];
    });
    return ok({ showcases });
  }

  /** One showcase's answer, from the cache or built now (and cached when it could be built). */
  private async productsOf(
    context: CallContext,
    showcase: LiveShowcase,
    pageCategoryId: Id<'Category'> | null,
  ): Promise<BuiltProductShowcase | null> {
    const part = usesPage(showcase) ? 'page' : 'showcase';
    const page = part === 'page' ? (pageCategoryId ?? '-') : '*';
    const key = `${showcase.id}:${showcase.versionId}:${showcase.stateCounter}:${page}`;
    const started = this.deps.clock.now().epochMilliseconds;
    const cached = this.deps.cache.get<BuiltProductShowcase>(context.market, part, key, started);
    if (cached !== undefined) return cached;
    const built = await buildProductShowcase(this.deps, context, {
      config: showcase.config,
      items: showcase.items,
      pageCategoryId: usesPage(showcase) ? pageCategoryId : null,
    });
    if (built === null) return null;
    const ends = [
      started + SHOWCASE_CACHE_MS,
      ...(built.expiresAt === null ? [] : [built.expiresAt]),
      ...(showcase.endsAt === null ? [] : [showcase.endsAt.epochMilliseconds]),
    ];
    this.deps.cache.set(context.market, part, key, built, Math.min(...ends), started);
    return built;
  }
}

export type { ShowcaseView } from '../showcase-answer';
export type { ShowcaseProductItem } from '../showcase-products';
