import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_SOCIAL_MEDIA_MANAGE } from '../../contracts/permissions';
import { SOCIAL_CODES } from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { changeSettings, type SettingChangeView, type SettingsFailure } from '../settings-flow';

interface Input {
  /** `[{ code, value, expectedVersion }]`, each Social media code at most once. */
  readonly changes?: unknown;
  /** The note for the reviewer (System requests); needed only where the area is reviewed. */
  readonly note?: unknown;
}

/**
 * `settings.change-social-media-settings` (footer pages, phase 4): an admin holding the protected
 * key saves the Social media page, every changed setting with the version they saw, all or
 * nothing. A link must be `https` on its network's own host and the ABN eleven digits with valid
 * check digits (the definitions refuse anything else; `none` clears a value). Refused in acting-as,
 * audited per setting (set or not set, never the text), and reviewed where the Market reviews the
 * area. A network whose switch is on without a link is allowed: the footer simply hides it.
 */
export class ChangeSocialMediaSettings extends UseCase<
  Input,
  readonly SettingChangeView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.change-social-media-settings',
    rule: { kind: 'permissions', allOf: [SETTINGS_SOCIAL_MEDIA_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<readonly SettingChangeView[], SettingsFailure>> {
    return changeSettings(this.deps, context, SOCIAL_CODES, input ?? {});
  }
}
