import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** A seller's stored rule for one action. */
export interface StepUpPolicyRow {
  readonly actionKey: string;
  readonly required: boolean;
  readonly updatedAt: Temporal.Instant;
}

/**
 * The seller's per-action rules and the fresh-code proofs of sessions (seller OTP policy). Every
 * method runs in the caller's open unit and takes the `MarketContext` only.
 */
export interface StepUpRepository {
  /** The seller's stored rules; an action without a row has its default. */
  policiesOf(market: MarketContext, sellerId: Id<'Seller'>): Promise<readonly StepUpPolicyRow[]>;

  /** The stored value for one action, or null when the seller never set one. */
  policyOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    actionKey: string,
  ): Promise<boolean | null>;

  /** Stores the rule (insert, or update with the version bumped). */
  savePolicy(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    actionKey: string,
    required: boolean,
    updatedBy: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<void>;

  /**
   * When a code last covered this action in this session, or null. Only a proof given for the same
   * `subject` counts (left out: only one without a subject), as {@link takeProof} takes it.
   */
  proofOf(
    market: MarketContext,
    sessionId: Id<'Session'>,
    actionKey: string,
    subject?: string,
  ): Promise<Temporal.Instant | null>;

  /**
   * Takes the proof of this session for this action away (issue #491, single use): deletes the
   * row and answers when its code was verified, or null when there was none. Only the proof of the
   * same `subject` is taken (left out: only one without a subject). Two units that take the same
   * proof are serialised on its row, and only one of them gets it.
   */
  takeProof(
    market: MarketContext,
    sessionId: Id<'Session'>,
    actionKey: string,
    subject?: string,
  ): Promise<Temporal.Instant | null>;

  /**
   * Records that a code was verified now for this action in this session, for `subject` alone when
   * given. A session holds one proof per action: the new one replaces the last, subject included.
   */
  recordProof(
    market: MarketContext,
    sessionId: Id<'Session'>,
    actionKey: string,
    now: Temporal.Instant,
    subject?: string,
  ): Promise<void>;
}

export const STEP_UP_REPOSITORY = Symbol('STEP_UP_REPOSITORY');
