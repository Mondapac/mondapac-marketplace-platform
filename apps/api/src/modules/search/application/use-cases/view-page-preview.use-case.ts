import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  isPersonalShowcaseSource,
  type LiveShowcase,
  type PagePreviewPage,
  type PagePreviewShowcaseNote,
  type PagePreviewSliderNote,
} from '../../../storefront';
import type { PagePreviews } from '../ports/page-previews';
import {
  personalShowcaseViewOf,
  showcaseViewOf,
  tileShowcaseViewOf,
  type ShowcaseView,
} from '../showcase-answer';
import type { ShowcaseDependencies } from '../showcase-dependencies';
import { buildProductShowcase, dedupeShowcases } from '../showcase-products';
import { buildTileShowcase } from '../showcase-tiles';
import type { ShowcasesPage } from './list-showcases.use-case';

export interface PagePreviewDependencies extends ShowcaseDependencies {
  readonly previews: PagePreviews;
}

/** What the buyer site draws in an admin's Preview window. */
export interface PagePreviewAnswer {
  readonly version: 'draft' | 'published' | 'earlier';
  /** The page version in the public page answer's shape. */
  readonly page: PagePreviewPage;
  /** The page's showcases, built as the buyer read builds them (never cached). */
  readonly showcases: ShowcasesPage;
  /** The page's showcases buyers do not see now (drafts drawn here, the rest not). */
  readonly notes: readonly PagePreviewShowcaseNote[];
  /** The page's sliders buyers do not see now (drafts drawn here, the rest not). */
  readonly sliderNotes: readonly PagePreviewSliderNote[];
}

export type PagePreviewFailure =
  { readonly code: 'search.preview-invalid' } | { readonly code: 'search.unavailable' };

/**
 * `search.view-page-preview`: the buyer site's server spends a page preview link (storefront's
 * one-time token) and gets everything it needs to draw that page version: the layout, and its
 * showcases built exactly like `GET search/showcases` builds them (same sources, re-checks,
 * prices, fallback, ranks and page de-duplication), but never cached, and with a never-published
 * draft showcase built from its draft. Rule `anonymous`: the token is the credential. A personal
 * showcase answers its look only, as on the public read.
 */
export class ViewPagePreview extends UseCase<
  { readonly token?: unknown },
  PagePreviewAnswer,
  PagePreviewFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'search.view-page-preview',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PagePreviewDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly token?: unknown },
  ): Promise<Result<PagePreviewAnswer, PagePreviewFailure>> {
    const read = await this.deps.previews.redeem(context, input?.token);
    if (read === null) return err({ code: 'search.unavailable' });
    if (read === 'invalid') return err({ code: 'search.preview-invalid' });
    return ok({
      version: read.version,
      page: read.page,
      showcases: {
        now: this.deps.clock.now(),
        timeZone: this.deps.policy.settings(context.market).timeZone,
        showcases: await this.viewsOf(context, read.showcases),
      },
      notes: read.notes,
      sliderNotes: read.sliderNotes,
    });
  }

  /** The views of the page's showcases in page order; one that shows nothing is left out. */
  private async viewsOf(
    context: CallContext,
    showcases: readonly LiveShowcase[],
  ): Promise<ShowcaseView[]> {
    const personal = (showcase: LiveShowcase) =>
      showcase.content === 'product' && isPersonalShowcaseSource(showcase.config.source.kind);
    const products = showcases.filter(
      (showcase) => showcase.content === 'product' && !personal(showcase),
    );
    const [built, tiles] = await Promise.all([
      Promise.all(
        products.map((showcase) =>
          buildProductShowcase(this.deps, context, {
            config: showcase.config,
            items: showcase.items,
            pageCategoryId: null,
            excludeProductId: null,
          }),
        ),
      ),
      Promise.all(
        showcases.map((showcase) =>
          showcase.content === 'product'
            ? Promise.resolve(null)
            : buildTileShowcase(this.deps, context, {
                content: showcase.content,
                config: showcase.config,
                items: showcase.items,
              }),
        ),
      ),
    ]);
    const deduped = dedupeShowcases(built);
    const viewOf = new Map<Id<'StorefrontShowcase'>, ShowcaseView>();
    products.forEach((showcase, index) => {
      const answer = deduped[index];
      if (answer === null || answer === undefined || answer.from === 'none') return;
      viewOf.set(
        showcase.id,
        showcaseViewOf(showcase.id, showcase.config, { ...answer, from: answer.from }, null),
      );
    });
    showcases.forEach((showcase, index) => {
      if (personal(showcase)) {
        viewOf.set(showcase.id, personalShowcaseViewOf(showcase.id, showcase.config));
        return;
      }
      const answer = tiles[index];
      if (showcase.content === 'product' || answer === null || answer === undefined) return;
      if (answer.from === 'none') return;
      viewOf.set(
        showcase.id,
        tileShowcaseViewOf(showcase.id, showcase.content, showcase.config, answer, null),
      );
    });
    return showcases.flatMap((showcase) => {
      const view = viewOf.get(showcase.id);
      return view === undefined ? [] : [view];
    });
  }
}
