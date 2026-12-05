import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_REVIEWS_VIEW } from '../../contracts/permissions';
import { REVIEWS_ALL_CODES } from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import {
  viewSettings,
  type DefaultOf,
  type SettingsFailure,
  type SettingView,
} from '../settings-flow';

/**
 * `settings.view-reviews-settings` (reviews v2 phase 0): an admin reads the Market's buyer reviews
 * settings, the emergency stop included, with their versions. A setting with no row shows the
 * Market's initial value from Market config (`defaultOf`), so the page shows what is in force.
 */
export class ViewReviewsSettings extends UseCase<
  Record<string, never>,
  readonly SettingView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-reviews-settings',
    rule: { kind: 'permissions', allOf: [SETTINGS_REVIEWS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
    private readonly defaultOf: (context: CallContext) => DefaultOf,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewSettings(this.deps, context, REVIEWS_ALL_CODES, this.defaultOf(context));
  }
}
