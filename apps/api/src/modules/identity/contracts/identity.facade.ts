import type { CallContext, Id, Population, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { StepUpFailure } from './step-up';
import type {
  AdminPasswordResetFailure,
  CustomerSecurityFailure,
  CustomerSessionsView,
  CustomerSignInsPage,
  CustomerSignInsRequest,
} from './customer-security';

export type {
  AdminPasswordResetFailure,
  CustomerSecurityFailure,
  CustomerSessionFact,
  CustomerSessionsView,
  CustomerSignInFact,
  CustomerSignInsPage,
  CustomerSignInsRequest,
} from './customer-security';
export { CUSTOMER_SIGN_IN_RESULTS, type CustomerSignInResult } from './customer-security';

/**
 * Who the calling actor is (identity design 8.1 `describeActor`): ids and codes only, never a
 * name or an email. The role and the seller's access state are read from slice 5, the effective
 * permission keys from slice 8a-1 (sorted); `secondFactorActive` says whether the account's second
 * factor is active (slice 7b).
 */
export interface ActorDescription {
  readonly accountId: Id<'Account'>;
  readonly population: Population;
  readonly sellerId: Id<'Seller'> | null;
  readonly roleId: string | null;
  readonly permissionKeys: readonly string[];
  readonly sellerAccessState: string | null;
  readonly secondFactorActive: boolean;
  /**
   * The holder's own IANA time zone (panel preferences), or null when none was chosen. A day a
   * panel writes is read in it, the Market's zone being the fallback (ADR-0005). Optional for
   * callers built before it existed.
   */
  readonly timezone?: string | null;
}

/** Why {@link IdentityFacade.confirmSecondFactor} refused. Codes and field paths only. */
export type ConfirmSecondFactorFailure =
  | AccessDenied
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  | { readonly code: 'second-factor.invalid' }
  | { readonly code: 'second-factor.locked'; readonly retryAfterSeconds: number }
  /** The account has no active second factor. */
  | { readonly code: 'second-factor.unavailable' }
  | { readonly code: 'session.invalid' }
  | { readonly code: 'access.unavailable' };

/** The seller an account works for, and its role (8.1 `membershipOf`); null when none. */
export type SellerMembershipSummary = {
  readonly sellerId: Id<'Seller'>;
  readonly roleId: Id<'Role'> | null;
} | null;

/** Whose address {@link IdentityFacade.contactEmailOf} reads. */
export type ContactEmailTarget =
  | { readonly kind: 'customer'; readonly accountId: Id<'Account'> }
  | { readonly kind: 'seller-owner'; readonly sellerId: Id<'Seller'> };

/** Which members of a seller's team count: the active ones, or those of any state (removed too). */
export type TeamMembersAsked = 'active' | 'ever';

export type CustomerOwnSellersFailure = AccessDenied | { readonly code: 'validation.failed' };

/** An active customer account of the context's Market ({@link IdentityFacade.customerAccountOf}). */
export interface CustomerAccountRef {
  readonly accountId: Id<'Account'>;
}

/** Why {@link IdentityFacade.customerAccountOf} could not answer; the caller fails closed. */
export type CustomerAccountOfFailure = AccessDenied | { readonly code: 'access.unavailable' };

/**
 * One customer of {@link IdentityFacade.customerAccountSummaries}. The name and the address are
 * PERSONAL DATA for the admin who asked: no module logs them or puts them in an event, an audit
 * row, a cache, an outbox or an error body, and they are rendered as escaped text only.
 */
export interface CustomerAccountSummary {
  readonly accountId: Id<'Account'>;
  /** Null when the customer gave none (customers sign up without a name). */
  readonly displayName: string | null;
  /** The sign-in address, as typed. */
  readonly email: string;
}

/**
 * One customer account as the `customers` read model copies it ({@link IdentityFacade.customerDirectoryRecords}).
 * PERSONAL DATA: no module logs it or puts it in an event, an audit row or an error body.
 */
export interface CustomerDirectoryRecord {
  readonly accountId: Id<'Account'>;
  readonly email: string;
  readonly displayName: string | null;
  readonly status: 'active' | 'disabled';
  readonly emailVerifiedAt: Temporal.Instant | null;
  readonly signedUpAt: Temporal.Instant;
}

/**
 * One customer of {@link IdentityFacade.customerShortNames}: the first name only ("Maryam"), or of
 * {@link IdentityFacade.reviewerShortNames}: the public short form ("Maryam R.").
 * PERSONAL DATA for the seller who asked: no module logs it or puts it in an event, an audit row,
 * a cache, an outbox, a stored notice or an error body, and it is rendered as escaped text only.
 */
export interface CustomerShortName {
  readonly accountId: Id<'Account'>;
  readonly shortName: string;
}

/**
 * One current member of the actor's own team (`teamMemberLabels`): the display name and the role,
 * never the sign-in address. PERSONAL DATA for the member who asked: no module logs it or puts it
 * in an event, an audit row, a cache, an outbox or an error body; rendered as escaped text only.
 */
export interface TeamMemberLabel {
  readonly accountId: Id<'Account'>;
  readonly displayName: string | null;
  /**
   * `seedCode` labels a system or default role (a translation key); `name` a custom one. Null for
   * a member without a role this seller can see.
   */
  readonly role: {
    readonly kind: 'system' | 'default' | 'custom';
    readonly seedCode: string | null;
    readonly name: string | null;
  } | null;
}

/**
 * How long an admin must have held the role before they count as the second admin of a change: a new
 * role is live before it is reviewed, and this is the time for the review to take it back.
 */
export const SECOND_ADMIN_WAIT_HOURS = 72;

/**
 * One account of {@link IdentityFacade.changeActors}: who made a change, as the asking side may
 * see it. PERSONAL DATA for the actor who asked: no module logs it or puts it in an event, an
 * audit row, a cache, an outbox or an error body; rendered as escaped text only.
 */
export interface ChangeActorLabel {
  readonly accountId: Id<'Account'>;
  /**
   * `member`: a person of the asker's own side, named. `platform`: Mondapac staff seen by a
   * seller, never named (`displayName` is null).
   */
  readonly kind: 'member' | 'platform';
  readonly displayName: string | null;
}

/** A request the facade refused before any read: a code and the field, never its value. */
export interface IdentityValidationFailed {
  readonly code: 'validation.failed';
  readonly fields: readonly { readonly path: string; readonly code: string }[];
}

/**
 * A customer's pending change of the sign-in email ({@link IdentityFacade.customerPendingEmailOf}).
 * PERSONAL DATA for the admin who asked: the full new address. No module logs it or puts it in an
 * event, an audit row, a cache, an outbox or an error body.
 */
export interface CustomerPendingEmailChange {
  readonly email: string;
  readonly requestedAt: Temporal.Instant;
}

/** Why {@link IdentityFacade.requestCustomerEmailChangeForAdmin} refused. */
export type CustomerEmailChangeFailure =
  | AccessDenied
  | { readonly code: 'access.unavailable' }
  /** No customer account with this id in the Market (or another population's). */
  | { readonly code: 'account.unknown' }
  /** A disabled or unverified account keeps its address. */
  | { readonly code: 'account.not-eligible' }
  /** Another customer account of the Market signs in with the address. */
  | { readonly code: 'account.email-taken' }
  | IdentityValidationFailed
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | { readonly code: 'second-factor.required'; readonly actionKey: string }
  | { readonly code: 'second-factor.enrolment-required'; readonly actionKey: string };

/** Why {@link IdentityFacade.cancelCustomerEmailChangeForAdmin} refused. */
export type CustomerEmailChangeCancelFailure =
  | AccessDenied
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'account.unknown' }
  /** No change is pending for the account. */
  | { readonly code: 'email-change.none' }
  | { readonly code: 'second-factor.required'; readonly actionKey: string }
  | { readonly code: 'second-factor.enrolment-required'; readonly actionKey: string };

