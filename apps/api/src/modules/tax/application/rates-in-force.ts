import { err, ok } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import { tableOf, type RateTable } from '../domain/rate-version';
import type { TaxSettings } from './ports/tax-policy';
import type { TaxDependencies } from './tax-dependencies';

export interface RatesInForce {
  /** The version, or null for the Market's built-in rates. */
  readonly versionId: Id<'TaxStrategy'> | null;
  readonly rates: RateTable;
}

/**
 * The rates in force at one instant, in a read-only unit of its own. The caller reads the clock once
 * and uses that instant for the sellers' registrations too (ADR-0073 decision 1.6). A failed read
 * or damaged rates are `tax.unavailable`: a rate is never guessed.
 */
export function ratesInForce(
  deps: TaxDependencies,
  market: MarketContext,
  settings: TaxSettings,
  instant: Temporal.Instant,
): Promise<Result<RatesInForce, { readonly code: 'tax.unavailable' }>> {
  return deps.unitOfWork.run<RatesInForce, { readonly code: 'tax.unavailable' }>(
    market,
    async () => {
      try {
        const version = await deps.versions.inForceAt(market, instant);
        if (version === null) return ok({ versionId: null, rates: settings.builtIn });
        const rates = tableOf(version, settings.builtIn);
        if (rates !== null) return ok({ versionId: version.id, rates });
      } catch {
        // Falls through: the caller refuses.
      }
      return err({ code: 'tax.unavailable' } as const);
    },
    { readOnly: true },
  );
}
