import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_REVIEWS_VIEW } from '../../contracts/permissions';
import { REVIEWS_ALL_CODES } from '../../domain/definitions';
import {
  viewSettingHistory,
  type HistoryInput,
  type SettingHistoryDependencies,
  type SettingHistoryView,
} from '../ai-settings-history';
import type { SettingsFailure } from '../settings-flow';

export type { SettingHistoryView } from '../ai-settings-history';

/**
 * `settings.view-reviews-history` (reviews v2 phase 0): an admin holding the Reviews view key reads
 * the latest changes of one buyer reviews setting of the Market (the emergency stop included),
 * newest first, at most 50, for the page's History tab.
 */
export class ViewReviewsHistory extends UseCase<
  HistoryInput,
  readonly SettingHistoryView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-reviews-history',
    rule: { kind: 'permissions', allOf: [SETTINGS_REVIEWS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingHistoryDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: HistoryInput,
  ): Promise<Result<readonly SettingHistoryView[], SettingsFailure>> {
    return viewSettingHistory(this.deps, context, REVIEWS_ALL_CODES, input ?? {});
  }
}
