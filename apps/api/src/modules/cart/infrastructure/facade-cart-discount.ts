import type { CallContext, Money } from '@mondapac/shared-kernel';
import type { PromotionsFacade } from '../../promotions';
import type { CartDiscountLine, CartDiscountSource } from '../application/ports/cart-discount';

/** {@link CartDiscountSource} over `promotions`' `automaticDiscount`. */
export class FacadeCartDiscount implements CartDiscountSource {
  constructor(private readonly promotions: Pick<PromotionsFacade, 'automaticDiscount'>) {}

  async automaticDiscount(
    context: CallContext,
    lines: readonly CartDiscountLine[],
  ): Promise<Money | null> {
    const currency = lines[0]?.unitPrice.currency;
    if (currency === undefined) return null;
    if (lines.some((line) => line.unitPrice.currency !== currency)) return null;
    try {
      const answer = await this.promotions.automaticDiscount(
        context,
        lines.map(({ lineId, ...line }) => ({ ...line, id: lineId })),
      );
      if (!answer.ok || answer.value === null) return null;
      const total = lines.reduce(
        (sum, line) => sum + line.unitPrice.amount * BigInt(line.quantity),
        0n,
      );
      const { amount } = answer.value;
      return answer.value.currency === currency && amount > 0n && amount <= total
        ? answer.value
        : null;
    } catch {
      return null;
    }
  }
}
