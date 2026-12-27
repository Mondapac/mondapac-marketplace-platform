import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { RetentionRule } from '../../../../platform/retention/retention-periods';
import type { LawRule, LawRuleHold, LawRuleVersion } from '../../domain/law-rules';

/**
 * `settings.law_rule_versions` and `settings.law_rule_holds` (ADR-0076), scoped by the Market; every
 * method runs in the open unit.
 */
export interface LawRuleRepository {
  /** Every version of every rule that is not cancelled. */
  live(market: MarketContext): Promise<readonly LawRuleVersion[]>;
  /** The latest decisions, cancelled ones too, newest first. */
  history(market: MarketContext, limit: number): Promise<readonly LawRuleVersion[]>;
  /** The live version of a rule in force at an instant; null: none has started. */
  inForce(
    market: MarketContext,
    rule: LawRule,
    at: Temporal.Instant,
  ): Promise<LawRuleVersion | null>;
  find(market: MarketContext, id: Id<'LawRuleVersion'>): Promise<LawRuleVersion | null>;
  add(market: MarketContext, version: LawRuleVersion): Promise<void>;
  /** False when it was cancelled already. */
  cancel(
    market: MarketContext,
    id: Id<'LawRuleVersion'>,
    end: NonNullable<LawRuleVersion['cancelled']>,
  ): Promise<boolean>;

  /** The last hold decision of every rule that ever had one. */
  lastHolds(market: MarketContext): Promise<readonly LawRuleHold[]>;
  /** The last hold decision of a rule; null: never one. */
  lastHold(market: MarketContext, rule: RetentionRule): Promise<LawRuleHold | null>;
  /** The latest hold decisions, newest first. */
  holdHistory(market: MarketContext, limit: number): Promise<readonly LawRuleHold[]>;
  addHold(market: MarketContext, hold: LawRuleHold): Promise<void>;
}

export const LAW_RULE_REPOSITORY = Symbol('LAW_RULE_REPOSITORY');
