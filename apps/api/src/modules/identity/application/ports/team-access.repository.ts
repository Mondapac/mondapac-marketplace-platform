import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** A store reached a team access revision: at its creation, or by its owner's confirmation. */
export interface TeamAccessStep {
  readonly sellerId: Id<'Seller'>;
  readonly revision: number;
  /** The Seller Owner who confirmed; null for a store created at this revision. */
  readonly confirmedBy: Id<'Account'> | null;
  readonly reachedAt: Temporal.Instant;
}

/**
 * How far each store has accepted the keys its default roles gained (seller panel upgrade 0.3;
 * Hassan R15). A store without a step is at revision 0: its members keep the roles' original keys.
 * "Pending" is not stored: it is a role addition above the store's revision, so a new addition
 * reaches every store's owner without a row per store. Runs in the caller's open unit.
 */
export interface TeamAccessRepository {
  /** The highest revision the store reached; 0 when it reached none. */
  revisionOf(market: MarketContext, sellerId: Id<'Seller'>): Promise<number>;

  /** Appends a step; false when the store already has one for this revision. */
  add(market: MarketContext, step: TeamAccessStep): Promise<boolean>;
}

/** Nest token of the {@link TeamAccessRepository}. */
export const TEAM_ACCESS_REPOSITORY = Symbol('TEAM_ACCESS_REPOSITORY');
