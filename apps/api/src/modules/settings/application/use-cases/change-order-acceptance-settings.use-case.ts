import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_ORDER_ACCEPTANCE_MANAGE } from '../../contracts/permissions';
import { SETTINGS_ORDER_ACCEPTANCE_STEP_UP } from '../../contracts/step-up';
import {
  ORDER_ACCEPTANCE_CLOSES_CODE,
  ORDER_ACCEPTANCE_CODES,
  ORDER_ACCEPTANCE_OPENS_CODE,
} from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import {
  changeSettings,
  readSettingValue,
  type SettingChangeView,
  type SettingsFailure,
} from '../settings-flow';

interface Input {
  /** `[{ code, value, expectedVersion }]`, each Order acceptance code at most once. */
  readonly changes?: unknown;
  /** The note for the reviewer (System requests); needed only where the area is reviewed. */
  readonly note?: unknown;
}

/** The value a change sets for the code, or undefined when the change leaves it alone. */
function changedValue(changes: unknown, code: string): unknown {
  if (!Array.isArray(changes)) return undefined;
  const change: unknown = changes.find(
    (c: unknown) => typeof c === 'object' && c !== null && (c as { code?: unknown }).code === code,
  );
  return change === undefined ? undefined : (change as { value?: unknown }).value;
}

/**
 * `settings.change-order-acceptance-settings` (seller accept flow, phase 2): an admin holding the
 * protected key saves the Order acceptance page, every changed setting with the version they saw,
 * all or nothing. Every change spends a fresh two-step code of the admin in the change's unit
 * (`settings.order-acceptance.change`; owner decision of 30 Nov 2026). Refused in acting-as,
 * audited per setting; a stale version of any setting is a conflict that saves nothing. The
 * business hours must open before they close, counting the stored value of the one not changed.
 */
export class ChangeOrderAcceptanceSettings extends UseCase<
  Input,
  readonly SettingChangeView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.change-order-acceptance-settings',
    rule: { kind: 'permissions', allOf: [SETTINGS_ORDER_ACCEPTANCE_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<readonly SettingChangeView[], SettingsFailure>> {
    const opens = changedValue(input?.changes, ORDER_ACCEPTANCE_OPENS_CODE);
    const closes = changedValue(input?.changes, ORDER_ACCEPTANCE_CLOSES_CODE);
    if (opens !== undefined || closes !== undefined) {
      const open =
        opens ?? (await readSettingValue(this.deps, context, ORDER_ACCEPTANCE_OPENS_CODE));
      const close =
        closes ?? (await readSettingValue(this.deps, context, ORDER_ACCEPTANCE_CLOSES_CODE));
      // Both are HH:MM texts once the definitions accept them, so text order is time order. A
      // malformed one is left for changeSettings to report on its own field.
      if (typeof open === 'string' && typeof close === 'string' && open >= close) {
        const path =
          closes !== undefined ? ORDER_ACCEPTANCE_CLOSES_CODE : ORDER_ACCEPTANCE_OPENS_CODE;
        return err({
          code: 'validation.failed',
          fields: [{ path, code: 'opens-before-closes' }],
        });
      }
    }
    return changeSettings(this.deps, context, ORDER_ACCEPTANCE_CODES, input ?? {}, {
      action: SETTINGS_ORDER_ACCEPTANCE_STEP_UP,
    });
  }
}
