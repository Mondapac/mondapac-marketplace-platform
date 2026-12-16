import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  AGENTS_CODE_MAX_TTL_CODE,
  AGENTS_CODE_TTL_CODE,
  AGENTS_CODES,
  AGENTS_CONVERSATION_WRITES_CODE,
  AGENTS_DEFAULT_RATE_CODE,
  AGENTS_ENABLED_CODE,
  AGENTS_MAX_RATE_CODE,
  AGENTS_NEGATIVE_ALERT_MONTHS_CODE,
  AGENTS_PAYOUT_AUTOMATIC_CODE,
  AGENTS_PAYOUT_DAY_CODE,
  AGENTS_PAYOUT_MANUAL_CODE,
  AGENTS_REFERRAL_BACKDATE_CODE,
  AGENTS_STATEMENT_CLOSE_DAY_CODE,
  AGENTS_STATEMENT_MIN_AMOUNT_CODE,
  findDefinition,
} from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { readStoredSettings } from '../settings-flow';

/** The Market's Agents settings as `agents` uses them (ADR-0045 decision 9). */
export interface AgentsSettings {
  /** The module: codes, joins, new lines and the portal. Off by default and on any failure. */
  readonly enabled: boolean;
  readonly payoutAutomatic: boolean;
  readonly payoutManual: boolean;
  /** Basis points; the default is never above the maximum (read as the maximum if it is). */
  readonly defaultRateBps: number;
  readonly maxRateBps: number;
  /** Hours; the default is never above the longest. */
  readonly codeTtlHours: number;
  readonly codeMaxTtlHours: number;
  readonly referralBackdateDays: number;
  readonly statementCloseDay: number;
  /** Minor units of the statement's currency, applied per currency. */
  readonly statementMinAmount: number;
  readonly negativeBalanceAlertMonths: number;
  readonly payoutDay: number;
  readonly conversationWritesPerHour: number;
}

/** The settings from one value per code. */
function valuesOf(pick: (code: string) => string): AgentsSettings {
  const number = (code: string) => Number(pick(code));
  const maxRateBps = number(AGENTS_MAX_RATE_CODE);
  const codeMaxTtlHours = number(AGENTS_CODE_MAX_TTL_CODE);
  return Object.freeze({
    enabled: pick(AGENTS_ENABLED_CODE) === 'on',
    payoutAutomatic: pick(AGENTS_PAYOUT_AUTOMATIC_CODE) === 'on',
    payoutManual: pick(AGENTS_PAYOUT_MANUAL_CODE) === 'on',
    defaultRateBps: Math.min(number(AGENTS_DEFAULT_RATE_CODE), maxRateBps),
    maxRateBps,
    codeTtlHours: Math.min(number(AGENTS_CODE_TTL_CODE), codeMaxTtlHours),
    codeMaxTtlHours,
    referralBackdateDays: number(AGENTS_REFERRAL_BACKDATE_CODE),
    statementCloseDay: number(AGENTS_STATEMENT_CLOSE_DAY_CODE),
    statementMinAmount: number(AGENTS_STATEMENT_MIN_AMOUNT_CODE),
    negativeBalanceAlertMonths: number(AGENTS_NEGATIVE_ALERT_MONTHS_CODE),
    payoutDay: number(AGENTS_PAYOUT_DAY_CODE),
    conversationWritesPerHour: number(AGENTS_CONVERSATION_WRITES_CODE),
  });
}

/** The Agents settings when the store cannot be read (ADR-0045 decision 9). */
export const AGENTS_SAFE_SETTINGS: AgentsSettings = valuesOf(
  (code) => findDefinition(code)!.safeValue,
);

/** The settings read in one go, for both twins. */
export async function readAgentsSettings(
  deps: SettingsDependencies,
  context: CallContext,
): Promise<Result<AgentsSettings, never>> {
  const stored = await readStoredSettings(deps, context, AGENTS_CODES);
  if (stored === null) return ok(AGENTS_SAFE_SETTINGS);
  return ok(valuesOf((code) => stored[code] ?? findDefinition(code)!.defaultValue));
}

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
