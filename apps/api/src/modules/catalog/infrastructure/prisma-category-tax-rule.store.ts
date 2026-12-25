import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type {
  CategoryTaxDraft,
  CategoryTaxRuleRevision,
  CategoryTaxRuleStore,
  ProductsByTaxCategory,
} from '../application/ports/category-tax-rule.store';
import type { CategoryTaxRule, TaxRuleChoice } from '../domain/category-tax-rule';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/**
 * {@link CategoryTaxRuleStore} on `catalog.category_tax_rules`, `category_tax_rule_revisions` and
 * `category_tax_drafts` (migration `20261225185998_catalog_category_tax_rules`). Every statement
 * goes through `PrismaService.tx(market)` with `marketId` at the top level of `where`.
 */
export class PrismaCategoryTaxRuleStore implements CategoryTaxRuleStore {
  constructor(private readonly prisma: PrismaService) {}

  async all(market: MarketContext): Promise<readonly CategoryTaxRule[]> {
    const rows = await this.prisma.tx(market).catalogCategoryTaxRule.findMany({
      where: { marketId: market.marketId },
      select: { categoryId: true, choice: true, taxCategoryCode: true, version: true },
    });
    return rows.map((row) => ({
      categoryId: row.categoryId as Id<'Category'>,
      choice: row.choice as TaxRuleChoice,
      taxCategoryCode: row.taxCategoryCode,
      version: row.version,
    }));
  }

  async save(
    market: MarketContext,
    rule: Parameters<CategoryTaxRuleStore['save']>[1],
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const { marketId, tenantId } = market;
    const { categoryId, value, expectedVersion, accountId } = rule;
    const version = expectedVersion + 1;
    const now = toDate(rule.now);
    const fields = { choice: value.choice, taxCategoryCode: value.taxCategoryCode, version };
    const written =
      expectedVersion === 0
        ? await tx.catalogCategoryTaxRule.createMany({
            data: [
              {
                marketId,
                tenantId,
                categoryId,
                ...fields,
                createdBy: accountId,
                createdAt: now,
                updatedBy: accountId,
                updatedAt: now,
              },
            ],
            skipDuplicates: true,
          })
        : await tx.catalogCategoryTaxRule.updateMany({
            where: { marketId, categoryId, version: expectedVersion },
            data: { ...fields, updatedBy: accountId, updatedAt: now },
          });
    if (written.count !== 1) throw new StaleAggregateError('category-tax-rule', categoryId);
    await tx.catalogCategoryTaxRuleRevision.create({
      data: {
        marketId,
        tenantId,
        categoryId,
        ...fields,
        reason: rule.reason,
        authorAccountId: accountId,
        createdAt: now,
      },
    });
  }

  async revisions(
    market: MarketContext,
    categoryId: Id<'Category'>,
    below: number | null,
    limit: number,
  ): Promise<readonly CategoryTaxRuleRevision[]> {
    const rows = await this.prisma.tx(market).catalogCategoryTaxRuleRevision.findMany({
      where: {
        marketId: market.marketId,
        categoryId,
        ...(below === null ? {} : { version: { lt: below } }),
      },
      orderBy: { version: 'desc' },
      take: limit,
    });
    return rows.map((row) => ({
      version: row.version,
      choice: row.choice as TaxRuleChoice,
      taxCategoryCode: row.taxCategoryCode,
      reason: row.reason,
      authorAccountId: row.authorAccountId as Id<'Account'>,
      createdAt: toInstant(row.createdAt),
    }));
  }

  async productsByTaxCategory(
    market: MarketContext,
    categoryIds: readonly Id<'Category'>[],
  ): Promise<readonly ProductsByTaxCategory[]> {
    if (categoryIds.length === 0) return [];
    const { marketId } = market;
    const groups = await this.prisma.tx(market).catalogProductRevision.groupBy({
      by: ['taxCategoryCode'],
      where: {
        marketId,
        publishedOf: { some: { marketId, status: 'published' } },
        categories: { some: { marketId, categoryId: { in: [...categoryIds] }, isPrimary: true } },
      },
      _count: { _all: true },
      orderBy: { taxCategoryCode: 'asc' },
    });
    return groups.map((group) => ({
      taxCategoryCode: group.taxCategoryCode,
      products: group._count._all,
    }));
  }

  async addDraft(
    market: MarketContext,
    draft: CategoryTaxDraft,
    expired: Temporal.Instant,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    await tx.catalogCategoryTaxDraft.deleteMany({
      where: {
        marketId,
        OR: [
          { createdAt: { lt: toDate(expired) } },
          { accountId: draft.accountId, categoryId: draft.categoryId, kind: draft.kind },
        ],
      },
    });
    await tx.catalogCategoryTaxDraft.create({
      data: {
        marketId,
        id: draft.id,
        tenantId: market.tenantId,
        kind: draft.kind,
        categoryId: draft.categoryId,
        treeVersion: draft.treeVersion,
        accountId: draft.accountId,
        createdAt: toDate(draft.createdAt),
        ...(draft.kind === 'rule'
          ? {
              choice: draft.value.choice,
              taxCategoryCode: draft.value.taxCategoryCode,
              reason: draft.reason,
            }
          : { parentId: draft.parentId }),
      },
    });
  }

  async draft(
    market: MarketContext,
    id: Id<'CategoryTaxDraft'>,
    accountId: Id<'Account'>,
  ): Promise<CategoryTaxDraft | null> {
    const row = await this.prisma.tx(market).catalogCategoryTaxDraft.findFirst({
      where: { marketId: market.marketId, id, accountId },
    });
    if (row === null) return null;
    const base = {
      id,
      categoryId: row.categoryId as Id<'Category'>,
      treeVersion: row.treeVersion,
      accountId,
      createdAt: toInstant(row.createdAt),
    };
    if (row.kind === 'move') {
      return { ...base, kind: 'move', parentId: row.parentId as Id<'Category'> | null };
    }
    // The CHECK of the table: a rule draft holds its choice and its reason.
    return {
      ...base,
      kind: 'rule',
      value: { choice: row.choice as TaxRuleChoice, taxCategoryCode: row.taxCategoryCode },
      reason: row.reason!,
    };
  }

  async deleteDraft(market: MarketContext, id: Id<'CategoryTaxDraft'>): Promise<void> {
    await this.prisma.tx(market).catalogCategoryTaxDraft.deleteMany({
      where: { marketId: market.marketId, id },
    });
  }
}
