import { Module, type DynamicModule, type Type } from '@nestjs/common';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';

// How long records are kept (ADR-0076). The periods are law rules: `settings` keeps them, an admin
// changes them, and each module deletes its own records by them. A port here because `identity` imports
// no module and the counts below run the other way.

/** Every rule that says when records are deleted, with its values. */
export interface RetentionValues {
  /** The evidence of a seller's GST status, after its period ended. */
  readonly 'tax-status-evidence': { readonly retentionDays: number };
  /** The file of a seller that was never approved, after the last work on it. */
  readonly 'seller-applications': {
    readonly unfinishedMonths: number;
    readonly rejectedMonths: number;
  };
  /** An address on the waiting list of areas without sellers, from the day it was confirmed. */
  readonly 'area-waiting-list': { readonly months: number };
  /** The one-way mark of a deleted customer's address, from the deletion. */
  readonly 'email-mark': { readonly days: number };
  readonly 'sign-in-records': { readonly days: number };
  /** An account whose address was never verified, after its latest sign-up. */
  readonly 'unverified-accounts': { readonly days: number };
  /** What a buyer looked at: signed in, and as a guest. */
  readonly behaviour: { readonly accountMonths: number; readonly guestDays: number };
  /** Buyers' reports of a wrong diet label. */
  readonly 'diet-reports': { readonly years: number };
  /** The files of the month end packages, from the day each was made. */
  readonly 'accounting-packages': { readonly years: number };
}
export type RetentionRule = keyof RetentionValues;

export interface RetentionPeriods {
  /**
   * What a clean-up deletes by now, for the system actor. Null: delete nothing, because the Market has
   * no period, the rule is on hold, or it is damaged or cannot be read. It opens a unit of its own: ask
   * before every batch and never inside one, so that a new hold stops the next batch.
   */
  toDeleteBy<R extends RetentionRule>(
    context: CallContext,
    rule: R,
  ): Promise<RetentionValues[R] | null>;

  /**
   * Whether the records of the rule must stay although something else is about to delete them with it, for
   * the system actor. True: on hold, or that cannot be read. A Market with no period holds nothing. Asked
   * like {@link toDeleteBy}: before every batch, never inside a unit.
   */
  mustKeep(context: CallContext, rule: RetentionRule): Promise<boolean>;

  /**
   * The period in force whatever is on hold, for reads and for an expiry that is stored. A null value:
   * the Market has none. Never a reason to delete.
   */
  inForce<R extends RetentionRule>(
    context: CallContext,
    rule: R,
  ): Promise<Result<RetentionValues[R] | null, { readonly code: 'access.unavailable' }>>;
}

export const RETENTION_PERIODS = Symbol('RETENTION_PERIODS');
/** The implementation, as the module passed to {@link RetentionModule} exports it. */
export const RETENTION_PERIODS_SOURCE = Symbol('RETENTION_PERIODS_SOURCE');

/**
 * Global: exports the port's token only. `app.module.ts` passes the module that provides and exports
 * the source (`settings`), so `platform/` imports no module.
 */
@Module({})
export class RetentionModule {
  static register(source: Type): DynamicModule {
    return {
      module: RetentionModule,
      global: true,
      imports: [source],
      providers: [{ provide: RETENTION_PERIODS, useExisting: RETENTION_PERIODS_SOURCE }],
      exports: [RETENTION_PERIODS],
    };
  }
}

/** A shorter period and what it takes over from, on the day it would start. */
export interface RetentionChange<R extends RetentionRule = RetentionRule> {
  /** Null: nothing is deleted today, because there is no period or it is on hold. */
  readonly before: RetentionValues[R] | null;
  readonly after: RetentionValues[R];
  readonly at: Temporal.Instant;
}

/**
 * Counts the records of today that a shorter period would delete on its first day, in a read-only unit
 * of its own. At most `limit`; null: not known.
 */
export type RetentionCounter<R extends RetentionRule = RetentionRule> = (
  context: CallContext,
  change: RetentionChange<R>,
  limit: number,
) => Promise<number | null>;

/** The counters of this server; one instance. Modules register theirs when they are built. */
export class RetentionCounters {
  private readonly counters = new Map<RetentionRule, RetentionCounter<never>>();
  /** The counts under way on this server, by Market and rule. */
  readonly running = new Set<string>();

  register<R extends RetentionRule>(rule: R, counter: RetentionCounter<R>): void {
    if (this.counters.has(rule)) throw new Error(`retention: "${rule}" is counted twice`);
    this.counters.set(rule, counter);
  }

  get<R extends RetentionRule>(rule: R): RetentionCounter<R> | undefined {
    return this.counters.get(rule) as RetentionCounter<R> | undefined;
  }
}

/**
 * The ages of the records a shorter period deletes on its first day: before `to`, and not before
 * `from`, because the period it takes over from deletes those anyway. `from` null: everything older.
 */
export function newlyDeleted<R extends RetentionRule>(
  { before, after, at }: RetentionChange<R>,
  cutoffOf: (values: RetentionValues[R], at: Temporal.Instant) => Temporal.Instant,
): { readonly from: Temporal.Instant | null; readonly to: Temporal.Instant } {
  return { from: before === null ? null : cutoffOf(before, at), to: cutoffOf(after, at) };
}