/** Why {@link IdentityFacade.endOtherCustomerSessions} refused. */
export type EndOtherCustomerSessionsFailure = AccessDenied | { readonly code: 'session.invalid' };

/** The answer of {@link IdentityFacade.creditSpendCheck}. */
export type CreditSpendCheck =
  | { readonly code: 'allowed' }
  /** This session needs a code: `POST identity/customer/credit-confirmation`. */
  | { readonly code: 'confirmation-required' }
  /** The sign-in details changed lately: no credit before `until`, whatever the code. */
  | { readonly code: 'locked'; readonly until: Temporal.Instant };

export type CreditSpendCheckFailure = AccessDenied;

/** Who turned phone notifications on ({@link IdentityFacade.orderAlertSessions}): the account, the session it was signed in with, and the seller. */
export interface OrderAlertSession {
  readonly accountId: Id<'Account'>;
  readonly sessionId: Id<'Session'>;
  readonly sellerId: Id<'Seller'>;
}

/** Who turned marketing notifications on ({@link IdentityFacade.customerPushSessions}): the account and the session it was signed in with. */
export interface CustomerPushSession {
  readonly accountId: Id<'Account'>;
  readonly sessionId: Id<'Session'>;
}

/**
 * The public facade of `identity` (identity design 8.1). Every method takes the caller's
 * `CallContext` first, unchanged, and is a thin call of one use case, so the gate runs (PF 6.4
 * row 2). Other modules inject {@link IDENTITY_FACADE}; they never read identity's tables.
 */
