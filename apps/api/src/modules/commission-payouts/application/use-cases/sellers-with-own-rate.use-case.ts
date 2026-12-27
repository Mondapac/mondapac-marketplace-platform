import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CommissionAnnouncementsFailure } from '../../contracts/commission-announcements.facade';
import {
  sellersWithOwnRate,
  type AnnouncementDependencies,
} from '../market-commission-announcements';

/** `commission-payouts.sellers-with-own-rate`: which of these sellers the general rate does not touch. */
export class SellersWithOwnRate extends UseCase<
  { readonly sellerIds: readonly Id<'Seller'>[] },
  ReadonlySet<Id<'Seller'>>,
  CommissionAnnouncementsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.sellers-with-own-rate',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AnnouncementDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly sellerIds: readonly Id<'Seller'>[] }) {
    return sellersWithOwnRate(this.deps, context, input.sellerIds);
  }
}
