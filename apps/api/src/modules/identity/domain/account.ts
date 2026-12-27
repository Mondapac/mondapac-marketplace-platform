import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketId, PendingEvent, Population, Result } from '@mondapac/shared-kernel';
import type { EmailAddress } from './email-address';
import type { StorefrontAppearance } from './storefront-appearance';
import type { PASSWORD_CHANGE_CAUSES } from './events';
import type { PageLanguage } from './page-language';
import {
  AccountDisabled,
  AccountDisabledV2,
  AccountEmailChanged,
  AccountEmailChangedV2,
  AccountEmailChangeRequested,
  AccountEmailChangeRequestedV2,
  AccountEmailVerified,
  AccountEmailVerifiedV2,
  AccountEnabled,
  AccountEnabledV2,
  AccountDisplayNameChanged,
  AccountDisplayNameChangedV2,
  AccountOtherSessionsSignedOut,
  AccountPasswordChanged,
  CustomerAccountRegistered,
  SignUpRepeated,
  SignUpRepeatedV2,
} from './events';

/** Why a password was replaced: a reset link, or the holder's own change (identity design 3.7). */
export type PasswordChangeCause = (typeof PASSWORD_CHANGE_CAUSES)[number];

/** The account may not take a new password now: disabled, or its email never verified (3.7). */
export type AccountNotEligible = { readonly code: 'account.not-eligible' };

/**
 * Why a disable or an enable changed nothing (identity design 3.1; slice 8b): the account is
 * already in that state, or it is a seller-side account, which this path never touches.
 */
export type AccountStatusRefused =
  | AccountNotEligible
  | { readonly code: 'account.already-disabled' }
  | { readonly code: 'account.already-active' };

/**
 * Why a change of an account's status to `to` would be refused, or null when it would not
 * (identity design 3.1; slices 8b and 8c): a seller-side account never changes status by this
 * path, and an account already in `to` changes nothing. The one rule of `Account.disable` and
 * `Account.enable`, and of the admin team list's hints, which read it without loading the account.
 */
export function statusChangeRefusal(
  population: Population,
  status: 'active' | 'disabled',
  to: 'active' | 'disabled',
): AccountStatusRefused | null {
  if (population === 'seller') return { code: 'account.not-eligible' };
  if (status !== to) return null;
  return to === 'disabled'
    ? { code: 'account.already-disabled' }
    : { code: 'account.already-active' };
}

/** The password credential, an entity of the account: a PHC string and when it was set. */
export interface PasswordCredential {
  readonly passwordHash: string;
  readonly changedAt: Temporal.Instant;
  /**
   * False when `passwordHash` is the hash of a random secret nobody holds: a customer account made
   * with an emailed code or through a sign-in provider, or claimed with a code, that never chose a
   * password. Absent or true: a password its holder chose. Settings then offers "Set a password"
   * (through the reset link) instead of a change that asks for a current password nobody knows.
   */
  readonly isSet?: boolean;
}

/** The state of an {@link Account} (identity design 2.1; data design 3.3). */
export interface AccountState {
  readonly id: Id<'Account'>;
  readonly marketId: MarketId;
  readonly population: Population;
  readonly email: EmailAddress;
  /** Null only for a customer (2.1; data design N1). */
  readonly displayName: string | null;
  /** The holder's own IANA time zone for showing times; null/absent = the panel's own rule. */
  readonly timezone?: string | null;
  /** The holder's panel language; null/absent = the Market's language. */
  readonly locale?: string | null;
  /** A customer's kept storefront look; null/absent = no choice. Customer accounts only. */
  readonly appearance?: StorefrontAppearance | null;
  /**
   * The new sign-in address an admin asked for, waiting for the customer's confirmation from that
   * mailbox (customers admin email change); null/absent = none. Customer accounts only. The
   * account signs in with {@link email} until the change is confirmed.
   */
  readonly pendingEmail?: EmailAddress | null;
  /** When the pending address was asked for; set exactly when {@link pendingEmail} is. */
  readonly pendingEmailRequestedAt?: Temporal.Instant | null;
  readonly status: 'active' | 'disabled';
  readonly emailVerifiedAt: Temporal.Instant | null;
  readonly existingAccountNoticeAt: Temporal.Instant | null;
  /** The latest sign-up: the anchor of the 7-day purge (M5). */
  readonly signedUpAt: Temporal.Instant;
  readonly createdAt: Temporal.Instant;
  readonly version: number;
  readonly credential: PasswordCredential;
}

