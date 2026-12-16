import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { readAgentsSettings, type AgentsSettings } from '../agents-settings';
import type { SettingsDependencies } from '../settings-dependencies';

/**
 * `settings.read-agents-settings` (agents phase 2 B1): the thirteen Agents settings of the Market,
 * for `agents` through the settings facade, under any caller (the anonymous join, an admin, an
 * agent). Rule `anonymous`: these are no secret, and the answer is the same for every caller; the
 * gate admits the system actor of a job under `system` only, so it reads the twin
 * `ReadAgentsSettingsSystem`. A missing row is the default; an unreadable store answers every safe
 * value (module off, payouts off), and a stored value the definition no longer allows is that
 * setting's safe value. Never an error.
 */
export class ReadAgentsSettings extends UseCase<Record<string, never>, AgentsSettings, never> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-agents-settings',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<AgentsSettings, never>> {
    return readAgentsSettings(this.deps, context);
  }
}
