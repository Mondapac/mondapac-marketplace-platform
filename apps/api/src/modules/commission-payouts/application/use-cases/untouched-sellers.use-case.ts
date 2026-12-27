import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  AnnouncedChange,
  CommissionAnnouncementsFailure,
} from '../../contracts/commission-announcements.facade';
import {
  untouchedSellers,
  type AnnouncementDependencies,
} from '../market-commission-announcements';

type Input = { readonly change: AnnouncedChange; readonly sellerIds: readonly Id<'Seller'>[] };

/** `commission-payouts.untouched-sellers`: which of these sellers a change of the Market does not reach. */
export class UntouchedSellers extends UseCase<
  Input,
  ReadonlySet<Id<'Seller'>>,
  CommissionAnnouncementsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.untouched-sellers',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AnnouncementDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, { change, sellerIds }: Input) {
    return untouchedSellers(this.deps, context, change, sellerIds);
  }
}
