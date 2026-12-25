import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  CategoryTaxDraft,
  CategoryTaxRuleRevision,
  CategoryTaxRuleStore,
} from '../../src/modules/catalog/application/ports/category-tax-rule.store';
import type { CategoryTaxRule } from '../../src/modules/catalog/domain/category-tax-rule';
import type { StepUpProofConsumer } from '../../src/platform/authz';
import { StaleAggregateError } from '../../src/platform/unit-of-work/errors';

// In-memory ports of the category tax rule (tax section PR 1.3). The SQL store is proved in
// test/db/catalog-category-tax-rules.db-spec.ts.

/** The rules, versions and drafts of one Market, with the version rule of the SQL store. */
export class MemoryCategoryTaxRuleStore implements CategoryTaxRuleStore {
  rules = new Map<string, CategoryTaxRule>();
  revisionRows: (CategoryTaxRuleRevision & { readonly categoryId: string })[] = [];
  drafts = new Map<string, CategoryTaxDraft>();
  /** Published products per primary category id, by the tax category they carry. */
  readonly products = new Map<string, Readonly<Record<string, number>>>();

  constructor(private readonly marketId?: string) {}

  private here(market: MarketContext): boolean {
    return this.marketId === undefined || market.marketId === this.marketId;
  }

  /** What a unit that fails goes back to. */
  snapshot(): () => void {
    const rules = new Map(this.rules);
    const revisions = [...this.revisionRows];
    const drafts = new Map(this.drafts);
    return () => {
      this.rules = new Map(rules);
      this.revisionRows = [...revisions];
      this.drafts = new Map(drafts);
    };
  }

  /** Puts a rule in place without a revision; a null code is "the seller must choose". */
  put(categoryId: Id<'Category'>, taxCategoryCode: string | null): void {
    this.rules.set(categoryId, {
      categoryId,
      choice: taxCategoryCode === null ? 'seller-chooses' : 'tax-category',
      taxCategoryCode,
      version: 1,
    });
  }

  all(market: MarketContext) {
    return Promise.resolve(this.here(market) ? [...this.rules.values()] : []);
  }

  save(_m: MarketContext, rule: Parameters<CategoryTaxRuleStore['save']>[1]) {
    const { categoryId, value, expectedVersion } = rule;
    if ((this.rules.get(categoryId)?.version ?? 0) !== expectedVersion) {
      return Promise.reject(new StaleAggregateError('category-tax-rule', categoryId));
    }
    const next = { categoryId, ...value, version: expectedVersion + 1 };
    this.rules.set(categoryId, next);
    this.revisionRows.push({
      ...next,
      reason: rule.reason,
      authorAccountId: rule.accountId,
      createdAt: rule.now,
    });
    return Promise.resolve();
  }

  revisions(
    market: MarketContext,
    categoryId: Id<'Category'>,
    below: number | null,
    limit: number,
  ) {
    const found = this.revisionRows
      .filter((row) => row.categoryId === categoryId && (below === null || row.version < below))
      .sort((a, b) => b.version - a.version);
    return Promise.resolve(this.here(market) ? found.slice(0, limit) : []);
  }

  productsByTaxCategory(_m: MarketContext, categoryIds: readonly Id<'Category'>[]) {
    const totals = new Map<string, number>();
    for (const id of categoryIds) {
      for (const [code, products] of Object.entries(this.products.get(id) ?? {})) {
        totals.set(code, (totals.get(code) ?? 0) + products);
      }
    }
    return Promise.resolve(
      [...totals].map(([taxCategoryCode, products]) => ({ taxCategoryCode, products })),
    );
  }

  addDraft(_m: MarketContext, draft: CategoryTaxDraft, expired: Temporal.Instant) {
    for (const [id, held] of this.drafts) {
      const same =
        held.accountId === draft.accountId &&
        held.categoryId === draft.categoryId &&
        held.kind === draft.kind;
      if (same || Temporal.Instant.compare(held.createdAt, expired) < 0) this.drafts.delete(id);
    }
    this.drafts.set(draft.id, draft);
    return Promise.resolve();
  }

  draft(market: MarketContext, id: Id<'CategoryTaxDraft'>, accountId: Id<'Account'>) {
    const held = this.drafts.get(id);
    return Promise.resolve(
      this.here(market) && held !== undefined && held.accountId === accountId ? held : null,
    );
  }

  deleteDraft(_m: MarketContext, id: Id<'CategoryTaxDraft'>) {
    this.drafts.delete(id);
    return Promise.resolve();
  }
}

export const PROOF_SESSION = '01990000-0000-7000-8000-0000000000f1' as Id<'Session'>;
export const PROOF_AT = Temporal.Instant.from('2026-12-26T00:00:00Z');

/** Holds the subjects a two-step code was given for; each is spent once. */
export class MemoryStepUp implements StepUpProofConsumer {
  readonly proofs = new Set<string>();
  readonly asked: { readonly actionKey: string; readonly subject: string | undefined }[] = [];

  consume: StepUpProofConsumer['consume'] = (_context, actionKey, subject) => {
    this.asked.push({ actionKey, subject });
    return Promise.resolve(
      subject !== undefined && this.proofs.delete(subject)
        ? ok({ sessionId: PROOF_SESSION, verifiedAt: PROOF_AT })
        : err({ code: 'second-factor.required', actionKey } as const),
    );
  };
}
