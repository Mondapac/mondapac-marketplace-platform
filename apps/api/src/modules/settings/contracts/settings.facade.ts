import type { CallContext, Money, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { TaxSecondAdminRule } from '../domain/tax-control';
import type { LawRule, LawRuleValues } from '../domain/law-rules';
import type { CartMode, TaxReportPeriod } from '../domain/definitions';
import type { AgentsSettings } from '../application/use-cases/read-agents-settings.use-case';
import type { FoodDataSettings } from '../application/use-cases/read-food-data-settings.use-case';
import type { OfferReviewPolicySettings } from '../application/use-cases/read-offer-review-policy.use-case';
import type { OrderAcceptanceSettings } from '../application/use-cases/read-order-acceptance.use-case';
import type { OrderAlertsSettings } from '../application/use-cases/read-order-alerts.use-case';
import type { StoreHoursLimitsSettings } from '../application/use-cases/read-store-hours-limits.use-case';
import type { SignInMethodsSettings } from '../application/use-cases/read-sign-in-methods.use-case';
import type { InvoiceIssuer } from '../application/use-cases/read-invoice-issuer.use-case';
import type { ReviewsStoredSettings } from '../application/use-cases/read-reviews-settings.use-case';

export type {
  AgentsSettings,
  FoodDataSettings,
  InvoiceIssuer,
  OfferReviewPolicySettings,
  OrderAcceptanceSettings,
  OrderAlertsSettings,
  ReviewsStoredSettings,
  SignInMethodsSettings,
  StoreHoursLimitsSettings,
};

/** The two limits of the Offer review queue backlog alert (whole numbers, both at least 1). */
export interface OfferQueueBacklogLimits {
  /** Offers waiting in the queue above which the alert is raised. */
  readonly count: number;
  /** Business hours the oldest waiting Offer may wait before the alert is raised. */
  readonly hours: number;
}

/** A law and tax rule as it applies now (ADR-0076). */
export interface LawRuleAnswer<R extends LawRule> {
  readonly values: LawRuleValues[R];
  /** The change that says so, for a record that names its rule; null: the Market's configuration. */
  readonly versionId: string | null;
}

/** A law and tax rule from a moment on, until the next one starts. */
export interface LawRuleSince<R extends LawRule> {
  /** Null: the Market has no such rule. */
  readonly values: LawRuleValues[R] | null;
  /** Null: the Market's configuration, from the beginning. */
  readonly since: Temporal.Instant | null;
}

/**
 * What other modules read from the settings store (ADR-0026 decision 2). Each method carries the
 * caller's `CallContext` unchanged and answers for its Market alone.
 */
export interface SettingsFacade {
  /**
   * How many days a seller gets for a new difference with the register (ADR-0073 decisions 3.1 and
   * 6.2), for an admin's own request or the system actor. Never an error: unreadable is 0. Read before
   * the caller's unit; a deadline that is stored never moves with it.
   */
  taxDifferenceDays(context: CallContext): Promise<number>;

  /**
   * The period a tax report opens on (Tax settings), for an admin's own request. Never an error: one
   * that cannot be read is the default.
   */
  taxReportPeriod(context: CallContext): Promise<TaxReportPeriod>;

  /**
   * Whether a sensitive tax change needs a second admin and who counts as one (decision 10.2), for the
   * module that owns the change; `secondAdminIssue` judges with it. Never an error: a setting that
   * cannot be read is on, and admins that cannot be read are none. Read before the caller's unit.
   */
  taxSecondAdmin(context: CallContext): Promise<TaxSecondAdminRule>;

  /**
   * A law and tax rule as it applies now (ADR-0076), for any caller including the system actor. A null
   * value: the Market has no such rule. `access.unavailable` when it cannot be read or is damaged: do
   * then nothing the rule would have to allow, and never fall back to a value of your own. Read before
   * the caller's unit, at the moment the rule is said to apply, and keep what was decided with it.
   */
  lawRule<R extends LawRule>(
    context: CallContext,
    rule: R,
  ): Promise<Result<LawRuleAnswer<R> | null, { readonly code: 'access.unavailable' }>>;

  /**
   * The company Mondapac's own invoices are from (tax 3.5), for the system actor of the job that issues
   * them. Null: its legal name or number is not set in Business details, so no invoice can be issued.
   * `access.unavailable`: it could not be read. Read before the caller's unit.
   */
  invoiceIssuer(
    context: CallContext,
  ): Promise<Result<InvoiceIssuer | null, { readonly code: 'access.unavailable' }>>;

  /**
   * What a law and tax rule said and says, the oldest first and never empty, for an admin's report of
   * past days. A change still to come is left out. `access.unavailable` as in {@link lawRule}, also for
   * one damaged version of the past.
   */
  lawRuleTimeline<R extends LawRule>(
    context: CallContext,
    rule: R,
  ): Promise<Result<readonly LawRuleSince<R>[], { readonly code: 'access.unavailable' }>>;

  /**
   * The Market's Agents settings (ADR-0045 decision 9), for any caller including the system actor
   * of a job. Never an error: a store that cannot be read, a refusal or a throw answers every safe
   * value (module off, payouts off). An anonymous caller (the join) may use only `enabled` and the
   * code lifetimes; the rates, payout switches and amounts never reach an anonymous answer.
   */
  agentsSettings(context: CallContext): Promise<AgentsSettings>;

  /**
   * The Market's Allergen data entry settings (diet and allergen plan, DA1): the two entry method
   * switches, whether the label reading can work now (`labelReadReady`), the computed label thresholds and the "free from" coverage, for any caller including
   * the system actor. Never an error: an unreadable store, a refusal or a throw answers every safe
   * value (both methods off, no "low" label on a guess, "free from" only at 100 %) with
   * `readable` false.
   */
  foodDataSettings(context: CallContext): Promise<FoodDataSettings>;

  /**
   * Whether each buyer sign-in provider is switched on in the Market, for any caller. Never an
   * error: an unreadable store, a refusal or a throw answers every provider off (the email ways
   * have no switch and always work).
   */
  signInMethods(context: CallContext): Promise<SignInMethodsSettings>;

  /**
   * Whether the AI description writer is on in the Market (AIS-03). Never an error: a store that
   * cannot be read answers off (ADR-0019 R8). Its models are the Market's list for the write task
   * type, read by the gateway.
   */
  aiDescriptionWriter(context: CallContext): Promise<{ readonly enabled: boolean }>;

  /**
   * The Market's Cart mode (`multi-store` or `single-store`), for any caller (guest, customer,
   * panel user). Never an error: a store that cannot be read, a refusal or a throw answers
   * `multi-store`, today's behaviour (ADR-0026 decision 5).
   */
  cartMode(context: CallContext): Promise<CartMode>;

  /**
   * The Market's monthly revenue target (null: none set), for a caller holding
   * `settings.monthly-revenue-target.view` (else `access.denied`). A store that cannot be read is
   * `access.unavailable`, never "no target".
   */
  monthlyRevenueTarget(context: CallContext): Promise<Result<Money | null, AccessDenied>>;

  /**
   * The Market's Offer review policy (ADR-0051), for any caller. Never an error: a refusal or a
   * throw answers the safe policy (every Offer waits for an admin; ADR-0026 decision 5).
   */
  offerReviewPolicy(context: CallContext): Promise<OfferReviewPolicySettings>;

  /**
   * The limits of the Offer review queue backlog alert, for the system actor of a worker job. Null
   * when the store cannot be read or a refusal or throw happens: the alert then acts on no guess.
   */
  offerQueueBacklogLimits(context: CallContext): Promise<OfferQueueBacklogLimits | null>;

  /**
   * The Market's Order acceptance settings (seller accept flow, phase 2), for the system actor of
   * the payment confirmation and the deadline jobs. Null when the store cannot be read, a stored
   * value is invalid, or a refusal or throw happens: ordering then acts on no guess.
   */
  orderAcceptance(context: CallContext): Promise<OrderAcceptanceSettings | null>;

  /**
   * The Market's limits of store hours and status (ADR-0064 decision 10), for a request of the
   * Market; the system actor is refused. Null when they cannot be read, one is invalid or the
   * Market has none: the caller then refuses the change, or the choice at checkout, on no guess.
   */
  storeHoursLimits(context: CallContext): Promise<StoreHoursLimitsSettings | null>;

  /**
   * Within how many business days a seller's application is answered (ADR-0071 decision 5), for a
   * request of the Market; the system actor is refused. Null when it cannot be read, is invalid or
   * the Market has none: `sellers` then promises no time.
   */
  sellerAnswerDays(context: CallContext): Promise<number | null>;

  /**
   * Whether sellers who left their application unfinished are reminded by mail (seller sign-up journey PR
   * 4.1), for the system actor only. False when it is off, refused or cannot be read.
   */
  sellerApplicationReminders(context: CallContext): Promise<boolean>;

  /**
   * The Market's Order alerts (panel sound phase 1), for a signed-in seller user: how the seller
   * panel rings for a waiting order. Never an error: a store that cannot be read, a refusal or a
   * throw answers the launch settings, so orders go on ringing.
   */
  orderAlerts(context: CallContext): Promise<OrderAlertsSettings>;

  /**
   * The Market's stored buyer reviews settings (reviews v2 phase 0), `code -> value`, for any
   * caller including the system actor. A code with no row is absent (reviews uses its Market
   * config value). Null when the store cannot be read, or on a refusal or throw: reviews then
   * fails closed as unavailable.
   */
  reviewsSettings(context: CallContext): Promise<ReviewsStoredSettings | null>;

  /**
   * The Market's live blocked words that act in reviews and seller replies (unified blocked words
   * phase 2: every word whose category's reviews action is not `off`), any language, folded, for
   * the profanity check of a buyer's review and of a seller's reply; never to be shown. Since
   * phase 2 a store that cannot be read answers this server's last snapshot, or the Market file's
   * list. Null only on a refusal or throw: reviews then fails closed as unavailable.
   */
  reviewsBlockedWords(context: CallContext): Promise<readonly string[] | null>;
}

export const SETTINGS_FACADE = Symbol('SETTINGS_FACADE');
