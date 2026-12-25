import { money } from '@mondapac/shared-kernel';
import type { CallContext, Money } from '@mondapac/shared-kernel';
import type { CatalogFacade } from '../../catalog';
import type { TaxPreviewFacade } from '../../tax';
import type { CartTaxLine, CartTaxSource } from '../application/ports/cart-tax';

/** {@link CartTaxSource} over `catalog`'s `offerTaxCategories` and `tax`'s included-tax preview. */
export class FacadeCartTax implements CartTaxSource {
  constructor(
    private readonly catalog: Pick<CatalogFacade, 'offerTaxCategories'>,
    private readonly tax: TaxPreviewFacade,
  ) {}

  async includedTax(context: CallContext, lines: readonly CartTaxLine[]): Promise<Money | null> {
    const currency = lines[0]?.amount.currency;
    if (currency === undefined) return null;
    if (lines.some((line) => line.taxInclusive !== true || line.amount.currency !== currency)) {
      return null;
    }
    try {
      const offerIds = [...new Set(lines.map((line) => line.offerId))];
      const categories = await this.catalog.offerTaxCategories(context, offerIds);
      if (!categories.ok) return null;
      const taxLines = lines.flatMap((line) => {
        const categoryCode = categories.value.get(line.offerId);
        const { sellerId } = line;
        return categoryCode === undefined || sellerId === null
          ? []
          : [{ amount: line.amount.amount, categoryCode, sellerId }];
      });
      if (taxLines.length !== lines.length) return null;
      const answer = await this.tax.includedTax(context, taxLines);
      return answer.ok ? money(answer.value.tax, currency) : null;
    } catch {
      return null;
    }
  }
}
