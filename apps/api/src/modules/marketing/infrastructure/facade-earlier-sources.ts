import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CustomersCheckoutFacade, CustomersInvitedFacade } from '../../customers';
import type { PromotionsReferralFacade, ReferredCustomer } from '../../promotions';
import type { EarlierSourceOwner, EarlierSources } from '../application/ports/earlier-sources';
import type { AccountSourceRecord } from '../domain/source';

const friendRecord = (referral: ReferredCustomer): AccountSourceRecord => ({
  accountId: referral.accountId,
  source: { kind: 'FRIEND', accountId: referral.referrerAccountId },
  claimedAt: referral.appliedAt,
});

/** {@link EarlierSources} on the facades of `customers` and `promotions`, in the caller's context. */
export class FacadeEarlierSources implements EarlierSources {
  constructor(
    private readonly checkout: CustomersCheckoutFacade,
    private readonly invited: CustomersInvitedFacade,
    private readonly referrals: PromotionsReferralFacade,
  ) {}

  async own(context: CallContext) {
    const { actor } = context;
    if (actor.kind !== 'authenticated') return err('unavailable' as const);
    const [seller, friend] = await Promise.all([
      this.checkout.ownExclusiveSeller(context),
      this.referrals.ownReferral(context),
    ]);
    if (!seller.ok || !friend.ok) return err('unavailable' as const);
    const records: AccountSourceRecord[] =
      friend.value === null ? [] : [friendRecord(friend.value)];
    if (seller.value !== null) {
      const { sellerId, since } = seller.value;
      records.push({
        accountId: actor.accountId,
        source: { kind: 'SELLER', sellerId },
        claimedAt: since,
      });
    }
    return ok(records);
  }

  async page(
    context: CallContext,
    owner: EarlierSourceOwner,
    after: Id<'Account'> | null,
    limit: number,
  ) {
    if (owner === 'promotions') {
      const read = await this.referrals.referredAfter(context, { after, limit });
      return read.ok ? ok(read.value.map(friendRecord)) : err('unavailable' as const);
    }
    const read = await this.invited.invitedAfter(context, { after, limit });
    if (!read.ok) return err('unavailable' as const);
    return ok(
      read.value.map(({ accountId, sellerId, since }): AccountSourceRecord => ({
        accountId,
        source: { kind: 'SELLER', sellerId },
        claimedAt: since,
      })),
    );
  }
}
