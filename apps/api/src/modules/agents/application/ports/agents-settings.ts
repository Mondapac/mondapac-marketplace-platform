import type { CallContext } from '@mondapac/shared-kernel';

/** The Agents settings a join code needs (ADR-0045 decision 9; read with the safe values on error). */
export interface JoinCodeSettings {
  readonly enabled: boolean;
  readonly maxRateBps: number;
  readonly codeTtlHours: number;
  readonly codeMaxTtlHours: number;
}

/** The Market's Agents settings, from the settings store (adapter over `SettingsFacade`). */
export interface AgentsSettingsReader {
  joinCodeSettings(context: CallContext): Promise<JoinCodeSettings>;
  /**
   * Whether the module switch is on, for the anonymous join and the redeem: the only setting an
   * anonymous caller's path reads (Hassan, PR #1885).
   */
  joinOpen(context: CallContext): Promise<boolean>;
}

/** Nest token of the {@link AgentsSettingsReader}. */
export const AGENTS_SETTINGS = Symbol('AGENTS_SETTINGS');
