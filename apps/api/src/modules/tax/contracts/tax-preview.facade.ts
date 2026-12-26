import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { TaxFailure } from './tax.facade';

/** One line whose price already contains its tax (a tax-inclusive price of the Market). */
export interface IncludedTaxLineInput {
  /** The line amount in minor units, tax included, never negative. */
  readonly amount: bigint;
  /** A tax category code of the Market, as `catalog.offerTaxCategories` answers it. */
  readonly categoryCode: string;
  /** The seller of the line, from the stored Offer; never from a request. */
  readonly sellerId: Id<'Seller'>;
}

/** The one figure the preview gives: no rate, no strategy and no answer per line. */
export interface IncludedTaxAnswer {
  /** The sum of the tax inside each line, in minor units; each line is rounded as at checkout. */
  readonly tax: bigint;
}

/**
 * What `cart` calls, for a guest or a signed-in customer. FOR DISPLAY ONLY: `ordering` works out
 * the tax of an order itself (`TaxFacade.calculateTax`) and never reads this figure. Kept apart
 * from {@link TaxFacade} so that a guest's request can reach this one read and nothing else of tax
 * (`test/contracts/tax-preview-callers.contract.spec.ts`). Not exposed over HTTP.
 */
export interface TaxPreviewFacade {
  /**
   * The tax included in up to 200 lines under the Market's strategy in force now. More lines, or a
   * category the Market does not know, refuse the whole call (`validation.failed`); an unreadable
   * strategy is `tax.unavailable` and an unreadable seller registration
   * `tax.seller-registration-unavailable`. A line of a seller who is not registered includes no
   * tax. The caller then shows no figure: it never guesses one.
   */
  includedTax(
    context: CallContext,
    lines: readonly IncludedTaxLineInput[],
  ): Promise<Result<IncludedTaxAnswer, TaxFailure>>;
}

/** Nest token of the {@link TaxPreviewFacade}, provided by `TaxModule`. */
export const TAX_PREVIEW_FACADE = Symbol('TAX_PREVIEW_FACADE');
