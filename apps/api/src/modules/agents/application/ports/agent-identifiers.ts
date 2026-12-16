import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';

/** A business identifier the Market's scheme accepted. Personal data: never logged. */
export interface CheckedIdentifier {
  readonly scheme: string;
  readonly value: string;
}

/**
 * The Market's business-identifier check (adapter over sellers' `BusinessIdentifierCheck`, the
 * schemes the seller file uses; ADR-0045 decision 8). `identifier.unavailable`: the Market names
 * no scheme, so no agent can join there.
 */
export interface AgentIdentifierCheck {
  check(
    market: MarketContext,
    raw: unknown,
  ): Result<
    CheckedIdentifier,
    'identifier.format' | 'identifier.checksum' | 'identifier.unavailable'
  >;
}

/** Nest token of the {@link AgentIdentifierCheck}. */
export const AGENT_IDENTIFIER_CHECK = Symbol('AGENT_IDENTIFIER_CHECK');

/**
 * Seals the business identifier under the agent account's data key (subject key, label
 * `agents.agent.identifier`): erasing the account makes it unreadable. Runs in the caller's open
 * unit or one of its own. `subject-key.destroyed`: the account was erased meanwhile.
 */
export interface AgentIdentifierSealer {
  seal(
    market: MarketContext,
    accountId: Id<'Account'>,
    identifier: CheckedIdentifier,
  ): Promise<Result<string, { readonly code: 'subject-key.destroyed' }>>;
}

/** Nest token of the {@link AgentIdentifierSealer}. */
export const AGENT_IDENTIFIER_SEALER = Symbol('AGENT_IDENTIFIER_SEALER');
