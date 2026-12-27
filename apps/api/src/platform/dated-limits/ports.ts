import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  MarketContext,
  Temporal,
} from '@mondapac/shared-kernel';
import type { ConsumedStepUp, StepUpProofConsumer } from '../authz';
import type { UnitOfWork } from '../unit-of-work/unit-of-work';
import type { LimitDefinition, LimitVersion } from './limit';

/** The table of one module's limits. Every call runs in the caller's open unit. */
export interface LimitRepository<S extends string> {
  /** Queues the writers of the Market, the first one included; held until the unit ends. */
  lock(market: MarketContext, at: Temporal.Instant): Promise<void>;
  /** Every change that is not cancelled. A failed read throws. */
  live(market: MarketContext): Promise<readonly LimitVersion<S>[]>;
  /** The newest changes first, the cancelled ones included. */
  latest(market: MarketContext, limit: number): Promise<readonly LimitVersion<S>[]>;
  find(market: MarketContext, id: Id<'LimitVersion'>): Promise<LimitVersion<S> | null>;
  insert(market: MarketContext, version: LimitVersion<S>): Promise<void>;
  /** Both throw `StaleAggregateError` when the row is not in the state the change needs. */
  approve(
    market: MarketContext,
    change: Pick<LimitVersion<S>, 'id'> & {
      readonly approvedAt: Temporal.Instant;
      readonly approvedBy: Id<'Account'>;
      readonly startsAt: Temporal.Instant;
    },
  ): Promise<void>;
  cancel(
    market: MarketContext,
    change: Pick<LimitVersion<S>, 'id'> & {
      readonly cancelledAt: Temporal.Instant;
      readonly cancelledBy: Id<'Account'>;
      readonly cancelReason: string;
    },
  ): Promise<void>;
}

/** One decision, for the module's audit row (which also writes its security event). */
export interface LimitDecision<S extends string> {
  readonly kind: 'requested' | 'approved' | 'cancelled';
  /** The row after the decision. */
  readonly version: LimitVersion<S>;
  /** The amount in force at the decision. */
  readonly inForce: bigint;
  readonly stepUp: ConsumedStepUp;
}

/** What the flow of one module's limits needs. */
export interface LimitDependencies<S extends string> {
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly stepUp: StepUpProofConsumer;
  readonly repository: LimitRepository<S>;
  readonly definitions: readonly LimitDefinition<S>[];
  /** The amount of the Market file; null: this Market has no such limit, and it is not shown. */
  readonly fileAmount: (market: MarketContext, setting: S) => bigint | null;
  /** Null: the module is not set up in this Market, and its limits cannot be shown. */
  readonly currency: (market: MarketContext) => string | null;
  /** The subject-bound, locked admin actions of the module. */
  readonly stepUpActions: {
    readonly change: string;
    readonly cancel: string;
    /** Only for a module with a limit that needs a second admin. */
    readonly approve?: string;
  };
  /** Records the decision inside the open unit; a throw rolls it back. */
  readonly record: (context: CallContext, decision: LimitDecision<S>) => Promise<void>;
  /** Display names; unknown is absent, never a throw. */
  readonly namesOf: (
    context: CallContext,
    ids: readonly Id<'Account'>[],
  ) => Promise<ReadonlyMap<string, string>>;
  /**
   * The admins who count as one of two (identity's `settledPlatformAdmins`), null when they cannot be
   * read. Only for a module with a limit that needs a second admin.
   */
  readonly settledAdmins?: (context: CallContext) => Promise<readonly Id<'Account'>[] | null>;
  /**
   * A rule between limits, for example a lowest price below the highest: a code, or null. It gets every
   * amount each other limit has now or will have.
   */
  readonly conflictOf?: (
    setting: S,
    amount: bigint,
    others: (setting: S) => readonly bigint[],
  ) => string | null;
}
