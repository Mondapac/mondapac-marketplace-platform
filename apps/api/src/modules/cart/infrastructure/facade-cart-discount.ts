import type { CallContext, Money } from '@mondapac/shared-kernel';
import type { PromotionsFacade } from '../../promotions';
import type { CartDiscountLine, CartDiscountSource } from '../application/ports/cart-discount';

/** How long a cart waits for its discount; later, it is shown without one (Ali, PR 2.5). */
export const CART_DISCOUNT_DEADLINE_MS = 1500;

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
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), CART_DISCOUNT_DEADLINE_MS);
    });
    try {
      const read = this.promotions.automaticDiscount(
        context,
        lines.map(({ lineId, ...line }) => ({ ...line, id: lineId })),
      );
      const answer = await Promise.race([read, late]);
      if (answer === null || !answer.ok || answer.value === null) return null;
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
    } finally {
      clearTimeout(timer);
    }
  }
}
