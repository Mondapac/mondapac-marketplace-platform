import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { filledIn, SELLER_SIGN_UP_RETENTION } from '../../domain/seller-sign-ups';
import type { SellerSignUpSources } from '../ports/seller-sign-up-sources';
import type { OpenSellerSignUp, SellerSignUpStore } from '../ports/seller-sign-up-store';

export interface SyncSellerSignUpsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly store: SellerSignUpStore;
  readonly sources: SellerSignUpSources;
  readonly clock: Clock;
}

export interface SellerSignUpSync {
  /** Sign-ups added, removed or changed from what identity says. */
  readonly copied: number;
  /** Sign-ups whose seller got further. */
  readonly moved: number;
  /** Parts an owner could not answer now; tried again next run. */
  readonly failed: number;
  /** Sign-ups past their 14 months. */
  readonly purged: number;
}

/** Sellers per read of their owners. */
const PAGE = 100;
/** Identity deletes a sign-up after 35 days, so an empty table starts there. */
const FIRST_RUN = { hours: 35 * 24 } as const;
/**
 * How far before the newest kept sign-up identity is read again: a sign-up is over within hours, so
 * this also covers one that went on after the job last ran.
 */
const READ_AGAIN = { hours: 48 } as const;

const logger = new Logger('SyncSellerSignUps');

/**
 * `reporting.sync-seller-sign-ups` (seller sign-up 4.2): keeps, per seller sign-up, when it reached
 * each stage up to the first sale. Rule `system`.
 *
 * 1. Deletes the sign-ups older than 14 months.
 * 2. Copies the recent sign-ups from identity, which keeps them 35 days.
 * 3. For the sign-ups whose seller has no sale yet, 100 at a time: asks sellers, catalog and
 *    reporting's own sales, and fills in the times that are new. A time once kept never moves, also
 *    when the seller's file is deleted.
 *
 * Safe to repeat, to overlap and to stop anywhere. A part that fails is logged by its reason, never
 * an id, and the rest goes on.
 */
export class SyncSellerSignUps extends UseCase<Record<string, never>, SellerSignUpSync, never> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.sync-seller-sign-ups',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SyncSellerSignUpsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<SellerSignUpSync, never>> {
    const now = this.deps.clock.now();
    let failed = 0;
    const attempt = async (part: string, work: () => Promise<string | null>): Promise<void> => {
      let reason: string | null;
      try {
        reason = await work();
      } catch (error) {
        // Its class only: a message can hold values.
        reason =
          error instanceof Error && /^[A-Za-z0-9_]{1,64}$/.test(error.constructor.name)
            ? `threw:${error.constructor.name}`
            : 'threw';
      }
      if (reason === null) return;
      failed += 1;
      logger.warn({
        msg: 'reporting.seller-sign-ups.part-failed',
        part,
        reason,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
    };

    // First: a later part that keeps failing must not keep these rows past their 14 months.
    let purged = 0;
    await attempt('purge', async () => {
      const oldest = now.toZonedDateTimeISO('UTC').subtract(SELLER_SIGN_UP_RETENTION).toInstant();
      purged = await this.unit(context, (store) =>
        store.purgeStartedBefore(context.market, oldest),
      );
      return null;
    });

    let copied = 0;
    await attempt('copy', async () => {
      const newest = await this.unit(context, (store) => store.newestStart(context.market));
      const since = newest === null ? now.subtract(FIRST_RUN) : newest.subtract(READ_AGAIN);
      const read = await this.deps.sources.startedSince(context, since, async (page) => {
        copied += await this.unit(context, (store) => store.keepStarted(context.market, page, now));
      });
      return read.ok ? null : read.error.code;
    });

    let moved = 0;
    let after: string | null = null;
    for (;;) {
      const from: string | null = after;
      const page: readonly OpenSellerSignUp[] = await this.unit(context, (store) =>
        store.openAfter(context.market, from, PAGE),
      );
      if (page.length > 0) {
        await attempt('progress', async () => {
          const read = await this.fillIn(context, page, now);
          if (!read.ok) return read.error.code;
          moved += read.value;
          return null;
        });
      }
      if (page.length < PAGE) break;
      after = page[page.length - 1]!.signUpId;
    }

    return ok({ copied, moved, failed, purged });
  }

  /** One page of sign-ups: the owners first (their own units), then one unit that writes. */
  private async fillIn(
    context: CallContext,
    page: readonly OpenSellerSignUp[],
    now: Temporal.Instant,
  ): Promise<Result<number, { readonly code: string }>> {
    const { market } = context;
    const sellerIds = page.map(({ sellerId }) => sellerId);
    const progress = await this.deps.sources.progressOf(context, sellerIds);
    if (!progress.ok) return progress;
    return ok(
      await this.unit(context, async (store) => {
        const sales = await store.firstSales(market, sellerIds);
        let moved = 0;
        for (const { signUpId, sellerId, times } of page) {
          const next = filledIn(times, {
            ...progress.value.get(sellerId),
            firstSale: sales.get(sellerId) ?? null,
          });
          if (next === null) continue;
          await store.keepTimes(market, signUpId, next, now);
          moved += 1;
        }
        return moved;
      }),
    );
  }

  private async unit<T>(
    context: CallContext,
    work: (store: SellerSignUpStore) => Promise<T>,
  ): Promise<T> {
    const run = await this.deps.unitOfWork.run<T, never>(context.market, async () =>
      ok(await work(this.deps.store)),
    );
    if (!run.ok) throw new Error('seller sign-ups: a unit failed');
    return run.value;
  }
}
