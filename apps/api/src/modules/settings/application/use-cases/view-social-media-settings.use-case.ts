import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_SOCIAL_MEDIA_VIEW } from '../../contracts/permissions';
import { SOCIAL_CODES } from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { viewSettings, type SettingsFailure, type SettingView } from '../settings-flow';

/**
 * `settings.view-social-media-settings`: an admin reads the footer's social media settings (a
 * switch and a link per network) with their versions (footer pages, phase 4; the ABN moved to
 * Business details in footer management phase 4).
 */
export class ViewSocialMediaSettings extends UseCase<
  Record<string, never>,
  readonly SettingView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-social-media-settings',
    rule: { kind: 'permissions', allOf: [SETTINGS_SOCIAL_MEDIA_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewSettings(this.deps, context, SOCIAL_CODES);
  }
}