/** A pending change of the sign-in email, as an admin sees it. */
export interface PendingEmailChange {
  readonly email: EmailAddress;
  readonly requestedAt: Temporal.Instant;
}

/** Why a change of the sign-in email cannot be confirmed: one answer for every cause. */
export type EmailChangeRejected = { readonly code: 'link.rejected' };

/** What a repeated sign-up did (identity design 3.2, 6.7). */
export type SignUpAgainOutcome = 'unverified-replaced' | 'verified-notice' | 'unchanged';

/** A state that breaks an invariant of 2.1: a bug of the caller or a corrupt row. */
export class AccountInvariantError extends Error {
  override readonly name = 'AccountInvariantError';
  constructor(readonly invariant: 'display-name-required') {
    super(`Account invariant broken: ${invariant}`);
  }
}

/**
 * The account events, each as its `v1` and its `v2` (agents phase 2 B1). An agent account records
 * the `v2`, every other account the `v1` it always recorded, so no consumer of a `v1` changes.
 */
const ACCOUNT_EVENTS = {
  'email-verified': [AccountEmailVerified, AccountEmailVerifiedV2],
  'email-change-requested': [AccountEmailChangeRequested, AccountEmailChangeRequestedV2],
  'email-changed': [AccountEmailChanged, AccountEmailChangedV2],
  'display-name-changed': [AccountDisplayNameChanged, AccountDisplayNameChangedV2],
  disabled: [AccountDisabled, AccountDisabledV2],
  enabled: [AccountEnabled, AccountEnabledV2],
} as const;

/**
 * Records one account event in the version the account's population takes. A new population
 * fails the type check here until it is given an event version.
 */
function accountEvent(
  kind: keyof typeof ACCOUNT_EVENTS,
  input: {
    readonly accountId: Id<'Account'>;
    readonly population: Population;
    readonly version: number;
    readonly now: Temporal.Instant;
  },
): PendingEvent {
  const [v1, v2] = ACCOUNT_EVENTS[kind];
  const { accountId, population, version, now } = input;
  const base = { aggregateId: accountId, aggregateVersion: version, occurredAt: now };
  if (population === 'agent') {
    return v2.record({ ...base, payload: { accountId, population } });
  }
  return v1.record({
    ...base,
    payload: { accountId, population },
  });
}

/**
 * The `Account` aggregate (identity design 2.1). One population for life, one Market; the
 * email is unique per Market and population (the database constraint). A seller-side or admin
 * account always has a display name; a customer account may have none, and the customer
 * factory takes none. Times come from the caller's `Clock`; every change raises the version
 * by one and records at most one event (platform persistence 5.1): every state change of
 * 3.1 and 3.2 records one, the re-hash of 6.5 none.
 */
export class Account {
  #state: AccountState;
  #events: PendingEvent[] = [];
  #enabledAt: Temporal.Instant | null = null;
  /** The credential as read from the store (null for a new account), for {@link credentialChanged}. */
  readonly #storedCredential: PasswordCredential | null;

  private constructor(
    state: AccountState,
    /** The version read from the store; null for an account not stored yet. */
    readonly persistedVersion: number | null,
  ) {
    if (state.population !== 'customer' && state.displayName === null) {
      throw new AccountInvariantError('display-name-required');
    }
    this.#state = Object.freeze({ ...state });
    this.#storedCredential = persistedVersion === null ? null : this.#state.credential;
  }

