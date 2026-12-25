import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { IdentityFacade } from '../../identity';
import type { CustomerAccounts } from '../application/ports/customer-accounts';

/** {@link CustomerAccounts} on the identity facade. */
export class FacadeCustomerAccounts implements CustomerAccounts {
  constructor(private readonly identity: IdentityFacade) {}

  async isActiveCustomer(context: CallContext, accountId: Id<'Account'>) {
    const found = await this.identity.customerAccountOf(context, accountId);
    if (!found.ok) return 'unknown';
    return found.value === null ? 'not-found' : 'active';
  }

  async isStillThere(context: CallContext, accountId: Id<'Account'>) {
    const read = await this.identity.customerAccountExists(context, accountId).catch(() => null);
    if (read === null || !read.ok) return 'unknown';
    return read.value.exists ? 'there' : 'erased';
  }

  async isStillThereForAdmin(context: CallContext, accountId: Id<'Account'>) {
    const gone = await this.identity.customerAccountErased(context, accountId).catch(() => null);
    if (gone === null || !gone.ok) return 'unknown';
    return gone.value ? 'erased' : 'there';
  }

  async isOwnAccount(context: CallContext, accountId: Id<'Account'>) {
    const own = await this.identity.customerAccountIsOwn(context, accountId);
    if (!own.ok) return 'unknown';
    return own.value ? 'own' : 'other';
  }

  async isNewPerson(context: CallContext) {
    const returned = await this.identity.ownAccountReturned(context).catch(() => null);
    return returned !== null && returned.ok && !returned.value;
  }

  async isNewAccount(context: CallContext, accountId: Id<'Account'>) {
    const returned = await this.identity
      .customerAccountReturned(context, accountId)
      .catch(() => null);
    return returned !== null && returned.ok && !returned.value;
  }
}
