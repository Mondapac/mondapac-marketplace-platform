import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { readAgentsSettings, type AgentsSettings } from './read-agents-settings.use-case';
import type { SettingsDependencies } from '../settings-dependencies';

/** `settings.read-agents-settings-system`: the same read for the system actor of a job. */
export class ReadAgentsSettingsSystem extends UseCase<
  Record<string, never>,
  AgentsSettings,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-agents-settings-system',
    rule: { kind: 'system' },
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
