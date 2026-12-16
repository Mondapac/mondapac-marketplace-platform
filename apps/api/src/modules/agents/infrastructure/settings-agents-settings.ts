import type { CallContext } from '@mondapac/shared-kernel';
import type { SettingsFacade } from '../../settings';
import type { AgentsSettingsReader, JoinCodeSettings } from '../application/ports/agents-settings';

/**
 * {@link AgentsSettingsReader} on the settings facade (`agentsSettings`), which answers the safe
 * values (module off) on any failure. Only the values a join code needs are passed on.
 */
export class SettingsAgentsSettings implements AgentsSettingsReader {
  constructor(private readonly settings: SettingsFacade) {}

  async joinCodeSettings(context: CallContext): Promise<JoinCodeSettings> {
    const read = await this.settings.agentsSettings(context);
    return {
      enabled: read.enabled,
      maxRateBps: read.maxRateBps,
      codeTtlHours: read.codeTtlHours,
      codeMaxTtlHours: read.codeMaxTtlHours,
    };
  }

  async joinOpen(context: CallContext): Promise<boolean> {
    return (await this.settings.agentsSettings(context)).enabled;
  }
}