  /**
   * Customer sign-up (identity design 3.1, 3.2): an active, unverified customer account with
   * no display name (brief flow «د» item 1; `ux.md` A2). Any other input is ignored.
   */
  static registerCustomer(input: {
    readonly id: Id<'Account'>;
    readonly marketId: MarketId;
    readonly email: EmailAddress;
    readonly passwordHash: string;
    readonly now: Temporal.Instant;
  }): Account {
    const { id, marketId, email, passwordHash, now } = input;
    const account = new Account(
      {
        id,
        marketId,
        population: 'customer',
        email: Object.freeze({ typed: email.typed, normalized: email.normalized }),
        displayName: null,
        status: 'active',
        emailVerifiedAt: null,
        existingAccountNoticeAt: null,
        signedUpAt: now,
        createdAt: now,
        version: 1,
        credential: Object.freeze({ passwordHash, changedAt: now }),
      },
      null,
    );
    account.#events.push(
      CustomerAccountRegistered.record({
        aggregateId: id,
        aggregateVersion: 1,
        occurredAt: now,
        payload: { accountId: id },
      }),
    );
    return account;
  }

  /**
   * Customer sign-up through a sign-in provider (social sign-in): an active customer account
   * with no display name, verified now because the provider vouched for the mailbox (only a
   * provider-verified email reaches this factory). `passwordHash` is the hash of a random secret
   * nobody holds, so the account has no usable password until its holder sets one through the
   * reset link. The same event as a password sign-up.
   */
  static registerCustomerWithProvider(input: {
    readonly id: Id<'Account'>;
    readonly marketId: MarketId;
    readonly email: EmailAddress;
    readonly passwordHash: string;
    readonly now: Temporal.Instant;
  }): Account {
    const account = Account.registerCustomer(input);
    account.#state = Object.freeze({
      ...account.#state,
      emailVerifiedAt: input.now,
      credential: Object.freeze({ ...account.#state.credential, isSet: false }),
    });
    return account;
  }

  /**
   * Customer sign-up with an emailed code (buyer sign-in phase 1): an active customer account,
   * verified now because the correct code proved the mailbox, with the optional first name of
   * the "Welcome" step (parsed by the caller, `parseDisplayName`). As for a provider sign-up,
   * `passwordHash` is the hash of a random secret nobody holds: the password is optional and is
   * set later through Settings or the reset link. The same event as a password sign-up.
   */
  static registerCustomerWithEmailCode(input: {
    readonly id: Id<'Account'>;
    readonly marketId: MarketId;
    readonly email: EmailAddress;
    readonly passwordHash: string;
    readonly displayName: string | null;
    readonly now: Temporal.Instant;
  }): Account {
    const account = Account.registerCustomer(input);
    account.#state = Object.freeze({
      ...account.#state,
      emailVerifiedAt: input.now,
      displayName: input.displayName,
      credential: Object.freeze({ ...account.#state.credential, isSet: false }),
    });
    return account;
  }

  /**
   * Seller sign-up (identity design 3.1; slice 5): an active, unverified seller account with
   * the display name the caller parsed (`parseDisplayName`, HF13). No event: 8.2 has none for a
   * seller account; the seller is published by its `SellerAccess` at the email verification.
   */
  static registerSeller(input: {
    readonly id: Id<'Account'>;
    readonly marketId: MarketId;
    readonly email: EmailAddress;
    readonly displayName: string;
    readonly passwordHash: string;
    readonly now: Temporal.Instant;
  }): Account {
    const { id, marketId, email, displayName, passwordHash, now } = input;
    if (displayName.trim() === '') throw new AccountInvariantError('display-name-required');
    return new Account(
      {
        id,
        marketId,
        population: 'seller',
        email: Object.freeze({ typed: email.typed, normalized: email.normalized }),
        displayName,
        status: 'active',
        emailVerifiedAt: null,
        existingAccountNoticeAt: null,
        signedUpAt: now,
        createdAt: now,
        version: 1,
        credential: Object.freeze({ passwordHash, changedAt: now }),
      },
      null,
    );
  }

  /**
   * Acceptance of an invitation (identity design 3.1, 3.2, 3.4; AC 22, AC 29; slice 7b for
   * admins): an active account, verified now because the invitation's link proved the mailbox,
   * with exactly the invited address and the display name the caller parsed (HF13). Seller-side,
   * admin and agent accounts only (agents phase 2 B1, ADR-0045): a customer is never invited. No
   * event: the invitation's `identity.invitation-accepted.v1` (`v2` for an agent) names the
   * account (8.2).
   */
  static acceptInvitation(input: {
    readonly id: Id<'Account'>;
    readonly marketId: MarketId;
    readonly population: 'admin' | 'seller' | 'agent';
    readonly email: EmailAddress;
    readonly displayName: string;
    readonly passwordHash: string;
    readonly now: Temporal.Instant;
  }): Account {
    const { id, marketId, population, email, displayName, passwordHash, now } = input;
    if (population !== 'admin' && population !== 'seller' && population !== 'agent') {
      throw new TypeError('Account.acceptInvitation: only seller-side, admin and agent accounts');
    }
    if (displayName.trim() === '') throw new AccountInvariantError('display-name-required');
    return new Account(
      {
        id,
        marketId,
        population,
        email: Object.freeze({ typed: email.typed, normalized: email.normalized }),
        displayName,
        status: 'active',
        emailVerifiedAt: now,
        existingAccountNoticeAt: null,
        signedUpAt: now,
        createdAt: now,
        version: 1,
        credential: Object.freeze({ passwordHash, changedAt: now }),
      },
      null,
    );
  }

  /** An account read from the store. Checks the invariants again. */
  static restore(state: AccountState): Account {
    return new Account(state, state.version);
  }

  get state(): AccountState {
    return this.#state;
  }

  /**
   * Whether the holder chose a password (false: only a random secret nobody holds, see
   * {@link PasswordCredential.isSet}). A change or reset sets one.
   */
  get hasPassword(): boolean {
    return this.#state.credential.isSet !== false;
  }

  /** Whether the owner confirmed the email (identity design 3.2). */
  get isEmailVerified(): boolean {
    return this.#state.emailVerifiedAt !== null;
  }

  /** An active sign-up nobody confirmed: whoever proves its mailbox may claim it. */
  get canBeClaimed(): boolean {
    return this.#state.status === 'active' && !this.isEmailVerified;
  }

  /**
   * Whether the credential differs from the one read from the store, so the repository writes
   * `password_credentials` only then (Mojtaba N-b). Always true for a new account.
   */
  get credentialChanged(): boolean {
    return this.#storedCredential !== this.#state.credential;
  }

  /** When this aggregate enabled a disabled account; null otherwise. The repository stores it. */
  get enabledAt(): Temporal.Instant | null {
    return this.#enabledAt;
  }

  /** Events recorded since the account was built or restored. */
  get pendingEvents(): readonly PendingEvent[] {
    return [...this.#events];
  }

  /**
   * A sign-up with the address of this account (identity design 3.2 and 6.7):
   *
   * - unverified: the password is replaced and the purge anchor restarts, so the real owner of
   *   the address can always take it back from a squatter; the older link becomes void when
   *   links exist (slice 3);
   * - verified: nothing of the account changes; the holder is told "you already have an
   *   account", at most once per `noticeHours` (the Market's policy, 24 hours), and only when
   *   `mailAllowed`: the request's verdict on the mail counters (identity design 6.8; Mojtaba
   *   item 3). A notice the counters refused is not recorded, so the next sign-up may send it.
   *
   * The caller hashed the new password before reading the account (HF12), whichever branch
   * follows. On an unverified seller-side account the display name given now replaces the old
   * one too (6.7); a customer account never takes one. The verification link is the caller's:
   * it requests it again in the same unit (3.7).
   */
  signUpAgain(input: {
    readonly passwordHash: string;
    /** The parsed name of a seller sign-up; ignored for a customer account. */
    readonly displayName?: string;
    readonly now: Temporal.Instant;
    readonly noticeHours: number;
    readonly mailAllowed: boolean;
    /** The language of the page, for the notice's mail; null or absent for the Market's. */
    readonly language?: PageLanguage | null;
  }): SignUpAgainOutcome {
    const { passwordHash, now, noticeHours, mailAllowed, language = null } = input;
    const state = this.#state;
    if (state.emailVerifiedAt === null) {
      const name =
        state.population !== 'customer' &&
        input.displayName !== undefined &&
        input.displayName.trim() !== ''
          ? { displayName: input.displayName }
          : {};
      this.change(
        {
          ...name,
          signedUpAt: now,
          credential: Object.freeze({ passwordHash, changedAt: now }),
        },
        now,
        'unverified-replaced',
      );
      return 'unverified-replaced';
    }
    const last = state.existingAccountNoticeAt;
    if (
      !mailAllowed ||
      (last !== null && Temporal.Instant.compare(now, last.add({ hours: noticeHours })) < 0)
    ) {
      return 'unchanged';
    }
    this.change({ existingAccountNoticeAt: now }, now, 'verified-notice', language);
    return 'verified-notice';
  }

  /**
   * The email is confirmed (identity design 3.2): by the link and the account's password, in
   * the closing unit of the confirmation (6.3). Records `identity.account-email-verified.v1`.
   * An account already verified does not change; the answer says whether this call verified it.
   */
  verifyEmail(now: Temporal.Instant): boolean {
    if (this.#state.emailVerifiedAt !== null) return false;
    const version = this.#state.version + 1;
    const event = accountEvent('email-verified', {
      accountId: this.#state.id,
      population: this.#state.population,
      version,
      now,
    });
    this.#state = Object.freeze({ ...this.#state, emailVerifiedAt: now, version });
    this.#events.push(event);
    return true;
  }

  /**
   * The mailbox owner proved the address with an emailed sign-in code on a customer account whose
   * email was never verified (buyer sign-in phase 1, on the "Welcome" step; Hassan, PR 1615). The
   * unconfirmed sign-up proved nothing, so whoever made it may not keep a way in: the password is
   * replaced by `passwordHash`, the hash of a random secret nobody holds (made by the caller
   * outside any unit, HF12), the name becomes the one given on the step, and only then is the
   * email verified. Records `identity.sign-up-repeated.v1` (`unverified-replaced`, which mails
   * nothing) and `identity.account-email-verified.v1`, one version step each. An account already
   * verified does not change; the answer says whether this call claimed it.
   */
  claimWithEmailCode(input: {
    readonly passwordHash: string;
    readonly displayName: string | null;
    readonly now: Temporal.Instant;
  }): boolean {
    const { passwordHash, displayName, now } = input;
    if (this.#state.population !== 'customer') {
      throw new Error('claimWithEmailCode: a customer account only');
    }
    if (this.#state.emailVerifiedAt !== null) return false;
    this.change(
      {
        displayName,
        signedUpAt: now,
        credential: Object.freeze({ passwordHash, changedAt: now, isSet: false }),
      },
      now,
      'unverified-replaced',
    );
    this.verifyEmail(now);
    return true;
  }

  /**
   * The mailbox owner proved the address with a seller sign-up code on a seller account whose email
   * was never verified (ADR-0071 decision 6): the password and the name become the ones given now,
   * and only then is the email verified. Records the same two events as {@link claimWithEmailCode}.
   * The caller removes every other way in (factor, links, challenges, sessions) in the same unit.
   * An account that {@link canBeClaimed} refuses does not change; the answer says whether this call
   * claimed it.
   */
  claimSeller(input: {
    readonly passwordHash: string;
    readonly displayName: string;
    readonly now: Temporal.Instant;
  }): boolean {
    const { passwordHash, displayName, now } = input;
    if (this.#state.population !== 'seller') throw new Error('claimSeller: a seller account only');
    if (displayName.trim() === '') throw new AccountInvariantError('display-name-required');
    if (!this.canBeClaimed) return false;
    this.change(
      {
        displayName,
        signedUpAt: now,
        credential: Object.freeze({ passwordHash, changedAt: now }),
      },
      now,
      'unverified-replaced',
    );
    this.verifyEmail(now);
    return true;
  }

  /**
   * The pending change of the sign-in email, or null when there is none or it has lapsed: a
   * pending address lives as long as its link may (`lifetimeMinutes` from the request, the link's
   * lifetime in this Market), and a lapsed one reads as none (Hassan: cleared lazily on read and
   * by the purge).
   */
  pendingEmailChange(now: Temporal.Instant, lifetimeMinutes: number): PendingEmailChange | null {
    const email = this.#state.pendingEmail ?? null;
    const requestedAt = this.#state.pendingEmailRequestedAt ?? null;
    if (email === null || requestedAt === null) return null;
    if (Temporal.Instant.compare(now, requestedAt.add({ minutes: lifetimeMinutes })) >= 0) {
      return null;
    }
    return { email, requestedAt };
  }

  /**
   * An admin asks to change a customer's sign-in email (customers admin email change). Only an
   * active, verified customer account takes one. The address, parsed by the caller, waits as the
   * pending address; the account keeps signing in with the current one until the customer
   * confirms ({@link confirmEmailChange}). A newer request replaces an older one. The current
   * address again changes nothing and records nothing (`false`). Records
   * `identity.account-email-change-requested.v1`. The link is the caller's: it requests it in the
   * same unit, at the same instant, which binds the link to this request (Hassan R2).
   */
  requestEmailChange(input: {
    readonly email: EmailAddress;
    readonly now: Temporal.Instant;
  }): Result<boolean, AccountNotEligible> {
    const { email, now } = input;
    const state = this.#state;
    if (
      state.population !== 'customer' ||
      state.status !== 'active' ||
      state.emailVerifiedAt === null
    ) {
      return err({ code: 'account.not-eligible' });
    }
    if (email.normalized === state.email.normalized) return ok(false);
    const version = state.version + 1;
    const event = accountEvent('email-change-requested', {
      accountId: this.#state.id,
      population: this.#state.population,
      version,
      now,
    });
    this.#state = Object.freeze({
      ...state,
      pendingEmail: Object.freeze({ typed: email.typed, normalized: email.normalized }),
      pendingEmailRequestedAt: now,
      version,
    });
    this.#events.push(event);
    return ok(true);
  }

  /**
   * An admin cancels the pending change (or the purge clears a lapsed one): the pending address
   * is cleared in one version step, without an event (Mohammad 4). False when none was pending.
   */
  cancelEmailChange(): boolean {
    const state = this.#state;
    if ((state.pendingEmail ?? null) === null && (state.pendingEmailRequestedAt ?? null) === null) {
      return false;
    }
    this.#state = Object.freeze({
      ...state,
      pendingEmail: null,
      pendingEmailRequestedAt: null,
      version: state.version + 1,
    });
    return true;
  }

  /**
   * The customer confirms the change with the link mailed to the pending address and the account's
   * password (Hassan R1, R2, R6): the account must be an active, verified customer account whose
   * pending request is the one the link was requested with (`requestedAt`, the link's request
   * instant) and has not lapsed (`lifetimeMinutes` after it was asked for, the boundary of
   * {@link pendingEmailChange}); otherwise `link.rejected`, one answer for every cause. The pending address becomes the
   * sign-in email, verified now (the link proved the mailbox), and the pending columns are cleared,
   * in one version step that records `identity.account-email-changed.v1` and nothing else (Mohammad
   * 4: no `account-email-verified`). Answers the previous address, for the notice the caller
   * queues in the same unit; the sessions and the other links are the caller's too.
   */
  confirmEmailChange(input: {
    readonly requestedAt: Temporal.Instant;
    readonly now: Temporal.Instant;
    /**
     * The Market's lifetime of the change's link: the pending address lapses at its request plus
     * this, whatever the link's own expiry (a mail sent late issues a link that outlives it).
     */
    readonly lifetimeMinutes: number;
  }): Result<EmailAddress, EmailChangeRejected> {
    const { requestedAt, now, lifetimeMinutes } = input;
    const state = this.#state;
    const pending = state.pendingEmail ?? null;
    const pendingAt = state.pendingEmailRequestedAt ?? null;
    if (
      state.population !== 'customer' ||
      state.status !== 'active' ||
      state.emailVerifiedAt === null ||
      pending === null ||
      pendingAt === null ||
      // Compared at the store's precision: both instants are written by one unit at one `now`.
      pendingAt.epochMilliseconds !== requestedAt.epochMilliseconds ||
      // One boundary with the read and the purge (Sajad 5): lapsed is lapsed.
      this.pendingEmailChange(now, lifetimeMinutes) === null
    ) {
      return err({ code: 'link.rejected' });
    }
    const previous = state.email;
    const version = state.version + 1;
    const event = accountEvent('email-changed', {
      accountId: this.#state.id,
      population: this.#state.population,
      version,
      now,
    });
    this.#state = Object.freeze({
      ...state,
      email: pending,
      emailVerifiedAt: now,
      pendingEmail: null,
      pendingEmailRequestedAt: null,
      version,
    });
    this.#events.push(event);
    return ok(previous);
  }

  /**
   * Replaces a hash made with older parameters after a successful sign-in (identity design 6.5).
   * The password is the same, so `changedAt` stays and no event is recorded; the version rises
   * by one, so a concurrent change of the account wins or loses as a whole (platform persistence
   * 5.1: at most one event per version step).
   */
  rehashPassword(passwordHash: string): void {
    const credential = this.#state.credential;
    if (passwordHash === credential.passwordHash) return;
    this.#state = Object.freeze({
      ...this.#state,
      credential: Object.freeze({ ...credential, passwordHash }),
      version: this.#state.version + 1,
    });
  }

  /**
   * Replaces the password (identity design 3.5, 3.7, 6.5; SEL-05, ACC-04, AC 8, AC 32; slice 4):
   * the new hash, made by the caller outside any unit, and `changedAt = now`. Records
   * `identity.account-password-changed.v1` with its cause. Only an active account whose email is
   * verified takes one: a reset link is never issued to, nor used for, a disabled or unverified
   * account (3.7; an unverified person signs up again, 3.2), and a change needs a session, which
   * only such an account has (3.5). The sessions are the caller's: it revokes them in the same
   * unit, after it took the account's credential lock (`AccountRepository.lockCredential`).
   */
  replacePassword(input: {
    readonly passwordHash: string;
    readonly now: Temporal.Instant;
    readonly cause: PasswordChangeCause;
  }): Result<void, AccountNotEligible> {
    const { passwordHash, now, cause } = input;
    if (this.#state.status !== 'active' || this.#state.emailVerifiedAt === null) {
      return err({ code: 'account.not-eligible' });
    }
    const version = this.#state.version + 1;
    this.#state = Object.freeze({
      ...this.#state,
      credential: Object.freeze({ passwordHash, changedAt: now }),
      version,
    });
    this.#events.push(
      AccountPasswordChanged.record({
        aggregateId: this.#state.id,
        aggregateVersion: version,
        occurredAt: now,
        payload: { accountId: this.#state.id, cause },
      }),
    );
    return ok(undefined);
  }

  /**
   * The holder replaces the own display name (profile package). Only an active, verified account
   * may change it. A customer's starts null and is set here (buyer account Settings); it is never
   * cleared again. The name was parsed by
   * the caller (`parseDisplayName`, HF13). The same name changes nothing and records nothing; the
   * answer says whether this call changed it. Records `identity.account-display-name-changed.v1`.
   */
  rename(input: {
    readonly displayName: string;
    readonly now: Temporal.Instant;
  }): Result<boolean, AccountNotEligible> {
    const { displayName, now } = input;
    const state = this.#state;
    if (state.status !== 'active' || state.emailVerifiedAt === null) {
      return err({ code: 'account.not-eligible' });
    }
    if (displayName.trim() === '') throw new AccountInvariantError('display-name-required');
    if (state.displayName === displayName) return ok(false);
    const version = state.version + 1;
    const event = accountEvent('display-name-changed', {
      accountId: this.#state.id,
      population: this.#state.population,
      version,
      now,
    });
    this.#state = Object.freeze({ ...state, displayName, version });
    this.#events.push(event);
    return ok(true);
  }

  /**
   * The holder signed out the own other sessions (profile package 4), and at least one was
   * ended: a version step that records `identity.account-other-sessions-signed-out.v1`, which
   * sends the notice. The sessions themselves are revoked by the caller in the same unit.
   */
  recordOtherSessionsSignedOut(now: Temporal.Instant): void {
    const state = this.#state;
    const version = state.version + 1;
    this.#state = Object.freeze({ ...state, version });
    this.#events.push(
      AccountOtherSessionsSignedOut.record({
        aggregateId: state.id,
        aggregateVersion: version,
        occurredAt: now,
        payload: { accountId: state.id },
      }),
    );
  }

  /**
   * The holder sets the own display preferences (time zone, language), both already parsed by
   * the caller. Same values change nothing; the answer says whether this call changed them.
   * Records no event: nothing consumes them. Admin and seller-side accounts only.
   */
  setPreferences(input: {
    readonly timezone: string | null;
    readonly locale: string | null;
  }): Result<boolean, AccountNotEligible> {
    const state = this.#state;
    if (
      state.population === 'customer' ||
      state.status !== 'active' ||
      state.emailVerifiedAt === null
    ) {
      return err({ code: 'account.not-eligible' });
    }
    if ((state.timezone ?? null) === input.timezone && (state.locale ?? null) === input.locale) {
      return ok(false);
    }
    this.#state = Object.freeze({
      ...state,
      timezone: input.timezone,
      locale: input.locale,
      version: state.version + 1,
    });
    return ok(true);
  }

  /**
   * A customer keeps the own language on the account (buyer profile), already parsed by the
   * caller. The same value changes nothing; the answer says whether this call changed it.
   * Records no event: only the storefront reads it, from the session summary.
   */
  setLanguage(locale: string | null): Result<boolean, AccountNotEligible> {
    const state = this.#state;
    if (
      state.population !== 'customer' ||
      state.status !== 'active' ||
      state.emailVerifiedAt === null
    ) {
      return err({ code: 'account.not-eligible' });
    }
    if ((state.locale ?? null) === locale) return ok(false);
    this.#state = Object.freeze({ ...state, locale, version: state.version + 1 });
    return ok(true);
  }

  /**
   * A customer keeps the own storefront look on the account (buyer account Settings), both parts
   * already parsed by the caller. Same values change nothing; the answer says whether this call
   * changed them. Records no event: only the storefront reads it, from the session summary.
   */
  setAppearance(appearance: StorefrontAppearance): Result<boolean, AccountNotEligible> {
    const state = this.#state;
    if (
      state.population !== 'customer' ||
      state.status !== 'active' ||
      state.emailVerifiedAt === null
    ) {
      return err({ code: 'account.not-eligible' });
    }
    const current = state.appearance ?? null;
    if (
      (current?.palette ?? null) === appearance.palette &&
      (current?.textSize ?? null) === appearance.textSize
    ) {
      return ok(false);
    }
    this.#state = Object.freeze({
      ...state,
      appearance: Object.freeze({ palette: appearance.palette, textSize: appearance.textSize }),
      version: state.version + 1,
    });
    return ok(true);
  }

  /**
   * `active` → `disabled` (identity design 3.1; AC 11, AC 18; slice 8b), by an admin. Records
   * `identity.account-disabled.v1`. Only an admin or a customer account: a seller-side account
   * is never disabled by this path (Staff are removed from the team, a seller is suspended).
   * The guards that need other aggregates (not the actor itself, R1, the last full-access admin)
   * and the effects (every session revoked, open challenges void, in the same serializable unit)
   * belong to the use case.
   */
  disable(now: Temporal.Instant): Result<void, AccountStatusRefused> {
    const refused = statusChangeRefusal(this.#state.population, this.#state.status, 'disabled');
    if (refused !== null) return err(refused);
    this.changeStatus('disabled', now);
    return ok(undefined);
  }

  /** `disabled` → `active` (identity design 3.1; decided by Ali, 14.1-8): as {@link disable}. */
  enable(now: Temporal.Instant): Result<void, AccountStatusRefused> {
    const refused = statusChangeRefusal(this.#state.population, this.#state.status, 'active');
    if (refused !== null) return err(refused);
    this.changeStatus('active', now);
    this.#enabledAt = now;
    return ok(undefined);
  }

  private changeStatus(status: 'active' | 'disabled', now: Temporal.Instant): void {
    const version = this.#state.version + 1;
    const event = accountEvent(status === 'disabled' ? 'disabled' : 'enabled', {
      accountId: this.#state.id,
      population: this.#state.population,
      version,
      now,
    });
    this.#state = Object.freeze({ ...this.#state, status, version });
    this.#events.push(event);
  }

  private change(
    fields: Partial<AccountState>,
    now: Temporal.Instant,
    cause: 'unverified-replaced' | 'verified-notice',
    language: PageLanguage | null = null,
  ): void {
    const version = this.#state.version + 1;
    this.#state = Object.freeze({ ...this.#state, ...fields, version });
    const accountId = this.#state.id;
    const step = { aggregateId: accountId, aggregateVersion: version, occurredAt: now };
    this.#events.push(
      // Only the notice is a mail of its own: the other cause is mailed by its link request.
      language === null || cause !== 'verified-notice'
        ? SignUpRepeated.record({ ...step, payload: { accountId, cause } })
        : SignUpRepeatedV2.record({ ...step, payload: { accountId, cause, language } }),
    );
  }
}
