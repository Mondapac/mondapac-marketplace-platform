import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CommissionAnnouncementsFailure } from '../../contracts/commission-announcements.facade';
import {
  recordMarketCommissionStarts,
  type AnnouncementDependencies,
} from '../market-commission-announcements';

/** `commission-payouts.record-market-commission-starts`: audits and announces each start once (job). */
export class RecordMarketCommissionStarts extends UseCase<
  Record<string, never>,
  { readonly recorded: number },
  CommissionAnnouncementsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.record-market-commission-starts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AnnouncementDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return recordMarketCommissionStarts(this.deps, context);
  }
}
