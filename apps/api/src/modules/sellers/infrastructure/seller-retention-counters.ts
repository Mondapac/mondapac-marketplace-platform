import { ok, type Temporal } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  newlyDeleted,
  type RetentionCounters,
} from '../../../platform/retention/retention-periods';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { TaxEvidenceRepository } from '../application/ports/tax-evidence';

/** What a shorter period deletes of the sellers' files (ADR-0076). */
export function registerSellerRetentionCounters(deps: {
  readonly markets: MarketRegistry;
  readonly unitOfWork: UnitOfWork;
  readonly evidence: Pick<TaxEvidenceRepository, 'endedBefore'>;
  readonly counters: RetentionCounters;
}): true {
  const { markets, unitOfWork, evidence, counters } = deps;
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
