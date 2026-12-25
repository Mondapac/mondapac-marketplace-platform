import type { CallContext } from '@mondapac/shared-kernel';
import type { RecordOrderSource } from '../application/use-cases/record-order-source.use-case';
import type { MarketingOrderSourceFacade, OrderSourceFacts } from '../contracts';

/** Passes the caller's `CallContext` unchanged to one use case, so the gate runs. */
export class MarketingOrderSourceFacadeImplementation implements MarketingOrderSourceFacade {
  constructor(private readonly recordSource: RecordOrderSource) {}

  recordOrderSource(context: CallContext, facts: OrderSourceFacts) {
    return this.recordSource.execute(context, facts);
  }
}
