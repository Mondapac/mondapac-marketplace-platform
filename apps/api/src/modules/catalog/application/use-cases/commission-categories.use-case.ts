import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { CommissionCategory } from '../../contracts/catalog-commission.facade';
import {
  MAX_TREE_DEPTH,
  MAX_TREE_NODES,
  type StoredCategoryNode,
} from '../../domain/category-tree';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { CategoryTreeReader } from '../ports/category-tree.reader';

export interface CommissionCategoriesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly treeReader: CategoryTreeReader;
  readonly policy: CatalogMarketPolicy;
}

export type CommissionCategoriesFailure = { readonly code: 'catalog.categories-unavailable' };

/**
 * `commissionCategories`: every platform category that can hold products with the categories above it, for
 * the commission difference per category (ADR-0077). Rule `anonymous`: a category that buyers cannot see
 * has no name here. A tree that cannot be read as a whole is a refusal, never a part of it.
 */
export class CommissionCategoriesQuery extends UseCase<
  Record<string, never>,
  readonly CommissionCategory[],
  CommissionCategoriesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.commission-categories',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionCategoriesDependencies,
  ) {
    super(gate);
  }

  protected async handle({
    market,
  }: CallContext): Promise<Result<readonly CommissionCategory[], CommissionCategoriesFailure>> {
    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.treeReader.nodes(market, MAX_TREE_NODES + 1)),
      { readOnly: true },
    );
    if (!read.ok || read.value.length > MAX_TREE_NODES) {
      return err({ code: 'catalog.categories-unavailable' });
    }
    const { default: locale } = this.deps.policy.locales(market);
    const nodes = [...read.value].sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1));
    const byId = new Map(nodes.map((node) => [node.id, node] as const));
    const categories: CommissionCategory[] = [];
    for (const node of nodes) {
      if (node.status !== 'active' && node.status !== 'hidden') continue;
      const path = pathOf(node, byId);
      if (path === null) return err({ code: 'catalog.categories-unavailable' });
      const name = node.names.find((text) => text.locale === locale) ?? node.names[0];
      categories.push({ id: node.id, path, name: name?.name ?? null });
    }
    return ok(categories);
  }
}

/** The path `offerCategoryPaths` answers for a product in this category; null: the tree is damaged. */
function pathOf(
  node: StoredCategoryNode,
  byId: ReadonlyMap<Id<'Category'>, StoredCategoryNode>,
): readonly Id<'Category'>[] | null {
  const path: Id<'Category'>[] = [];
  let at: StoredCategoryNode | undefined = node;
  for (let steps = 0; steps <= 2 * MAX_TREE_DEPTH; steps += 1) {
    if (at === undefined) return null;
    if (at.status === 'active' || at.status === 'hidden') path.push(at.id);
    const above: Id<'Category'> | null = at.status === 'merged' ? at.mergedIntoId : at.parentId;
    if (above === null) return at.status === 'merged' ? null : path;
    at = byId.get(above);
  }
  return null;
}
