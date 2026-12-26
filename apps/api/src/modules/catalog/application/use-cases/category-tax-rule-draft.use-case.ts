import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_CATEGORY_TAX_MANAGE } from '../../contracts/permissions';
import {
  sameTaxRule,
  taxRuleChanges,
  taxRuleOrParent,
  taxRuleValueOf,
} from '../../domain/category-tax-rule';
import {
  categoryIdOf,
  closedInput,
  editorAccountOf,
  invalid,
  versionOf,
} from '../categories/category-editor';
import { reasonOf } from '../categories/category-restructure';
import {
  liveCategory,
  readTaxTree,
  storeTaxDraft,
  type CategoryTaxDraftDependencies,
  type CategoryTaxFailure,
  type TaxDraftView,
  secondAdminMissing,
} from '../categories/category-tax-rules';

const KEYS = ['categoryId', 'treeVersion', 'choice', 'taxCategoryCode', 'reason'] as const;

/**
 * `platform-category.draft-tax-rule` (tax section PR 1.3; ADR-0073 decision 10.1): stores the tax
 * rule an admin chose for an active or hidden category, with its reason, and answers what it will
 * change. Nothing else is written: `platform-category.set-tax-rule` applies the draft with a
 * two-step code given for it. A choice the category already holds is `category.tax-rule-unchanged`;
 * a department has no parent to follow. Rule: the protected key `catalog.category-tax.manage`;
 * refused in an acting-as session.
 */
export class CategoryTaxRuleDraft extends UseCase<
  Record<string, unknown>,
  TaxDraftView,
  CategoryTaxFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.category-tax-rule-draft',
    rule: { kind: 'permissions', allOf: [CATALOG_CATEGORY_TAX_MANAGE.key] },
  };

  readonly #logger = new Logger('CategoryTaxRuleDraft');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CategoryTaxDraftDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<TaxDraftView, CategoryTaxFailure>> {
    const accountId = editorAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, KEYS);
    if (!body.ok) return body;
    const id = categoryIdOf(body.value['categoryId']);
    if (!id.ok) return id;
    const treeVersion = versionOf(body.value['treeVersion'], 'treeVersion');
    if (!treeVersion.ok) return treeVersion;
    const reason = reasonOf(body.value['reason']);
    if (!reason.ok) return reason;
    const { market } = context;
    const { deps } = this;
    const offered = deps.policy.taxCategoryCodes(market);
    const value = taxRuleValueOf(body.value['choice'], body.value['taxCategoryCode'], offered);
    if (!value.ok) return value;
    if (await secondAdminMissing(deps, context, accountId)) {
      return err({ code: 'tax.second-admin-no-step' });
    }
    try {
      return await deps.unitOfWork.run<TaxDraftView, CategoryTaxFailure>(market, async () => {
        const stored = await deps.categories.treeVersion(market);
        if (stored.version !== treeVersion.value) return err({ code: 'conflict.stale' } as const);
        const tree = await readTaxTree(deps, market);
        if (tree === null) return err({ code: 'access.unavailable' } as const);
        const category = liveCategory(tree.nodes, id.value);
        if (!category.ok) return category;
        if (value.value.choice === 'parent' && category.value.parentId === null) {
          return invalid('choice', 'no-parent');
        }
        if (sameTaxRule(taxRuleOrParent(tree.rules.get(id.value)), value.value)) {
          return err({ code: 'category.tax-rule-unchanged' } as const);
        }
        const changes = taxRuleChanges(tree.nodes, tree.rules, offered, id.value, value.value);
        return ok(
          await storeTaxDraft(
            deps,
            market,
            {
              id: deps.ids.next<'CategoryTaxDraft'>(),
              kind: 'rule',
              categoryId: id.value,
              value: value.value,
              reason: reason.value,
              treeVersion: stored.version,
              accountId,
              createdAt: deps.clock.now(),
            },
            tree.nodes,
            changes,
          ),
        );
      });
    } catch (error) {
      this.#logger.error({
        msg: 'catalog.category-tax-rule-draft-failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
  }
}
