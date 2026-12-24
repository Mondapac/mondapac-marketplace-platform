import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { MAX_TREE_NODES } from '../../domain/category-tree';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { PublicCategoryReader } from '../ports/public-category.reader';

export interface CategoryKeywordsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly publicCategories: PublicCategoryReader;
  readonly policy: CatalogMarketPolicy;
}

export type CategoryKeywordMap = ReadonlyMap<Id<'Category'>, readonly string[]>;

/**
 * `catalog.category-keywords` (panel-site links PR 5): the search keywords the admin set on each
 * active category (published revision), every language, the Market's default language first and
 * each word once. Rule `system`: search's event handlers and rebuild only. Keywords are index
 * words, never shown: no public answer carries them, so no anonymous twin exists.
 */
export class CategoryKeywordsQuery extends UseCase<
  Record<string, never>,
  CategoryKeywordMap,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.category-keywords',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CategoryKeywordsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<CategoryKeywordMap, never>> {
    const { market } = context;
    const first = this.deps.policy.locales(market).default;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.publicCategories.keywords(market, MAX_TREE_NODES + 1)),
      { readOnly: true },
    );
    if (!read.ok) return read;
    return ok(
      new Map(
        [...read.value].map(([id, texts]) => {
          const ordered = [
            ...texts.filter((text) => text.locale === first),
            ...texts.filter((text) => text.locale !== first),
          ];
          return [id, [...new Set(ordered.flatMap((text) => text.keywords))]] as const;
        }),
      ),
    );
  }
}
