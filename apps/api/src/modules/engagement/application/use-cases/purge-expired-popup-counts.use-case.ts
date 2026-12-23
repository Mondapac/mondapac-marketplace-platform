import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { purgeExpiredPopupCounts, type PopupCountDependencies } from '../popup-count-flow';

export interface PurgeExpiredPopupCountsOutput {
  readonly popupCounts: number;
}

/**
 * `engagement.purge-expired-popup-counts`: for one Market, deletes the daily popup counts
 * older than 13 months. Rule `system`: run by the daily job only.
 */
export class PurgeExpiredPopupCounts extends UseCase<
  Record<string, never>,
  PurgeExpiredPopupCountsOutput,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'engagement.purge-expired-popup-counts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<PopupCountDependencies, 'unitOfWork' | 'popupCounts' | 'clock'>,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return purgeExpiredPopupCounts(this.deps, context);
  }
}
