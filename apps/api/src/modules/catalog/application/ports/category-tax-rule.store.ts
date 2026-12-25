import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CategoryTaxRule, TaxRuleValue } from '../../domain/category-tax-rule';

/** One version of a category's tax rule (`catalog.category_tax_rule_revisions`). */
export interface CategoryTaxRuleRevision extends TaxRuleValue {
  readonly version: number;
  readonly reason: string;
  readonly authorAccountId: Id<'Account'>;
  readonly createdAt: Temporal.Instant;
}

interface TaxDraftBase {
  readonly id: Id<'CategoryTaxDraft'>;
  readonly categoryId: Id<'Category'>;
  /** The tree version the admin saw; the draft is void once the tree has another. */
  readonly treeVersion: number;
  readonly accountId: Id<'Account'>;
  readonly createdAt: Temporal.Instant;
}

/** What a two-step code will cover: a new rule, or a move that changes inherited tax. */
export type CategoryTaxDraft =
  | (TaxDraftBase & {
      readonly kind: 'rule';
      readonly value: TaxRuleValue;
      readonly reason: string;
    })
  | (TaxDraftBase & { readonly kind: 'move'; readonly parentId: Id<'Category'> | null });

/** Published products of some categories that carry one tax category. */
export interface ProductsByTaxCategory {
  readonly taxCategoryCode: string;
  readonly products: number;
}

/**
 * The store of category tax rules (ADR-0073 decision 8; tax section PR 1.3). Every method runs in
 * the open unit of the use case, through the Market-scoped client.
 */
export interface CategoryTaxRuleStore {
  /** Every rule of the Market (at most one per category). */
  all(market: MarketContext): Promise<readonly CategoryTaxRule[]>;

  /**
   * Writes the next version of a category's rule and its insert-only revision. `expectedVersion`
   * is the version read in this unit, 0 for none; another one stored is a `StaleAggregateError`.
   */
  save(
    market: MarketContext,
    rule: {
      readonly categoryId: Id<'Category'>;
      readonly value: TaxRuleValue;
      readonly expectedVersion: number;
      readonly reason: string;
      readonly accountId: Id<'Account'>;
      readonly now: Temporal.Instant;
    },
  ): Promise<void>;

  /** Up to `limit` versions older than `below` (all when null), newest first. */
  revisions(
    market: MarketContext,
    categoryId: Id<'Category'>,
    below: number | null,
    limit: number,
  ): Promise<readonly CategoryTaxRuleRevision[]>;

  /**
   * The published products whose primary category is one of these, counted by the tax category of
   * their published revision. A tax category no product carries is absent.
   */
  productsByTaxCategory(
    market: MarketContext,
    categoryIds: readonly Id<'Category'>[],
  ): Promise<readonly ProductsByTaxCategory[]>;

  /**
   * Stores a draft. Drafts created before `expired`, and the account's earlier drafts of the same
   * kind for the same category, are deleted first.
   */
  addDraft(
    market: MarketContext,
    draft: CategoryTaxDraft,
    expired: Temporal.Instant,
  ): Promise<void>;

  /** The account's own draft, or null: unknown, another account's or another Market's. */
  draft(
    market: MarketContext,
    id: Id<'CategoryTaxDraft'>,
    accountId: Id<'Account'>,
  ): Promise<CategoryTaxDraft | null>;

  deleteDraft(market: MarketContext, id: Id<'CategoryTaxDraft'>): Promise<void>;
}

export const CATEGORY_TAX_RULE_STORE = Symbol('CATEGORY_TAX_RULE_STORE');
