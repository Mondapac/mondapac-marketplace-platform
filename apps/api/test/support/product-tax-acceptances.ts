import type { Id } from '@mondapac/shared-kernel';
import type {
  NewTaxAcceptance,
  ProductTaxAcceptanceStore,
  ProductTaxFacts,
} from '../../src/modules/catalog/application/ports/product-tax-acceptance.store';

/**
 * The accepted tax differences in memory, for a test without a database (tax section PR 1.5): the
 * published tax of some products, and what was accepted for them since.
 */
export class MemoryTaxAcceptances implements ProductTaxAcceptanceStore {
  readonly #products = new Map<string, ProductTaxFacts>();
  /** Every acceptance stored, in order. */
  readonly stored: NewTaxAcceptance[] = [];

  constructor(products: readonly ProductTaxFacts[] = []) {
    for (const facts of products) this.#products.set(facts.productId, facts);
  }

  facts: ProductTaxAcceptanceStore['facts'] = (_market, ids) =>
    Promise.resolve(
      ids.flatMap((id) => {
        const facts = this.#products.get(id);
        return facts === undefined ? [] : [facts];
      }),
    );

  accept: ProductTaxAcceptanceStore['accept'] = (_market, acceptances) => {
    for (const row of acceptances) {
      this.stored.push(row);
      const facts = this.#products.get(row.productId);
      if (facts === undefined) continue;
      const { id, taxCategoryCode, categoryTaxCode } = row;
      this.#products.set(row.productId, {
        ...facts,
        accepted: { id, taxCategoryCode, categoryTaxCode },
      });
    }
    return Promise.resolve();
  };

  reopen: ProductTaxAcceptanceStore['reopen'] = (_market, ids) => {
    const ended = new Map<string, Id<'ProductTaxAcceptance'>>();
    for (const id of ids) {
      const facts = this.#products.get(id);
      const row = this.stored.findLast((stored) => stored.productId === id);
      if (facts === undefined || facts.accepted === null || row === undefined) continue;
      ended.set(id, row.id);
      this.#products.set(id, { ...facts, accepted: null });
    }
    return Promise.resolve(ended);
  };
}
