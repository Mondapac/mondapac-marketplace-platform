import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { LawRule, LawRuleVersion } from '../../domain/law-rules';

/** `settings.law_rule_versions` (ADR-0076), scoped by the Market; every method runs in the open unit. */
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
}

export const LAW_RULE_REPOSITORY = Symbol('LAW_RULE_REPOSITORY');
