import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  CommissionAnnouncement,
  CommissionAnnouncementsFailure,
} from '../../contracts/commission-announcements.facade';
import {
  dueAnnouncements,
  type AnnouncementDependencies,
} from '../market-commission-announcements';

/** `commission-payouts.due-commission-announcements`: what sellers have to be told now (notifications). */
export class DueCommissionAnnouncements extends UseCase<
  Record<string, never>,
  readonly CommissionAnnouncement[],
  CommissionAnnouncementsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.due-commission-announcements',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AnnouncementDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return dueAnnouncements(this.deps, context);
  }
}
