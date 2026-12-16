import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_AGENTS_MANAGE } from '../../contracts/permissions';
import { SETTINGS_AGENTS_STEP_UP } from '../../contracts/step-up';
import {
  AGENTS_CODE_MAX_TTL_CODE,
  AGENTS_CODE_TTL_CODE,
  AGENTS_CODES,
  AGENTS_DEFAULT_RATE_CODE,
  AGENTS_MAX_RATE_CODE,
} from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import {
  changeSettings,
  type FieldIssue,
  type SettingChangeView,
  type SettingsFailure,
} from '../settings-flow';

interface Input {
  /** `[{ code, value, expectedVersion }]`, each Agents code at most once. */
  readonly changes?: unknown;
  /** The note for the reviewer (System requests); needed only where the area is reviewed. */
  readonly note?: unknown;
}

/** Each default and the maximum it may not pass (data design `agents.md` section 6). */
const DEFAULT_WITHIN_MAXIMUM: readonly (readonly [
  value: string,
  maximum: string,
  issue: string,
])[] = [
  [AGENTS_DEFAULT_RATE_CODE, AGENTS_MAX_RATE_CODE, 'default-within-maximum'],
  [AGENTS_CODE_TTL_CODE, AGENTS_CODE_MAX_TTL_CODE, 'default-within-maximum'],
];

/**
 * A default may not be above its maximum, as both would stand after the change; checked in the
 * change's unit, under the page lock, against the stored value of the one not changed. The issue
 * names the default when it changed, else the maximum.
 */
function defaultsWithinMaximums(
  values: ReadonlyMap<string, string>,
  changed: ReadonlySet<string>,
): readonly FieldIssue[] {
  const issues: FieldIssue[] = [];
  for (const [value, maximum, code] of DEFAULT_WITHIN_MAXIMUM) {
    if (!changed.has(value) && !changed.has(maximum)) continue;
    if (Number(values.get(value)) <= Number(values.get(maximum))) continue;
    issues.push({ path: changed.has(value) ? value : maximum, code });
  }
  return issues;
}

/**
 * `settings.change-agents-settings` (ADR-0045 decision 9, agents phase 2 B1): an admin holding
 * the protected key saves the Agents page, every changed setting with the version they saw, all
 * or nothing. Every change spends a fresh two-step code of the admin in the change's unit
 * (`settings.agents.change`). Refused in acting-as, audited per setting; a stale version of any
 * setting is a conflict that saves nothing. The default rate may not be above the maximum rate and
 * the default join code lifetime not above the longest, counting the stored value of the one not
 * changed, checked under the page lock. A lower maximum never rewrites an agent's rate (`agents`
 * checks it on the next rate change).
 */
export class ChangeAgentsSettings extends UseCase<
  Input,
  readonly SettingChangeView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.change-agents-settings',
    rule: { kind: 'permissions', allOf: [SETTINGS_AGENTS_MANAGE.key] },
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
    return changeSettings(
      this.deps,
      context,
      AGENTS_CODES,
      input ?? {},
      { action: SETTINGS_AGENTS_STEP_UP },
      defaultsWithinMaximums,
      // Two admins saving the default and the maximum at once would each check the other's old
      // value; the page lock makes the second wait and check what the first committed.
      'agents',
    );
  }
}
