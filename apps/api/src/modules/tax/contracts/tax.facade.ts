import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { CommissionTaxTerms } from '../domain/commission-tax';

export type TaxFailure =
  | AccessDenied
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  /** Whether a seller is registered could not be read: the whole call is refused, never guessed. */
  | { readonly code: 'tax.seller-registration-unavailable' }
  /** The Market has no tax settings, or its rates could not be read: fail closed. */
  | { readonly code: 'tax.unavailable' };

/**
 * Who makes a supply, so whose registration decides its tax (ADR-0073 decisions 2 and 5). The caller
 * only names the supplier; `tax` reads the registration itself. `platform` is a delivery Mondapac
 * books: it never follows the seller. It takes the version's delivery rate whatever Mondapac's own status
 * is, because the tax adviser did not say how to work it out while Mondapac is not registered.
 */
export type TaxSupplier =
  { readonly kind: 'seller'; readonly sellerId: Id<'Seller'> } | { readonly kind: 'platform' };

/**
 * A seller's registration as `tax` read it. The period id is opaque: store it and echo it. Null
 * means the seller has no period: unknown, never "not registered", and taxed as if registered.
 */
export type SellerRegistration =
  | { readonly registered: boolean; readonly periodId: Id<'TaxRegistrationPeriod'> }
  | { readonly registered: null; readonly periodId: null };

/**
 * Mondapac's own registration as `tax` read it, with the opaque id of the period that says so. Null
 * means no period is recorded for now: unknown, never "not registered".
 */
export type OwnRegistration =
  | { readonly registered: boolean; readonly periodId: Id<'TaxOwnRegistration'> }
  | { readonly registered: null; readonly periodId: null };

/** One line to work the tax of. */
export interface TaxLineInput {
  /** The line amount in minor units, never negative. */
  readonly amount: bigint;
  readonly taxInclusive: boolean;
  /** A tax category code of the Market, or null. */
  readonly categoryCode: string | null;
  readonly supplier: TaxSupplier;
}

export interface TaxLineAnswer {
  readonly rateBps: number;
  readonly tax: bigint;
  readonly net: bigint;
  readonly gross: bigint;
}

export interface TaxAnswer {
  /** The rate version used: its id, or null for the Market's built-in rates. */
  readonly strategyId: Id<'TaxStrategy'> | null;
  /** One answer per input line, in the same order. */
  readonly lines: readonly TaxLineAnswer[];
  /** The registration used for each seller among the suppliers, for the caller to freeze. */
  readonly registrations: ReadonlyMap<Id<'Seller'>, SellerRegistration>;
  /** Mondapac's own registration at the same instant, for the caller to freeze. */
  readonly own: OwnRegistration;
  /**
   * The tax on Mondapac's commission of an order placed now, for the caller to freeze. Null: none.
   * The ledger later uses exactly this, never the rate, the rule or the status of that day.
   */
  readonly commission: CommissionTaxTerms | null;
}

/** The rate of each asked tax category under the rates in force (see `categoryRates`). */
export interface CategoryRatesAnswer {
  /** One rate per asked code, in the same order, in basis points. */
  readonly ratesBps: readonly number[];
}

/** One refunded part of an order line: units at positions `[unitsBefore, unitsBefore + units)`. */
export interface RefundLineInput {
  /** The line tax frozen at placement, in minor units. */
  readonly tax: bigint;
  /** The line's quantity. */
  readonly quantity: number;
  /** Units of the line already refunded before this refund. */
  readonly unitsBefore: number;
  /** Units refunded now, at least 1. */
  readonly units: number;
  /**
   * What the buyer paid for the whole line, at least its tax, when that amount holds the tax; null
   * when the tax is on top. The caller gives back `floor(paid × k / quantity)` for the first k units.
   */
  readonly paid: bigint | null;
}

/** One refunded part of an amount-based charge (the flat shipping fee). */
export interface RefundChargeInput {
  /** The charge's tax frozen at placement. */
  readonly tax: bigint;
  /** The charge's gross (what the customer paid for it, tax included). */
  readonly gross: bigint;
  /** The cumulative refunded gross of the charge before and after this refund. */
  readonly before: bigint;
  readonly after: bigint;
}

export interface RefundTaxAnswer {
  /** The tax this refund reverses, one per input, in the same order. */
  readonly lines: readonly bigint[];
  readonly charges: readonly bigint[];
}

/**
 * What `ordering` and `promotions` call. Each method takes the caller's `CallContext` unchanged and
 * is not exposed over HTTP.
 */
export interface TaxFacade {
  /**
   * The tax of up to 200 lines under the Market's rates in force now, each by its supplier. One
   * reading of the clock serves the whole call.
   */
  calculateTax(
    context: CallContext,
    lines: readonly TaxLineInput[],
  ): Promise<Result<TaxAnswer, TaxFailure>>;

  /**
   * The rate of up to 200 tax category codes of the Market (null = no category) under the rates
   * in force now, for goods the signed-in seller sells: all 0 when that seller is not registered.
   * The seller is the session's, never an input. Rates only. An unknown code is `validation.failed`;
   * unreadable rates are `tax.unavailable`.
   */
  categoryRates(
    context: CallContext,
    codes: readonly (string | null)[],
  ): Promise<Result<CategoryRatesAnswer, TaxFailure>>;

  /**
   * The tax a refund reverses (tax design 4.8), from the frozen values only: never from a current
   * price or rate. Up to 200 lines and 10 charges.
   */
  reverseRefundTax(
    context: CallContext,
    input: {
      readonly lines: readonly RefundLineInput[];
      readonly charges: readonly RefundChargeInput[];
    },
  ): Promise<Result<RefundTaxAnswer, TaxFailure>>;
}

/** Nest token of the {@link TaxFacade}, provided by `TaxModule`. */
export const TAX_FACADE = Symbol('TAX_FACADE');
