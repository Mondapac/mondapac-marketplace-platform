import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_REVIEWS_MANAGE } from '../../contracts/permissions';
import { SETTINGS_REVIEWS_STEP_UP } from '../../contracts/step-up';
import {
  REVIEWS_BODY_MAX_CODE,
  REVIEWS_BODY_MIN_CODE,
  REVIEWS_CODES,
  REVIEWS_TITLE_MAX_CODE,
  REVIEWS_TITLE_MIN_CODE,
} from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import {
  changeSettings,
  type DefaultOf,
  type FieldIssue,
  type SettingChangeView,
  type SettingsFailure,
} from '../settings-flow';

interface Input {
  /** `[{ code, value, expectedVersion }]`, each code of the Reviews page at most once. */
  readonly changes?: unknown;
  /** The note for the reviewer (System requests); needed only where the area is reviewed. */
  readonly note?: unknown;
}

/** The shortest title and text never above the longest, as the page would stand (PR 1b). */
export function checkReviewsLengths(
  values: ReadonlyMap<string, string>,
  changed: ReadonlySet<string>,
): readonly FieldIssue[] {
  const issues: FieldIssue[] = [];
  for (const [min, max] of [
    [REVIEWS_TITLE_MIN_CODE, REVIEWS_TITLE_MAX_CODE],
    [REVIEWS_BODY_MIN_CODE, REVIEWS_BODY_MAX_CODE],
  ] as const) {
    if (Number(values.get(min)) <= Number(values.get(max))) continue;
    // Named on the setting the admin changed (the shortest when both changed).
    issues.push({ path: changed.has(min) || !changed.has(max) ? min : max, code: 'range' });
  }
  return issues;
}

/**
 * `settings.change-reviews-settings` (reviews v2 phase 0): an admin saves the Reviews page, every
 * changed setting with the version they saw, all or nothing. Refused in acting-as, audited per
 * setting, a fresh two-step code spent in the unit (`settings.reviews.change`); the status and the
 * publish mode are high risk in System requests. The emergency stop has its own use case.
 */
export class ChangeReviewsSettings extends UseCase<
  Input,
  readonly SettingChangeView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.change-reviews-settings',
    rule: { kind: 'permissions', allOf: [SETTINGS_REVIEWS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
    private readonly defaultOf: (context: CallContext) => DefaultOf,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<readonly SettingChangeView[], SettingsFailure>> {
    return changeSettings(
      this.deps,
      context,
      REVIEWS_CODES,
      input ?? {},
      { action: SETTINGS_REVIEWS_STEP_UP },
      checkReviewsLengths,
      // Saves of the page run one after the other, so the lengths check reads what the other
      // committed.
      'reviews',
      this.defaultOf(context),
    );
  }
}
