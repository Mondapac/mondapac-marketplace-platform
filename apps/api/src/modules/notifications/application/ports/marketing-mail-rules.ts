import type { CallContext } from '@mondapac/shared-kernel';
import type { MarketingMailLimits } from '../../domain/marketing-mail-limits';

export const MARKETING_MAIL_RULES = Symbol('MarketingMailRules');

/** The limits of marketing messages as they apply now: a law and tax rule (ADR-0076). */
export interface MarketingMailRules {
  /**
   * Null: the Market has none, or they cannot be read. Then no marketing message leaves. Read outside
   * a unit of work.
   */
  inForce(context: CallContext): Promise<MarketingMailLimits | null>;
}
