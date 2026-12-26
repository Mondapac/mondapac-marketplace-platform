import type { CallContext } from '@mondapac/shared-kernel';
import type { CustomersReadFacade } from '../../customers';
import type { BuyerPast } from '../application/ports/buyer-past';

/** {@link BuyerPast} on the facade of customers. */
export class FacadeBuyerPast implements BuyerPast {
  constructor(private readonly customers: Pick<CustomersReadFacade, 'ownLastOrderAt'>) {}

  async hasOrdered(context: CallContext): Promise<boolean> {
    const answer = await this.customers.ownLastOrderAt(context);
    return !answer.ok || answer.value.lastOrderAt !== null;
  }
}
