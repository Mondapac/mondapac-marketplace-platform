import { ok, type Temporal } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  newlyDeleted,
  type RetentionCounters,
} from '../../../platform/retention/retention-periods';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { AreaWaitingStore } from '../application/ports/area-waiting';
import type { TaxEvidenceRepository } from '../application/ports/tax-evidence';
import { confirmedBefore } from '../domain/area-waiting';

/** What a shorter period deletes of the sellers' files (ADR-0076). */
export function registerSellerRetentionCounters(deps: {
  readonly markets: MarketRegistry;
  readonly unitOfWork: UnitOfWork;
  readonly evidence: Pick<TaxEvidenceRepository, 'endedBefore'>;
  readonly waiting: Pick<AreaWaitingStore, 'countOver'>;
  readonly counters: RetentionCounters;
}): true {
  const { markets, unitOfWork, evidence, waiting, counters } = deps;
  counters.register('area-waiting-list', async ({ market }, change, limit) => {
    const { from, to } = newlyDeleted(change, ({ months }, at) => confirmedBefore(at, months));
    // A longer period deletes nothing new.
    if (from !== null && to.epochMilliseconds <= from.epochMilliseconds) return 0;
    const over = (before: Temporal.Instant) =>
      waiting.countOver(market, { confirmedBefore: before }, limit);
    const counted = await unitOfWork.run<number, never>(
      market,
      async () => {
        const all = await over(to);
        return ok(from === null || all >= limit ? all : all - (await over(from)));
      },
      { readOnly: true },
    );
    return counted.ok ? counted.value : null;
  });
  counters.register('tax-status-evidence', async ({ market }, change, limit) => {
    const { from, to } = newlyDeleted(change, ({ retentionDays }, at) =>
      at.subtract({ hours: 24 * retentionDays }),
    );
    const ended = async (before: Temporal.Instant) =>
      (await evidence.endedBefore(market, before, limit)).length;
    const counted = await unitOfWork.run<number, never>(
      market,
      async () => {
        const all = await ended(to);
        return ok(from === null || all >= limit ? all : all - (await ended(from)));
      },
      { readOnly: true },
    );
    return counted.ok ? counted.value : null;
  });
  // Which applications are due depends on what identity, catalog, pricing and certification say of each: not counted.
  counters.register('seller-applications', ({ market }) =>
    Promise.resolve(
      markets.get(market.marketId).sellers?.applicationRetention?.purge === true ? null : 0,
    ),
  );
  return true;
}
