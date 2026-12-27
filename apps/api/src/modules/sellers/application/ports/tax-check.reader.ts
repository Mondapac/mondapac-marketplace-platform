import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { RecheckLoad } from '../../domain/register-recheck';
import type { OpenTaxCheck } from '../../domain/tax-check';

/**
 * Reads across the approved sellers of a Market for the monthly register check and its queue (tax
 * section PR 1.2). Every method runs in the open unit.
 */
export interface TaxCheckReader {
  /**
   * The open checks at `now`, unordered, of `sellerIds` or of every approved seller. They stand on the
   * number and the period the seller has now, as the buying gate does.
   */
  openChecks(
    market: MarketContext,
    now: Temporal.Instant,
    sellerIds: readonly Id<'Seller'>[] | null,
  ): Promise<readonly OpenTaxCheck[]>;

  /** How many sellers are approved and what the job has asked lately. */
  recheckLoad(market: MarketContext, now: Temporal.Instant): Promise<RecheckLoad>;

  /**
   * Approved sellers the register has not answered about since `answeredBefore` and that nobody asked
   * about since `triedBefore`: the ones never asked first, then the longest ago, and last the ones asked
   * since `answeredBefore` without an answer, so that a number the register never answers for does not
   * take the turn of the others. None while a decision about the seller is in progress.
   */
  dueForRecheck(
    market: MarketContext,
    due: {
      readonly answeredBefore: Temporal.Instant;
      readonly triedBefore: Temporal.Instant;
      /** Sellers the run is done with. */
      readonly except: readonly Id<'Seller'>[];
      readonly limit: number;
    },
  ): Promise<readonly Id<'Seller'>[]>;
}

export const TAX_CHECK_READER = Symbol('TAX_CHECK_READER');
