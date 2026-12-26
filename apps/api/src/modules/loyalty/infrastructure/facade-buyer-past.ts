import type { CallContext } from '@mondapac/shared-kernel';
import type { CustomersReadFacade } from '../../customers';
import type { IdentityFacade } from '../../identity';
import type { BuyerPast } from '../application/ports/buyer-past';

/** {@link BuyerPast} on the facades of customers and identity. */
export class FacadeBuyerPast implements BuyerPast {
  constructor(
    private readonly customers: Pick<CustomersReadFacade, 'ownLastOrderAt'>,
    private readonly identity: Pick<IdentityFacade, 'ownAccountReturned'>,
  ) {}

  async hasOrdered(context: CallContext): Promise<boolean> {
    const answer = await this.customers.ownLastOrderAt(context);
    return !answer.ok || answer.value.lastOrderAt !== null;
  }

  async hasReturned(context: CallContext): Promise<boolean> {
    const answer = await this.identity.ownAccountReturned(context);
    return !answer.ok || answer.value;
  }
}
