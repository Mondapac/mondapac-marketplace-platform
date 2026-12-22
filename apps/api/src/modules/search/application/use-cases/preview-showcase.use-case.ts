import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  isPersonalShowcaseSource,
  parseShowcaseConfig,
  parseShowcaseItems,
  SHOWCASE_CONTENTS,
  STOREFRONT_SHOWCASE_EDIT,
  type ShowcaseContent,
} from '../../../storefront';
import type { SearchValidationFailed } from '../../domain/search-query';
import type { ShowcaseView } from '../showcase-answer';
import { personalShowcaseViewOf, showcaseViewOf, tileShowcaseViewOf } from '../showcase-answer';
import type { ShowcaseDependencies } from '../showcase-dependencies';
import { buildProductShowcase, dedupeShowcases } from '../showcase-products';
import { buildTileShowcase } from '../showcase-tiles';
import type { ShelfFailure } from './list-bestsellers.use-case';

/** What the admin's preview modal sends: the unsaved draft and, optionally, a page category. */
export interface ShowcasePreviewRequest {
  readonly content?: unknown;
  readonly config?: unknown;
  readonly chosen?: unknown;
  readonly pinned?: unknown;
  readonly excluded?: unknown;
  readonly category?: unknown;
  /** The product to imagine open on a product page (the sources related to it); a product id. */
  readonly product?: unknown;
}

export interface ShowcasePreview {
  /**
   * `none`: buyers would see nothing (too few products, and no fallback that has enough).
   * `personal`: a personal source, filled for each consenting buyer; the preview shows the look
   * with no products (never the admin's own views).
   */
  readonly from: 'source' | 'fallback' | 'none' | 'personal';
  /** Null when `from` is `none`. */
  readonly showcase: ShowcaseView | null;
}

/** The id the preview's answer carries: a preview is of no saved showcase. */
const PREVIEW_ID = '00000000-0000-7000-8000-000000000000' as Id<'StorefrontShowcase'>;

/**
 * `search.preview-showcase`: what buyers would see of an unsaved showcase draft (the admin's
 * Preview modal, design v5 section 3). Needs `storefront.showcase.edit`. The draft is checked by
 * the same closed schema a save uses (storefront's), then built exactly like the buyer read (same
 * sources, re-checks, prices, fallback and ranks) but never cached and never de-duplicated
 * against other showcases. Brand and category content are answered by PR 3b.
 */
export class PreviewShowcase extends UseCase<
  ShowcasePreviewRequest,
  ShowcasePreview,
  ShelfFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'search.preview-showcase',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SHOWCASE_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShowcaseDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ShowcasePreviewRequest,
  ): Promise<Result<ShowcasePreview, ShelfFailure>> {
    const invalid = (fields: SearchValidationFailed['fields']) =>
      err({ code: 'validation.failed', fields: fields.slice(0, 20) } as const);
    const asked = input?.content;
    if (typeof asked !== 'string' || !(SHOWCASE_CONTENTS as readonly string[]).includes(asked)) {
      return invalid([{ path: 'content', code: 'value' }]);
    }
    const content = asked as ShowcaseContent;
    let pageCategoryId: Id<'Category'> | null = null;
    if (input.category !== undefined && input.category !== null) {
      const parsed =
        typeof input.category === 'string' ? parseId<'Category'>(input.category) : null;
      if (parsed === null || !parsed.ok) return invalid([{ path: 'category', code: 'format' }]);
      pageCategoryId = parsed.value;
    }
    let openProductId: Id<'Product'> | null = null;
    if (input.product !== undefined && input.product !== null) {
      const parsed = typeof input.product === 'string' ? parseId<'Product'>(input.product) : null;
      if (parsed === null || !parsed.ok) return invalid([{ path: 'product', code: 'format' }]);
      openProductId = parsed.value;
    }
    const config = parseShowcaseConfig(content, input.config);
    if (!config.ok) return invalid(config.problems);
    const items = parseShowcaseItems(content, config.value, input);
    if (!items.ok) return invalid(items.problems);

    if (content !== 'product') {
      const tiles = await buildTileShowcase(this.deps, context, {
        content: content,
        config: config.value,
        items: items.value,
      });
      if (tiles === null) return err({ code: 'search.unavailable' });
      if (tiles.from === 'none') return ok({ from: 'none', showcase: null });
      return ok({
        from: 'source',
        showcase: tileShowcaseViewOf(PREVIEW_ID, content, config.value, tiles),
      });
    }
    if (isPersonalShowcaseSource(config.value.source.kind)) {
      return ok({ from: 'personal', showcase: personalShowcaseViewOf(PREVIEW_ID, config.value) });
    }
    const built = await buildProductShowcase(this.deps, context, {
      config: config.value,
      items: items.value,
      pageCategoryId,
      excludeProductId: openProductId,
    });
    if (built === null) return err({ code: 'search.unavailable' });
    const [one] = dedupeShowcases([built]);
    if (one === null || one === undefined || one.from === 'none') {
      return ok({ from: 'none', showcase: null });
    }
    return ok({
      from: one.from,
      showcase: showcaseViewOf(PREVIEW_ID, config.value, { ...one, from: one.from }),
    });
  }
}
