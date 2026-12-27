import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { PaymentWindowRepository } from '../application/ports/payment-window.repository';
import { DEFAULT_PAYMENT_WINDOW_MINUTES, isPaymentWindowMinutes } from '../domain/payment-window';
import type { PaymentWindowReader } from './config-ordering-policy';

/** The payment time limit an admin set, in a read-only unit of its own; null when it cannot be told. */
export class StoredPaymentWindow implements PaymentWindowReader {
  readonly #logger = new Logger('StoredPaymentWindow');

  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly windows: PaymentWindowRepository,
  ) {}

  async read(context: CallContext): Promise<number | null> {
    try {
      const found = await this.unitOfWork.run(
        context.market,
        async () => ok(await this.windows.latest(context.market)),
        { readOnly: true },
      );
      if (found.ok) {
        const minutes = found.value?.minutes ?? DEFAULT_PAYMENT_WINDOW_MINUTES;
        if (isPaymentWindowMinutes(minutes)) return minutes;
      }
    } catch {
      // Told apart from "never set": the caller opens no order on a guess.
    }
    this.#logger.error({
      msg: 'ordering.payment-window.unreadable',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return null;
  }
}