export interface IdentityFacade {
  /** Rule `own-resources`, allowed when the seller is not approved. */
  describeActor(context: CallContext): Promise<Result<ActorDescription, AccessDenied>>;

  /**
   * The active membership of `accountId` and its role, or null. For the actor's own account
   * (slice 5): rule `own-resources`, allowed when the seller is not approved. For another account
   * (slice 8a-1): rule `identity.team-member.view`, seller scope, denied while the seller is not
   * approved; an account outside the actor's own team answers null, as one without a membership.
   */
  membershipOf(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<SellerMembershipSummary, AccessDenied>>;

  /**
   * A recent confirmation of the signed-in seller-side holder: `code` is a current code from the
   * authenticator app or a recovery code. It is counted on the sign-in code throttle and spent
   * once, and nothing else changes. Rule `own-resources`, denied while the seller is not
   * approved. Refusals: `second-factor.invalid`, `second-factor.locked` (with the wait) and
   * `second-factor.unavailable` (no active factor). The code is never logged or stored.
   */
  confirmSecondFactor(
    context: CallContext,
    code: string,
  ): Promise<Result<void, ConfirmSecondFactorFailure>>;

  /**
   * Whether the sensitive seller action `actionKey` (a registered step-up action) may go ahead
   * now (seller OTP policy). Call it first in the use case that does the action, with the
   * caller's `CallContext` unchanged, and pass its refusal on: `second-factor.required`
   * (`actionKey` in the details) tells the panel to verify a code for that action and repeat the
   * request; `second-factor.enrolment-required` that the member must set up two-step first. For
   * a seller action, a caller that is not a seller session passes. For an admin action
   * (`audience: 'admin'`, issue #491) an admin session always needs a fresh proof of its own
   * (`POST identity/admin/step-up/verify`) and any other caller is refused `access.denied`; an
   * acting-as session is refused for every action. An unregistered key answers
   * `access.unavailable`. Rule `own-resources`, allowed while the seller is not approved (the guarded
   * action refuses it itself).
   */
  requireStepUp(context: CallContext, actionKey: string): Promise<Result<void, StepUpFailure>>;

  /**
   * Whether the signed-in buyer may spend store credit now (marketing 3.1e). Call it with the
   * buyer's `CallContext` unchanged, before anything is reserved or held. `aboveLimit`: the
   * caller's own count of the credit is above the Market's limit, so the confirmation must be
   * recent. Only `allowed` lets the credit through; any failure refuses it. Rule `own-resources`,
   * customers only, never an acting-as session. Nothing is used up by asking.
   */
  creditSpendCheck(
    context: CallContext,
    input: { readonly aboveLimit: boolean },
  ): Promise<Result<CreditSpendCheck, CreditSpendCheckFailure>>;

  /**
   * The address to mail a notice to, for the `system` caller only (the order emails): a customer
   * account's own, or a seller Owner's. `null` when there is none to use: unknown, of another
   * Market or population, disabled or not verified, all alike. Personal data: the caller uses it
   * for one send and never logs, stores or puts it in an event.
   */
  contactEmailOf(
    context: CallContext,
    target: ContactEmailTarget,
  ): Promise<Result<string | null, AccessDenied>>;

  /**
   * The language a customer kept on the profile, for the `system` caller only (buyer mail, language
   * module phase 9). `null` when the account is not an active customer account of the Market, has
   * chosen none, or cannot be read: the caller writes the Market's default language. The caller
   * checks that the language is Published.
   */
  customerLanguageOf(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<string | null, AccessDenied>>;

  /**
   * The name on a customer account, for the `system` caller only (tax 3.1: the invoice of an order
   * big enough that the law asks who bought). `null` when the account is not a customer account of the
   * Market or has no name. Personal data: the caller seals it into the invoice and never logs it. A
   * fault throws, so that a job tries again.
   */
  customerNameOf(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<string | null, AccessDenied>>;

  /**
   * The addresses of the Offer review queue backlog mail (slice 8b), for the `system` caller
   * only: admins of the context's Market who hold `catalog.product.approve`, are active, have a
   * verified email and an active second factor; at most 50, by account id. `access.unavailable`
   * when the read fails. Personal data: each address is used for one send and never logged,
   * stored or put in an event.
   */
  offerReviewAlertRecipients(
    context: CallContext,
  ): Promise<Result<readonly string[], AccessDenied | { readonly code: 'access.unavailable' }>>;

  /**
   * The addresses of the mail about a change of the Market's search-engine indexing switch (SEO
   * settings phase 3), for the `system` caller only: admins of the context's Market who hold
   * `storefront.seo.manage` (senior admins), are active, have a verified email and an active
   * second factor; at most 50, by account id. `access.unavailable` when the read fails. Personal
   * data: each address is used for one send and never logged, stored or put in an event.
   */
  seoIndexingAlertRecipients(
    context: CallContext,
  ): Promise<Result<readonly string[], AccessDenied | { readonly code: 'access.unavailable' }>>;

  /**
   * Whom to tell that the text of an email changed, and the name of the admin who changed it (email texts
   * plan PR 1.1), for the `system` caller only: admins of the context's Market who hold
   * `notifications.mail-text.publish`, are active, have a verified email and an active second factor; at
   * most 50, by account id. `access.unavailable` when a read fails. Personal data: for one send, never
   * logged, stored or put in an event.
   */
  mailTextAlert(
    context: CallContext,
    changedBy: Id<'Account'>,
  ): Promise<
    Result<
      { readonly recipients: readonly string[]; readonly changedByName: string | null },
      AccessDenied | { readonly code: 'access.unavailable' }
    >
  >;

  /**
   * Which of these seller sessions may still be told about their seller's orders on a phone (Web
   * Push), for the `system` caller only: the session was not revoked (one that only ran out still
   * counts), the account is active and still on the team, the seller is approved and the account
   * holds `ordering.seller-order.view` now. At most 500 per call. `access.unavailable` when the
   * read fails: the caller then neither sends nor deletes.
   */
  orderAlertSessions(
    context: CallContext,
    sessions: readonly OrderAlertSession[],
  ): Promise<
    Result<ReadonlySet<Id<'Session'>>, AccessDenied | { readonly code: 'access.unavailable' }>
  >;

  /**
   * Which of these customer sessions may still get a marketing notification on their device, for the
   * `system` caller only: the session was not revoked (one that only ran out still counts) and the
   * account is active. At most 100 per call. `access.unavailable` when the read fails: the caller
   * then neither sends nor deletes. The consent is asked of `legal`, not here.
   */
  customerPushSessions(
    context: CallContext,
    sessions: readonly CustomerPushSession[],
  ): Promise<
    Result<ReadonlySet<Id<'Session'>>, AccessDenied | { readonly code: 'access.unavailable' }>
  >;

  /**
   * The caller's own sign-in address when the caller is the Seller Owner of an approved seller,
   * its account active and its email verified; otherwise `null` (payments: Stripe requires a
   * contact email to create the payout account). Rule `own-resources`; the account is the
   * session's, never input. Personal data: sent to Stripe once, never logged, stored or put in an
   * event.
   */
  ownOwnerEmail(context: CallContext): Promise<Result<string | null, AccessDenied>>;

  /**
   * The calling platform admin's own sign-in address, its account active and its email verified;
   * otherwise `null` (notifications: the sample of a campaign email goes to who asked for it).
   * Rule `own-resources`; the account is the session's, never input, and an acting-as session is
   * denied. Personal data: one mail is sent to it; never logged, stored or answered.
   */
  ownAdminEmail(context: CallContext): Promise<Result<string | null, AccessDenied>>;

  /**
   * Whether `accountId` names an active customer account of `context.market`, for an admin flow
   * that writes to a customer's records (the wallet's admin credit, review S1). Ids only. An
   * unknown id, another population's (seller, admin), another Market's and a disabled account
   * answer `null`, alike. Rule `own-resources`, denied while the seller is not approved; only a
   * platform admin that is not acting as a seller is answered, any other caller `access.denied`.
   * A failed read is `access.unavailable`. Not exposed over HTTP.
   */
  customerAccountOf(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<CustomerAccountRef | null, CustomerAccountOfFailure>>;

  /**
   * Whether a customer account is gone from `context.market` (erased), for an admin flow that must
   * undo what it just wrote when the account was deleted meanwhile. A disabled account is not gone.
   * A boolean only. Rule `own-resources`; a platform admin that is not acting as a seller, any other
   * caller `access.denied`. A failed read is `access.unavailable`. Not exposed over HTTP.
   */
  customerAccountErased(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<boolean, CustomerAccountOfFailure>>;

  /**
   * Whether this customer account has the sign-in address of the admin who asks: one person with
   * both accounts (marketing PR 1.4: nobody gives a coupon to themselves). The admin is the
   * session's. Rule `own-resources`; an admin session only, any other caller `access.denied`. A
   * boolean only. An account that cannot be compared and a failed read are `access.unavailable`:
   * the caller fails closed. Not exposed over HTTP.
   */
  customerAccountIsOwn(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<boolean, CustomerAccountOfFailure>>;

  /**
   * Whether the signed-in customer's own sign-in address is also the address of an active member of
   * `sellerId`'s team (reviews: nobody reviews their own shop). With `members: 'ever'` a member of any
   * state counts, a removed one too (checkout: no promo credit in one's own shop). It compares the
   * address only, so a person with a second address is not found. The account is the session's.
   * Rule `own-resources`; a customer session only (an acting-as or other caller is `access.denied`).
   * A boolean only. A failed read is `access.unavailable`: the caller fails closed. Not exposed
   * over HTTP.
   */
  ownAccountTiedToSeller(
    context: CallContext,
    sellerId: Id<'Seller'>,
    members?: TeamMembersAsked,
  ): Promise<Result<boolean, AccessDenied | { readonly code: 'access.unavailable' }>>;

  /**
   * Of these shops, the ones whose team this customer's sign-in address belongs to, now or before:
   * {@link ownAccountTiedToSeller} with `ever`, for work without a session (rule `system`).
   */
  customerOwnSellers(
    context: CallContext,
    accountId: Id<'Account'>,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<readonly Id<'Seller'>[], CustomerOwnSellersFailure>>;

  /**
   * Whether the signed-in customer's address is that of an account erased within the Market's
   * retention (marketing 3.2, R22). Only for refusing a second welcome or friend reward; never tell
   * the customer. The account is the session's; an acting-as session is `access.denied`.
   * `access.unavailable` when it cannot be told: give no reward.
   */
  ownAccountReturned(
    context: CallContext,
  ): Promise<Result<boolean, AccessDenied | { readonly code: 'access.unavailable' }>>;

  /**
   * {@link ownAccountReturned} of one customer for a job with nobody signed in (marketing 5.4: what
   * the welcome email promises). Rule `system`; any other caller is `access.denied`. A boolean only.
   */
  customerAccountReturned(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<boolean, AccessDenied | { readonly code: 'access.unavailable' }>>;

  /**
   * The Market's customer accounts that share their sign-in address with a member of a seller's
   * team (any membership state; one entry per seller) or with an admin account (`sellerId` null),
   * for ordering's sales ranking job (showcases phase 1): their purchases are not counted, for that
   * seller's Offers or, for staff, for any. Rule `system`; any other caller is `access.denied`.
   * Account and seller ids only, never an address. A failed read throws. Not exposed over HTTP.
   */
  customerAccountsTiedToStaff(
    context: CallContext,
  ): Promise<
    Result<
      readonly { readonly accountId: Id<'Account'>; readonly sellerId: Id<'Seller'> | null }[],
      AccessDenied | { readonly code: 'access.unavailable' }
    >
  >;

  /**
   * The display name and sign-in address of each requested customer account, for an admin page
   * that shows who placed an order. Rule `permissions [identity.customer-account.view]`, checked
   * by the gate and again in the read; the system actor, a seller, a customer and an acting-as
   * session are refused. At most 100 ids, duplicates answered once; an unknown id, another
   * Market's and a non-customer account are absent. Not exposed over HTTP.
   */
  customerAccountSummaries(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<Result<readonly CustomerAccountSummary[], AccessDenied | IdentityValidationFailed>>;

  /**
   * The customer accounts whose display name contains `term` (2 to 80 characters after
   * trimming; case insensitive), at most 200, for an admin list that filters by customer name.
   * Rule `permissions [identity.customer-account.view]`, checked by the gate and again in the
   * read; the system actor, a seller, a customer and an acting-as session are refused. `capped`
   * is true when more than 200 matched, so the caller can ask for a longer term. The term is
   * personal data: never logged. Not exposed over HTTP.
   */
  searchCustomerAccounts(
    context: CallContext,
    term: string,
  ): Promise<
    Result<
      { readonly accountIds: readonly Id<'Account'>[]; readonly capped: boolean },
      AccessDenied | IdentityValidationFailed
    >
  >;

  /**
   * The first name ("Maryam") of each requested customer account, for the seller's own order
   * notices. Rule `permissions [identity.customer-short-name.view]`, seller scope, denied while
   * the seller is not approved; checked by the gate and again in the read. The system actor, an
   * admin, a customer and an acting-as session are refused. The caller passes only customers of
   * the shop's own paid seller orders (`ordering` checks that). At most 100 ids; an unknown id,
   * another Market's, a non-customer and a nameless account are absent. Not exposed over HTTP.
   */
  customerShortNames(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<Result<readonly CustomerShortName[], AccessDenied | IdentityValidationFailed>>;

  /**
   * The short name ("Maryam R.") of each requested customer account, for the PUBLIC review list
   * (buyer reviews v2 phase 2). Rule `anonymous`, in-process only. The caller (`reviews`) asks only
   * for authors of published reviews who did not choose to be anonymous. Only the short form leaves
   * identity. At most 100 ids; an unknown id, another Market's, a non-customer and a nameless
   * account are absent. The same PERSONAL DATA rules as {@link CustomerShortName}.
   */
  reviewerShortNames(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<Result<readonly CustomerShortName[], AccessDenied | IdentityValidationFailed>>;

  /**
   * The name and role of each requested account that is a current member of the actor's own
   * team, for a seller page that shows who changed something (sellers' minimum-order history).
   * Rule `own-resources`, seller scope, denied while the seller is not approved; the actor is read
   * again in the read. At most 100 ids, duplicates answered once; a removed member, another
   * seller's member, another population's, another Market's and an unknown account are all
   * absent. Not exposed over HTTP.
   */
  teamMemberLabels(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<Result<readonly TeamMemberLabel[], AccessDenied | IdentityValidationFailed>>;

  /**
   * Names the accounts that audit rows record as the actor of a settings change, for the "last
   * changed by" line and the history of a settings page. Rule `own-resources`, denied while the
   * seller is not approved; the actor is read again in the read. An admin asking gets the name of
   * each admin account; a seller asking gets the name of each current member of its own team and
   * `platform` (no name) for an admin account. Anyone else (a former member, another seller's
   * member, a customer, an unknown id, another Market's account) is absent, alike. The display
   * name only, never the sign-in address. At most 100 ids, duplicates answered once. Not exposed
   * over HTTP.
   */
  changeActors(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<Result<readonly ChangeActorLabel[], AccessDenied | IdentityValidationFailed>>;

  /**
   * The admins who count where two must agree on a change (ADR-0073 decision 10.2): active Platform
   * Administrators of the Market with a second factor who have held the role for
   * {@link SECOND_ADMIN_WAIT_HOURS} hours. For an admin asking about a decision of their own.
   * `access.unavailable` when it cannot be read: the caller then refuses.
   */
  settledPlatformAdmins(
    context: CallContext,
  ): Promise<
    Result<readonly Id<'Account'>[], AccessDenied | { readonly code: 'access.unavailable' }>
  >;

  /**
   * The admins who can look after a payment dispute (accounting PR 3.1): active, with a second factor,
   * holding `commission-payouts.dispute.view`. Ids only. For a platform admin acting as themselves.
   * `access.unavailable` when it cannot be read.
   */
  disputeCaseAdmins(
    context: CallContext,
  ): Promise<
    Result<readonly Id<'Account'>[], AccessDenied | { readonly code: 'access.unavailable' }>
  >;

  /**
   * Whether this admin account has held a platform role, any of them, for
   * {@link SECOND_ADMIN_WAIT_HOURS} hours: who asks for something that another admin approves. For an
   * admin asking about a decision of their own. `access.unavailable` when it cannot be read: the
   * caller then refuses.
   */
  adminAccountSettled(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<boolean, AccessDenied | { readonly code: 'access.unavailable' }>>;

  /**
   * Ends every session of the calling customer's own account except the one making the call
   * (customers account deletion: the request keeps only the session that asked, so it can cancel).
   * Rule `own-resources`, customers only; answers how many sessions were ended. The caller's
   * `CallContext` goes unchanged. Not exposed over HTTP.
   */
  endOtherCustomerSessions(
    context: CallContext,
  ): Promise<Result<{ readonly revokedSessions: number }, EndOtherCustomerSessionsFailure>>;

  /**
   * Ends every session of a customer account, none kept (account deletion: the job locks the buyer
   * out before its last blocker check). Rule `system`; answers how many sessions were ended, 0 for
   * an account that is gone or is not a customer's; audited with `requestId`. Not exposed over HTTP.
   */
  endAllCustomerSessions(
    context: CallContext,
    accountId: Id<'Account'>,
    requestId: Id<'AccountDeletionRequest'>,
  ): Promise<Result<{ readonly revokedSessions: number }, AccessDenied>>;

  /**
   * Ends every session of a customer account because an admin asked for its deletion (customers
   * package 5c). Rule `own-resources`: a platform admin that is not acting as a seller, any other
   * caller `access.denied`; the calling use case holds the permission and has checked the
   * account's Market. Answers how many sessions were ended, 0 for an account that is gone or is
   * not a customer's; audited with `requestId`. Not exposed over HTTP.
   */
  endCustomerSessionsForAdmin(
    context: CallContext,
    accountId: Id<'Account'>,
    requestId: Id<'AccountDeletionRequest'>,
  ): Promise<Result<{ readonly revokedSessions: number }, AccessDenied>>;

  /**
   * An admin changes a customer account's display name from the customer page (customers
   * management phase 2). Rule `permissions [customers.customers.edit]`; only a platform admin that
   * is not acting as a seller, any other caller `access.denied`. `account.unknown` for an id that
   * is no customer of the Market, `account.not-eligible` for a disabled or unverified account,
   * `validation.failed` for a name the holder could not set either. Records the display-name
   * event and an audit row (never the name). Not exposed over HTTP.
   */
  renameCustomerForAdmin(
    context: CallContext,
    input: { readonly accountId: Id<'Account'>; readonly displayName: string },
  ): Promise<
    Result<
      { readonly changed: boolean },
      | AccessDenied
      | { readonly code: 'access.unavailable' }
      | { readonly code: 'account.unknown' }
      | { readonly code: 'account.not-eligible' }
      | {
          readonly code: 'validation.failed';
          readonly fields: readonly { readonly path: string; readonly code: string }[];
        }
    >
  >;

  /**
   * An admin asks to change a customer's sign-in email (customers admin email change). Rule
   * `permissions [customers.customer-email.change]` (protected), checked again in identity's unit;
   * a platform admin that is not acting as a seller only. In one unit: the address parsed, a
   * customer account of the Market that is active and verified, the address not held by another
   * customer account, the mail counters, the admin's fresh step-up proof of
   * `customers.customer-email.change` spent, the pending address stored and the confirmation link
   * requested (mailed to the new address; a warning goes to the current one). The current address
   * again answers `{ changed: false }` and spends nothing. `origin` is the admin's client (the
   * `mail.origin` key). Not exposed over HTTP.
   */
  requestCustomerEmailChangeForAdmin(
    context: CallContext,
    request: {
      readonly accountId: Id<'Account'>;
      readonly email: string;
      readonly origin: string;
    },
  ): Promise<
    Result<
      { readonly changed: boolean; readonly requestedAt: Temporal.Instant | null },
      CustomerEmailChangeFailure
    >
  >;

  /**
   * An admin cancels a customer's pending email change: the same rule, a fresh step-up proof
   * spent, the pending address cleared and the mailed link void. Not exposed over HTTP.
   */
  cancelCustomerEmailChangeForAdmin(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<{ readonly code: 'email-change.cancelled' }, CustomerEmailChangeCancelFailure>>;

  /**
   * The pending email change of a customer account, for the admin customer page, or null (none,
   * lapsed, unknown, another Market's). Rule `permissions [customers.customers.view]`; a platform
   * admin that is not acting as a seller only. PERSONAL DATA. Not exposed over HTTP.
   */
  customerPendingEmailOf(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<CustomerPendingEmailChange | null, CustomerAccountOfFailure>>;

  /**
   * Cancels a customer's pending sign-in email change because the account's deletion was
   * requested (customers admin email change; Hassan R6, L2): the pending address cleared and its
   * mailed link voided. Rule `system` (customers' subscriber on its deletion-requested events).
   * `cancelled: false` when none was pending. Repeat-safe.
   */
  cancelCustomerEmailChangeForDeletion(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<{ readonly cancelled: boolean }, CustomerAccountOfFailure>>;

  /**
   * One page of a customer's sign-ins of the last 90 days (time, outcome, result, device; never the
   * address), for the customer page (customers management phase 2b). Rule `permissions
   * [identity.customer-sign-in.view]`, a platform admin not acting as anyone. Not over HTTP.
   */
  adminCustomerSignIns(
    context: CallContext,
    request: CustomerSignInsRequest,
  ): Promise<Result<CustomerSignInsPage, CustomerSecurityFailure | AccessDenied>>;

  /**
   * The full client address of one of a customer's sign-ins of the last 90 days. Rule
   * `permissions [identity.customer-sign-in.view, identity.customer-sign-in.reveal]` (protected).
   * Audited before it is answered. `account.unknown` for a record that is not that customer's.
   * PERSONAL DATA. Not over HTTP.
   */
  adminRevealCustomerSignIn(
    context: CallContext,
    input: { readonly accountId: Id<'Account'>; readonly signInId: Id<'SignInRecord'> },
  ): Promise<
    Result<
      { readonly address: string; readonly occurredAt: string },
      CustomerSecurityFailure | AccessDenied
    >
  >;

  /** A customer's live sessions (device and times), at most 50. Rule as `adminCustomerSignIns`. */
  adminCustomerSessions(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<CustomerSessionsView, CustomerSecurityFailure | AccessDenied>>;

  /**
   * "Sign out everywhere": every session of the customer account ends. Rule `permissions
   * [identity.customer-session.end]`, a platform admin not acting as anyone. Audited.
   */
  adminSignOutCustomer(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<{ readonly revokedSessions: number }, CustomerSecurityFailure | AccessDenied>>;

  /**
   * Sends the customer the password reset mail ("Forgot password?" for them). Rule `permissions
   * [identity.customer-password-reset.send]`, a platform admin not acting as anyone. Audited.
   */
  adminSendCustomerPasswordReset(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<{ readonly sent: true }, AdminPasswordResetFailure | AccessDenied>>;

  /**
   * The directory fields of customer accounts by id, for the `customers` read model. Rule `system`;
   * at most 100 ids; an unknown id, another Market's and a non-customer account are absent. PERSONAL
   * DATA. Not exposed over HTTP.
   */
  customerDirectoryRecords(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<
    Result<
      readonly CustomerDirectoryRecord[],
      AccessDenied | { readonly code: 'validation.failed' }
    >
  >;

  /**
   * A keyset page (ascending by id, 1 to 200) of the Market's customer accounts after `after`
   * (null: from the start), for the one-off backfill of the `customers` read model. Rule `system`.
   * PERSONAL DATA. Not exposed over HTTP.
   */
  customerDirectoryPage(
    context: CallContext,
    request: { readonly after: Id<'Account'> | null; readonly limit: number },
  ): Promise<
    Result<
      readonly CustomerDirectoryRecord[],
      AccessDenied | { readonly code: 'validation.failed' }
    >
  >;

  /**
   * Whether a customer account is still there (false once erased). Rule `system`; a boolean and
   * nothing else. The deletion job asks it before handing a resumed claim back. Not exposed over HTTP.
   */
  customerAccountExists(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<{ readonly exists: boolean }, AccessDenied>>;

  /**
   * Erases a customer account for account deletion (CUS-03): destroys its subject key and deletes
   * the account with its credential, sessions and links. Rule `system`; a non-customer id is
   * refused `access.denied`. Safe to call twice: a customer already gone answers `already-erased`.
   * `requestId` is the customers deletion request that asked for it; the audit row records it.
   * `access.unavailable`: nothing was erased, try again. Not exposed over HTTP.
   */
  eraseCustomerAccount(
    context: CallContext,
    accountId: Id<'Account'>,
    requestId: Id<'AccountDeletionRequest'>,
  ): Promise<
    Result<
      { readonly code: 'erased' | 'already-erased' },
      AccessDenied | { readonly code: 'access.unavailable' }
    >
  >;

  /**
   * The buyer sign-in providers the server is set up for in the Market (keys, redirect URI and a
   * page to return to), whatever their switches in settings. Names only, for the admin page.
   * Throws when it cannot be told.
   */
  readySignInProviders(context: CallContext): Promise<readonly string[]>;
}

/** Nest token of the {@link IdentityFacade}, provided and exported by `IdentityModule`. */
export const IDENTITY_FACADE = Symbol('IDENTITY_FACADE');
