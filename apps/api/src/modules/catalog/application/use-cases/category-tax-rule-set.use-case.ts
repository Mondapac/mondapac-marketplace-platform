import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import { CATALOG_CATEGORY_TAX_MANAGE } from '../../contracts/permissions';
import { PlatformCategoryTaxRuleChangedAudit } from '../../domain/audit';
import { taxRuleChanges, taxRuleOrParent } from '../../domain/category-tax-rule';
import { categoryIdOf, closedInput, editorAccountOf } from '../categories/category-editor';
import {
  liveCategory,
  openTaxDraft,
  readTaxTree,
  spendTaxDraft,
  taxDraftIdOf,
  taxRuleView,
  type CategoryTaxFailure,
  type CategoryTaxRuleView,
  type CategoryTaxWriteDependencies,
  secondAdminMissing,
} from '../categories/category-tax-rules';

/**
 * `platform-category.set-tax-rule` (tax section PR 1.3; ADR-0073 decisions 8 and 10.1): applies the
 * admin's own draft. One unit: the draft is read, the tree version it was made on is checked and
 * raised (the row lock that serialises tree writers; another change since is `conflict.stale`), the
 * rule gets its next version and its insert-only revision, the two-step code given for exactly this
 * draft is spent, and `catalog.platform-category.tax-rule-changed` is recorded. No product, no
 * category version and no event: the rule is only what a new product starts with. Rule: the
 * protected key `catalog.category-tax.manage`; refused in an acting-as session.
 */
export class CategoryTaxRuleSet extends UseCase<
  Record<string, unknown>,
  CategoryTaxRuleView,
  CategoryTaxFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.category-tax-rule-set',
    rule: { kind: 'permissions', allOf: [CATALOG_CATEGORY_TAX_MANAGE.key] },
  };

  readonly #logger = new Logger('CategoryTaxRuleSet');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CategoryTaxWriteDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<CategoryTaxRuleView, CategoryTaxFailure>> {
    const accountId = editorAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['categoryId', 'draftId']);
    if (!body.ok) return body;
    const id = categoryIdOf(body.value['categoryId']);
    if (!id.ok) return id;
    const draftId = taxDraftIdOf(body.value['draftId']);
    if (!draftId.ok) return draftId;
    if (await secondAdminMissing(this.deps, context, accountId)) {
      return err({ code: 'tax.second-admin-no-step' });
    }
    try {
      return await this.#set(context, accountId, id.value, draftId.value);
    } catch (error) {
      if (error instanceof StaleAggregateError) return err({ code: 'conflict.stale' });
      this.#logger.error({
        msg: 'catalog.category-tax-rule-set-failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
  }

  #set(
    context: CallContext,
    accountId: Id<'Account'>,
    categoryId: Id<'Category'>,
    draftId: Id<'CategoryTaxDraft'>,
  ): Promise<Result<CategoryTaxRuleView, CategoryTaxFailure>> {
    const { market } = context;
    const { deps } = this;
    return deps.unitOfWork.run<CategoryTaxRuleView, CategoryTaxFailure>(market, async () => {
      const draft = await openTaxDraft(deps, market, {
        id: draftId,
        kind: 'rule',
        categoryId,
        accountId,
      });
      if (draft === null) return err({ code: 'category.tax-draft-not-found' } as const);
      const stored = await deps.categories.treeVersion(market);
      if (stored.version !== draft.treeVersion) return err({ code: 'conflict.stale' } as const);
      await deps.categories.bumpTreeVersion(market, stored.version);
      const tree = await readTaxTree(deps, market);
      if (tree === null) return err({ code: 'access.unavailable' } as const);
      const category = liveCategory(tree.nodes, categoryId);
      if (!category.ok) return category;
      const offered = deps.policy.taxCategoryCodes(market);
      const { value } = draft;
      // The Market's list can lose a code between the draft and the change (a release).
      if (value.taxCategoryCode !== null && !offered.includes(value.taxCategoryCode)) {
        return err({ code: 'category.tax-draft-not-found' } as const);
      }
      const before = tree.rules.get(categoryId);
      const version = before?.version ?? 0;
      await deps.taxRules.save(market, {
        categoryId,
        value,
        expectedVersion: version,
        reason: draft.reason,
        accountId,
        now: deps.clock.now(),
      });
      const spent = await spendTaxDraft(deps, context, draft);
      if (!spent.ok) return spent;
      await deps.audit.record(
        context,
        PlatformCategoryTaxRuleChangedAudit.entry(categoryId, {
          before: { choice: taxRuleOrParent(before).choice, version },
          after: {
            choice: value.choice,
            version: version + 1,
            categoriesChanged: taxRuleChanges(tree.nodes, tree.rules, offered, categoryId, value)
              .length,
            reasonGiven: true,
            draftId: draft.id,
            treeVersion: draft.treeVersion,
            stepUpSessionId: spent.value.sessionId,
            stepUpVerifiedAt: spent.value.verifiedAt,
          },
        }),
      );
      const rules = new Map(tree.rules).set(categoryId, {
        categoryId,
        ...value,
        version: version + 1,
      });
      return ok(
        await taxRuleView(
          deps,
          market,
          { nodes: tree.nodes, rules },
          stored.version + 1,
          category.value,
        ),
      );
    });
  }
}
