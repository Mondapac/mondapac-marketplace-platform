import type { MarketContext, Result } from '@mondapac/shared-kernel';

/** A business identifier the Market's scheme accepted: its scheme code and its normalised text. */
export interface CheckedBusinessIdentifier {
  /** The scheme code of Market configuration (`sellers.businessIdentifier.scheme`, AU: `abn`). */
  readonly scheme: string;
  /** Personal data: the caller seals it and never logs it. */
  readonly value: string;
  /** The value the way people write it (for a masked display). */
  readonly display: string;
}

/**
 * Why an identifier was refused. `identifier.unavailable`: the Market names no business identifier
 * scheme (the caller refuses; it never checks against another Market's scheme).
 */
export type BusinessIdentifierRefusal =
  'identifier.format' | 'identifier.checksum' | 'identifier.unavailable';

/**
 * The Market's business-identifier check, the same schemes the seller file uses (sellers design
 * 4.2), for another module that collects a business identifier: the agents module at the agent
 * join (ADR-0045 decision 8, owner Q3). Pure: Market configuration and the scheme's rules only,
 * no store, no session, nothing logged, so it is no use case and holds no access rule.
 */
export interface BusinessIdentifierCheck {
  check(
    market: MarketContext,
    raw: unknown,
  ): Result<CheckedBusinessIdentifier, BusinessIdentifierRefusal>;
}

/** Nest token of the {@link BusinessIdentifierCheck}. */
export const SELLERS_BUSINESS_IDENTIFIER_CHECK = Symbol('SELLERS_BUSINESS_IDENTIFIER_CHECK');
