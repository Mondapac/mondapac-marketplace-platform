import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_REVIEWS_MANAGE } from '../../contracts/permissions';
import { SETTINGS_REVIEWS_STEP_UP } from '../../contracts/step-up';
import { REVIEWS_EMERGENCY_STOP_CODE } from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { changeSettings, type SettingChangeView, type SettingsFailure } from '../settings-flow';

interface Input {
  /** `on` or `off`. */
  readonly value?: unknown;
  /** The version the admin saw (0 while the default is in force). */
  readonly expectedVersion?: unknown;
  /** Why: always required, 1 to 500 characters, kept with the change and its review. */
  readonly note?: unknown;
}

/** The longest reason the stop takes (the settings note limit). */
const MAX_NOTE = 500;

/**
 * `settings.change-reviews-emergency-stop` (reviews v2 phase 0): an admin holding
 * `settings.reviews.manage` switches the Market's reviews emergency stop on or off. A reason is
 * always required; the change is live at once, audited, and reviewed at high risk afterwards where
 * the area is reviewed. A fresh two-step code is spent in the unit (`settings.reviews.change`).
 * Nothing switches it off by itself.
 */
export class ChangeReviewsEmergencyStop extends UseCase<
  Input,
  readonly SettingChangeView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.change-reviews-emergency-stop',
    rule: { kind: 'permissions', allOf: [SETTINGS_REVIEWS_MANAGE.key] },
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
    const note = typeof input?.note === 'string' ? input.note.trim() : '';
    if (note.length === 0 || note.length > MAX_NOTE) {
      const code = note.length === 0 ? 'required' : 'too-long';
      return Promise.resolve(err({ code: 'validation.failed', fields: [{ path: 'note', code }] }));
    }
    return changeSettings(
      this.deps,
      context,
      [REVIEWS_EMERGENCY_STOP_CODE],
      {
        changes: [
          {
            code: REVIEWS_EMERGENCY_STOP_CODE,
            value: input.value,
            expectedVersion: input.expectedVersion,
          },
        ],
        note,
      },
      { action: SETTINGS_REVIEWS_STEP_UP },
    );
  }
}
