import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  taxDefaultsOf,
  type TaxDefaultOf,
  type TaxRuleValue,
  type TaxTreeNode,
} from '../domain/category-tax-rule';
import { MAX_TREE_NODES } from '../domain/category-tree';

/** The value in force of any category of the Market, and the categories that have one. */
export interface TaxDefaultsRead {
  readonly defaultOf: TaxDefaultOf;
  /** The category ids by the tax category they give, retired ones too; "must choose" is absent. */
  readonly categoriesByDefault: ReadonlyMap<string, readonly string[]>;
}

/**
 * The starting tax category of every category (ADR-0073 decision 8), for the Prisma readers, in the
 * open unit. Categories of any status: a rule may sit on a hidden or archived ancestor. A tree too
 * large to read whole throws: a part of it would answer "no value" for the rest.
 */
export async function readTaxDefaultsFrom(
  prisma: PrismaService,
  market: MarketContext,
  offered: readonly string[],
): Promise<TaxDefaultsRead> {
  const tx = prisma.tx(market);
  const where = { marketId: market.marketId };
  const rules = await tx.catalogCategoryTaxRule.findMany({
    where,
    select: { categoryId: true, choice: true, taxCategoryCode: true },
  });
  if (rules.length === 0) return { defaultOf: () => null, categoriesByDefault: new Map() };
  const nodes = await tx.catalogPlatformCategory.findMany({
    where,
    select: { id: true, parentId: true, status: true, mergedIntoId: true },
    take: MAX_TREE_NODES + 1,
  });
  if (nodes.length > MAX_TREE_NODES) throw new Error('category tree: too large to read');
  const defaultOf = taxDefaultsOf(
    nodes as TaxTreeNode[],
    new Map(rules.map((rule) => [rule.categoryId, rule as TaxRuleValue])),
    offered,
  );
  const categoriesByDefault = new Map<string, string[]>();
  for (const { id } of nodes) {
    const code = defaultOf(id);
    if (code === null) continue;
    const ids = categoriesByDefault.get(code);
    if (ids === undefined) categoriesByDefault.set(code, [id]);
    else ids.push(id);
  }
  return { defaultOf, categoriesByDefault };
}
