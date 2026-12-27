import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { RegistrationWarningRule } from '../../domain/registration-warning';

/** What the warning needs of other modules. Every read throws when its owner cannot answer. */
export interface RegistrationWarningSources {
  /** The rule in force now; null: the Market has none, and nobody is warned. */
  rule(context: CallContext): Promise<RegistrationWarningRule | null>;
  /** Whether the seller is registered now; null: it never said, or the answer is not recorded. */
  registered(context: CallContext, sellerId: Id<'Seller'>): Promise<boolean | null>;
  /** The seller's own zone (IANA id); null when `sellers` has none for it. */
  zoneOf(context: CallContext, sellerId: Id<'Seller'>): Promise<string | null>;
}

export const REGISTRATION_WARNING_SOURCES = Symbol('reporting.RegistrationWarningSources');
