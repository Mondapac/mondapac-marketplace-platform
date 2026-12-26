import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { ChangeActorSource } from '../../../../platform/audit/change-trail';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_CATEGORY_TREE_VIEW } from '../../contracts/permissions';
import type { TaxRuleChoice } from '../../domain/category-tax-rule';
import { categoryIdOf, closedInput } from '../categories/category-admin-views';
import type { CategoryTaxDependencies, CategoryTaxFailure } from '../categories/category-tax-rules';
import {
  afterOf,
  authorsOf,
  isAdmin,
  limitOf,
  type RevisionAuthor,
} from '../history/revision-history-read';

export interface TaxRuleHistoryItem {
  readonly version: number;
  readonly choice: TaxRuleChoice;
  readonly taxCategoryCode: string | null;
  readonly reason: string;
  readonly at: string;
  readonly by: RevisionAuthor;
}

export interface CategoryTaxRuleHistoryView {
  /** Newest first. */
  readonly items: readonly TaxRuleHistoryItem[];
  /** The `after` of the next page (a version), or null on the last page. */
  readonly next: number | null;
}

const PAGE_DEFAULT = 10;
const PAGE_MAX = 50;

/**
 * `platform-category.tax-rule-history` (tax section PR 1.3): the versions of a category's tax rule,
 * newest first, each with its value, reason, author and time. Keyset paged by `after`, a version.
 * A category that never had a rule, or is not in the Market, answers none. Rule: the key
 * `catalog.category-tree.view` and the admin population.
 */
export class CategoryTaxRuleHistory extends UseCase<
  Record<string, unknown>,
  CategoryTaxRuleHistoryView,
  CategoryTaxFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.category-tax-rule-history',
    rule: { kind: 'permissions', allOf: [CATALOG_CATEGORY_TREE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<CategoryTaxDependencies, 'unitOfWork' | 'taxRules'> & {
      readonly actors: ChangeActorSource;
    },
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<CategoryTaxRuleHistoryView, CategoryTaxFailure>> {
    if (!isAdmin(context)) return err({ code: 'access.denied' });
    const body = closedInput(input, ['categoryId', 'after', 'limit']);
    if (!body.ok) return body;
    const id = categoryIdOf(body.value['categoryId']);
    if (!id.ok) return id;
    const limit = limitOf(body.value['limit'], PAGE_DEFAULT, PAGE_MAX);
    if (!limit.ok) return limit;
    const after = afterOf(body.value['after']);
    if (!after.ok) return after;
    const { deps } = this;
    const { market } = context;
    const read = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.taxRules.revisions(market, id.value, after.value, limit.value + 1)),
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    const page = read.value.slice(0, limit.value).map((revision) => ({
      ...revision,
      revisionNo: revision.version,
      authorKind: 'admin',
    }));
    // Names come from identity, with no unit open.
    const by = await authorsOf(deps.actors, context, page);
    if (!by.ok) return by;
    return ok({
      items: page.map((revision) => ({
        version: revision.version,
        choice: revision.choice,
        taxCategoryCode: revision.taxCategoryCode,
        reason: revision.reason,
        at: revision.createdAt.toString(),
        by: by.value(revision),
      })),
      next: read.value.length > limit.value ? page[page.length - 1]!.version : null,
    });
  }
}
