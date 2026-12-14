import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  Result,
  Temporal,
} from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { Account } from '../../domain/account';
import { accountRoleAssigned, SellerAccessFounded, SellerMemberAdded } from '../../domain/audit';
import type { EmailAddress } from '../../domain/email-address';
import type { LinkPurpose, OneTimeLink } from '../../domain/one-time-link';
import type { SellerAccess, SellerAccessStateCode } from '../../domain/seller-access';
import { openSession, type Session } from '../../domain/session';
import {
  blockAfterFailure,
  reservationVerdict,
  type ThrottleReservation,
  type ThrottleRule,
} from '../../domain/throttle';
import { AccountEmailTakenError, type AccountRepository } from '../ports/account.repository';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { OneTimeLinkRepository } from '../ports/one-time-link.repository';
import type { PasswordHasher, PasswordHasherBusy } from '../ports/password-hasher';
import { scopeOfPopulation } from '../../domain/role';
import type { RoleAssignmentRepository } from '../ports/seller-team.repository';
import type { SessionRepository } from '../ports/session.repository';
import type { SessionTokens, ThrottleKeys } from '../ports/session-secrets';
import type { SignInRecord, SignInRecordRepository } from '../ports/sign-in-record.repository';
import type { ThrottleCounter, ThrottleRepository } from '../ports/throttle.repository';
import type {
  AdminSecondStep,
  AdminSecondStepOutcome,
  AdminSecondStepPolicy,
} from './admin-second-step';
import type { DeviceCode } from '../../domain/device';
import { type SellerSignInDependencies, resolveSellerGate } from './seller-gate';
import type {
  SellerSecondStep,
  SellerSecondStepOutcome,
  SellerSecondStepPolicy,
} from './seller-second-step';
import type { SecurityEvents } from '../../../../platform/security-events/security-events';
import { recordSignInSecurityEvent } from '../security-events';

/** Where the request came from, as resolved per ADR-0037 (never a forwarded header). */
export interface SignInClient {
  /** The IPv4 address or the IPv6 /64: the key of the origin counters (HF3). */
  readonly origin: string;
  /** The full address, stored in the sign-in record (10.2). */
  readonly address: string;
  /**
   * The coarse device of the request (profile package 4), kept on a session it opens; absent
   * or null when unknown. Never the raw User-Agent.
   */
  readonly device?: DeviceCode | null;
}

/**
 * Who the attempt is for (identity design 6.3): the typed email, or, to confirm an email (3.2,
 * 6.7), the hash of the link's token in its place.
 */
export type SignInIdentifier =
  | { readonly kind: 'email'; readonly email: EmailAddress }
  /**
   * `tokenHash` null: the presented token does not have a token's shape; it still counts.
   * `purpose`: the link's purpose this attempt accepts (Hassan R1), `verify-email` when absent; a
   * link of any other purpose answers `link.rejected`, as an unknown one does.
   */
  | {
      readonly kind: 'link';
      readonly tokenHash: Uint8Array | null;
      readonly purpose?: LinkPurpose;
    };

/**
 * The closing step of a link attempt that is not an email verification (Hassan R1: the admin
 * email change's confirmation). It runs inside the closing unit, after the correct password, the
 * credential lock, the account read again (`account`) and the reservation given back, in place of
 * the verification and the session: it decides from the account and the link read with the token,
 * and either refuses (`err`, before it writes anything: the attempt is recorded `link.rejected`) or
 * makes its change, saves the account (with any re-hash already applied) and answers `outcome`,
 * the code of the sign-in record. No session is opened. A save that meets the unique email key
 * (`AccountEmailTakenError`) rolls the whole unit back and answers `link.rejected`.
 */
export type LinkCloser<T> = (closing: {
  readonly context: CallContext;
  readonly account: Account;
  readonly link: OneTimeLink;
  readonly now: Temporal.Instant;
}) => Promise<Result<{ readonly outcome: string; readonly value: T }, 'rejected'>>;

/** The populations that sign in with a password alone in Phase 2 (admins need a factor, slice 7). */
export type SignInPopulation = 'customer' | 'seller';

/**
 * The populations whose password step ends at step 5, never in a session: a second factor is
 * mandatory (admins, slice 7; agents, ADR-0045 decision 4).
 */
export type FactorPopulation = 'admin' | 'agent';

function isFactorPopulation(population: FlowPopulation): population is FactorPopulation {
  return population === 'admin' || population === 'agent';
}

/** The populations this sequence runs for: an admin's or agent's ends at step 5. */
type FlowPopulation = SignInPopulation | FactorPopulation;

/** A new session. The token goes into the cookie only, never a body or a log. */
export interface SignedIn {
  readonly code: 'signed-in';
  readonly token: string;
  readonly absoluteLifetimeSeconds: number;
  /**
   * Whether the cookie outlives the browser (`Max-Age` = the absolute lifetime): always for a
   * customer; for a seller only with "keep me signed in" (identity design 6.1).
   */
  readonly persistent: boolean;
  /** The seller's access state for a seller session (F2 step 8: a limited session); else null. */
  readonly sellerAccess: SellerAccessStateCode | null;
}

export type SignInRefusal =
  | { readonly code: 'credentials.invalid' }
  | { readonly code: 'email-verification-required' }
  | { readonly code: 'account.disabled' }
  | { readonly code: 'membership.none' }
  | {
      readonly code: 'seller-access.suspended';
      /**
       * The reason of the suspension, for the Seller Owner only (3.3, decision 9; slice 9): told
       * after full authentication. Absent for Staff, and once erased with the seller's key.
       */
      readonly reason?: string;
    }
  | { readonly code: 'link.rejected' }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | PasswordHasherBusy
  | { readonly code: 'access.unavailable' };

/** Refusals only the seller population can meet (3.3, 6.3 step 6). */
export const SELLER_ONLY_REFUSALS: ReadonlySet<string> = new Set([
  'membership.none',
  'seller-access.suspended',
]);
export type SellerOnlyRefusal = { readonly code: 'membership.none' | 'seller-access.suspended' };

export interface SignInDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly sessions: SessionRepository;
  readonly throttles: ThrottleRepository;
  readonly records: SignInRecordRepository;
  readonly securityEvents: SecurityEvents;
  readonly hasher: PasswordHasher;
  readonly tokens: SessionTokens;
  readonly keys: ThrottleKeys;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/** What the link variant needs on top: the links, and the outbox for the verification event. */
export interface LinkSignInDependencies {
  readonly links: OneTimeLinkRepository;
  readonly outbox: OutboxWriter;
}

/**
 * What the seller population needs on top: its membership and its seller's access (slice 5);
 * slice 9 adds the decisions and the grant read, for the owner's reason of a suspension.
 */
export type { SellerSignInDependencies };

/**
 * What the seller email confirmation needs on top (slice 6b): the audit writer for the founding
 * rows and the assignment store to name the founding role (identity design 5.5).
 */
export interface FoundingDependencies {
  readonly audit: AuditWriter;
  readonly assignments: RoleAssignmentRepository;
}

/** Options of one attempt. */
export interface SignInOptions {
  /** "Keep me signed in" (identity design 6.1): seller side only; ignored for a customer. */
  readonly keepSignedIn?: boolean;
}

type Reserved = { readonly reservation: ThrottleReservation; readonly rule: ThrottleRule };

type Refused =
  | 'credentials.invalid'
  | 'email-verification-required'
  | 'account.disabled'
  | 'membership.none'
  | 'seller-access.suspended'
  | 'link.rejected'
  | 'access.unavailable';

/** What the closing unit decided. */
type Closed =
  | {
      readonly kind: 'signed-in';
      readonly session: Session;
      readonly sellerAccess: SellerAccessStateCode | null;
    }
  | { readonly kind: 'admin-step'; readonly step: AdminSecondStepOutcome }
  | { readonly kind: 'seller-step'; readonly step: SellerSecondStepOutcome }
  | { readonly kind: 'link-closed'; readonly value: unknown }
  | { readonly kind: 'refused'; readonly code: Refused; readonly reason?: string };

/** What the reservation and closing units of one attempt produce, for every population. */
type Outcome =
  | { readonly kind: 'signed-in'; readonly value: SignedIn }
  | { readonly kind: 'admin-step'; readonly step: AdminSecondStepOutcome }
  | { readonly kind: 'seller-step'; readonly step: SellerSecondStepOutcome }
  | { readonly kind: 'link-closed'; readonly value: unknown };

const UNAVAILABLE = Object.freeze({ code: 'access.unavailable' as const });

/**
 * The sign-in sequence of identity design 6.3 (CUS-02, SEL-04; slices 2, 3 and 5) for one
 * population, shared by the use cases that run it: `SignInCustomer` and `SignInSeller` with the
 * typed email, `ConfirmCustomerEmail` and `ConfirmSellerEmail` with the link's token in its place
 * (3.2, 6.7 option B; 8.6 row 3). Not a use case itself: each use case declares its own access
 * rule and calls {@link run} from its `handle`. The population is fixed per instance: the
 * account is looked up within it, so the other population answers `credentials.invalid` (AC 3).
 *
 * 1. The generic per-origin limit ran before any identity code (the platform's rate limiter).
 * 2. **Reservation unit** (HF1): one short read-write unit counts the attempt and reads the
 *    account. With an email: the three sign-in counters, then the account by Market,
 *    population and normalised email. With a link: the link by its token hash, its account by
 *    id, then the same three counters, keyed by that account's email; a link that is unknown,
 *    of another purpose, Market or population, used or expired counts on `sign-in.origin`
 *    only and answers `link.rejected` without hashing (one answer for every cause). A counter
 *    at its threshold refuses the attempt without hashing. Counters unreachable: fail closed.
 * 3. **The password is verified outside any unit**, against a dummy hash when there is no
 *    account, so both paths cost one hash (HF12).
 * 4. **Closing unit** (HF11): after a correct password, takes the account's credential lock
 *    (`AccountRepository.lockCredential`; Hassan slice-2 N1) and re-reads the account, so a
 *    password reset or change that commits meanwhile is either seen here or revokes the session
 *    this unit opens (slice 4). A wrong password, an unknown address or a
 *    credential that changed since it was verified is `credentials.invalid`; the failure stays
 *    counted and a counter that reached its limit is blocked. A correct password releases the
 *    reservation. With a link: a disabled account is `account.disabled` and the link stays
 *    unused; otherwise the link is consumed by its conditional statement (a concurrent use,
 *    a new request or the expiry since step 2 answers `link.rejected`), the email is verified
 *    (`identity.account-email-verified.v1`) and sign-in continues. With an email: an
 *    unverified email is `email-verification-required` (Hassan I5) and a disabled account
 *    `account.disabled`. A seller-side account (slice 5) then needs an active membership
 *    (`membership.none`) and a seller that is not suspended (`seller-access.suspended`); both
 *    are checked before a link is consumed, so a refused link stays unused. A link that
 *    verifies a self-registered owner records `identity.seller-registered.v1` on the seller
 *    (8.2, M4) and, in the same unit, the three founding audit rows of 5.5 as `ANONYMOUS`
 *    (slice 6b): the seller access founded, the owner's membership, the owner's assignment.
 *    Then a hash with older parameters is replaced and a session with a new token is
 *    created; a seller session carries its seller and the answer its access state (`pending`
 *    and `rejected` sign in to a limited session, 3.3). Every attempt writes one sign-in record
 *    (never the email).
 *
 * Refusals are `ok` outcomes of their units, so the counters, the record and the block commit
 * (PN1).
 *
 * **Admins (slice 7b).** The same sequence through {@link runAdmin}, which ends at step 5 of 6.3
 * ({@link AdminSecondStep}): a correct password leads to a challenge, an enrolment link or the
 * HF2 lock answer, decided before the account's state is told, and never to a session (AC 10).
 *
 * **Item H (slice 7b; Mojtaba, tracked items of slice 4).** The closing unit takes the seller
 * access row's lock (`SellerAccessRepository.lockForSession`) before it reads the seller's state,
 * so a suspension that commits meanwhile either is seen here, or revokes the session this unit
 * opens.
 */
export class SignInFlow {
  readonly #logger = new Logger('SignIn');

  constructor(
    private readonly population: FlowPopulation,
    private readonly deps: SignInDependencies,
    private readonly linkDeps: LinkSignInDependencies | null = null,
    private readonly sellerDeps: SellerSignInDependencies | null = null,
    private readonly foundingDeps: FoundingDependencies | null = null,
    private readonly adminStep: AdminSecondStep | null = null,
    private readonly sellerStep: SellerSecondStep | null = null,
  ) {
    if (population === 'seller' && sellerDeps === null) {
      throw new Error('SignInFlow: the seller population needs the seller dependencies');
    }
    if (isFactorPopulation(population) !== (adminStep !== null)) {
      throw new Error('SignInFlow: the admin step is for, and only for, an admin or an agent');
    }
    if (sellerStep !== null && population !== 'seller') {
      throw new Error('SignInFlow: the seller step is for the seller population only');
    }
  }

  async run(
    context: CallContext,
    identifier: SignInIdentifier,
    password: string,
    client: SignInClient,
    options: SignInOptions = {},
  ): Promise<Result<SignedIn, SignInRefusal>> {
    if (isFactorPopulation(this.population)) {
      throw new Error('SignInFlow: an admin or an agent signs in through runAdmin (AC 10)');
    }
    if (identifier.kind === 'link' && (identifier.purpose ?? 'verify-email') !== 'verify-email') {
      throw new Error('SignInFlow: a link of another purpose closes through runLinkClose');
    }
    const outcome = await this.#run(
      context,
      identifier,
      password,
      client,
      options,
      null,
      null,
      null,
    );
    if (!outcome.ok) return outcome;
    if (outcome.value.kind !== 'signed-in') throw new Error('SignInFlow: a factor step');
    return ok(outcome.value.value);
  }

  /**
   * The sign-in sequence with a link of `purpose` in place of the email (Hassan R1): the same
   * reservation, counters, password check, credential lock and records as {@link run}, but the
   * closing unit runs `closer` in place of the verification and opens no session. Customer
   * population only. A disabled account answers `link.rejected` here (Hassan R7), never
   * `account.disabled`.
   */
  async runLinkClose<T>(
    context: CallContext,
    tokenHash: Uint8Array | null,
    purpose: LinkPurpose,
    password: string,
    client: SignInClient,
    closer: LinkCloser<T>,
  ): Promise<Result<T, SignInRefusal>> {
    if (this.population !== 'customer' || purpose === 'verify-email') {
      throw new Error('SignInFlow: runLinkClose is for a customer link of another purpose');
    }
    const outcome = await this.#run(
      context,
      { kind: 'link', tokenHash, purpose },
      password,
      client,
      {},
      null,
      null,
      closer,
    );
    if (!outcome.ok) return outcome;
    if (outcome.value.kind !== 'link-closed') throw new Error('SignInFlow: not a link close');
    return ok(outcome.value.value as T);
  }

  /**
   * A seller's password step when the account may have a second factor (identity design 6.3
   * steps 1 to 5; owner decision 2026-10-08: optional for sellers at launch): a session as
   * {@link run} gives, or the outcome of {@link SellerSecondStep} when the account has an active
   * factor. `sellerPolicy` was read before any unit; null fails closed for an account that has
   * a factor.
   */
  async runSeller(
    context: CallContext,
    email: EmailAddress,
    password: string,
    client: SignInClient,
    options: SignInOptions,
    sellerPolicy: SellerSecondStepPolicy | null,
  ): Promise<Result<SignedIn | SellerSecondStepOutcome, SignInRefusal>> {
    if (this.population !== 'seller' || this.sellerStep === null) {
      throw new Error('SignInFlow: runSeller needs the seller population and its step');
    }
    const outcome = await this.#run(
      context,
      { kind: 'email', email },
      password,
      client,
      options,
      null,
      sellerPolicy,
      null,
    );
    if (!outcome.ok) return outcome;
    if (outcome.value.kind === 'seller-step') return ok(outcome.value.step);
    if (outcome.value.kind !== 'signed-in') throw new Error('SignInFlow: an admin step');
    return ok(outcome.value.value);
  }

  /**
   * An admin's password step (identity design 6.3 steps 1 to 5; slice 7b): the outcome of
   * {@link AdminSecondStep}, or a refusal of steps 1 to 4. `adminPolicy` was read before any unit.
   */
  async runAdmin(
    context: CallContext,
    email: EmailAddress,
    password: string,
    client: SignInClient,
    adminPolicy: AdminSecondStepPolicy,
  ): Promise<Result<AdminSecondStepOutcome, SignInRefusal>> {
    if (!isFactorPopulation(this.population)) {
      throw new Error('SignInFlow: runAdmin is for admins and agents');
    }
    const outcome = await this.#run(
      context,
      { kind: 'email', email },
      password,
      client,
      {},
      adminPolicy,
      null,
      null,
    );
    if (!outcome.ok) return outcome;
    if (outcome.value.kind !== 'admin-step') throw new Error('SignInFlow: an admin session');
    return ok(outcome.value.step);
  }

  async #run(
    context: CallContext,
    identifier: SignInIdentifier,
    password: string,
    client: SignInClient,
    options: SignInOptions,
    adminPolicy: AdminSecondStepPolicy | null,
    sellerPolicy: SellerSecondStepPolicy | null,
    closer: LinkCloser<unknown> | null,
  ): Promise<Result<Outcome, SignInRefusal>> {
    const { market } = context;
    const { policy, keys, unitOfWork, throttles, accounts, hasher } = this.deps;
    const population = this.population;
    if (identifier.kind === 'link' && this.linkDeps === null) {
      throw new Error('SignInFlow: the link variant needs the link dependencies');
    }
    if (isFactorPopulation(population) && (identifier.kind !== 'email' || adminPolicy === null)) {
      throw new Error('SignInFlow: an admin signs in with an email and the admin policy');
    }
    // 6.1: "keep me signed in" is seller side only, and only where the Market offers it. An
    // admin's password opens no session; its lifetime is read where the session is opened.
    const kept =
      population === 'seller' && options.keepSignedIn === true
        ? policy.sessionLifetime(market, population, true)
        : null;
    const lifetime = isFactorPopulation(population)
      ? null
      : (kept ?? policy.sessionLifetime(market, population));
    if (!isFactorPopulation(population) && closer === null && lifetime === null) {
      return err(UNAVAILABLE);
    }
    const linkPurpose: LinkPurpose =
      identifier.kind === 'link' ? (identifier.purpose ?? 'verify-email') : 'verify-email';
    const persistent = population === 'customer' || kept !== null;
    const rules = policy.signInThrottles(market);
    const originCounter: ThrottleCounter = {
      kind: 'sign-in.origin',
      keyHash: keys.origin(market, client.origin),
      accountKey: null,
      rule: rules.origin,
    };
    const countersFor = (emailNormalized: string): readonly ThrottleCounter[] => {
      const accountKey = keys.account(market, population, emailNormalized);
      return [
        {
          kind: 'sign-in.account-origin',
          keyHash: keys.accountOrigin(market, population, emailNormalized, client.origin),
          accountKey,
          rule: rules.accountOrigin,
        },
        { kind: 'sign-in.account', keyHash: accountKey, accountKey, rule: rules.account },
        originCounter,
      ];
    };

    // Step 2: the reservation unit (HF1).
    let reservation: {
      readonly reserved: readonly Reserved[];
      readonly account: Account | null;
      readonly link: OneTimeLink | null;
      readonly refusal:
        | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
        | { readonly code: 'link.rejected' }
        | null;
    };
    try {
      const run = await unitOfWork.run(market, async () => {
        const now = this.deps.clock.now();
        let account: Account | null;
        let link: OneTimeLink | null = null;
        let counters: readonly ThrottleCounter[];
        let reservations: readonly ThrottleReservation[];
        if (identifier.kind === 'email') {
          counters = countersFor(identifier.email.normalized);
          reservations = await throttles.reserve(market, counters, now);
          account = await accounts.findByEmail(market, population, identifier.email.normalized);
        } else {
          link =
            identifier.tokenHash === null
              ? null
              : await this.linkDeps!.links.findByTokenHash(market, identifier.tokenHash);
          account =
            link !== null && link.usableFor(linkPurpose, now)
              ? await accounts.findById(market, link.state.accountId)
              : null;
          if (account !== null && account.state.population !== population) account = null;
          counters =
            account === null ? [originCounter] : countersFor(account.state.email.normalized);
          reservations = await throttles.reserve(market, counters, now);
        }
        const reserved = reservations.map((r, index) => ({
          reservation: r,
          rule: counters[index]!.rule,
        }));
        const verdict = reservationVerdict(reserved, now);
        const refusal = !verdict.allowed
          ? { code: 'request.throttled' as const, retryAfterSeconds: verdict.retryAfterSeconds }
          : identifier.kind === 'link' && account === null
            ? { code: 'link.rejected' as const }
            : null;
        if (refusal !== null) {
          await this.record(context, client, account?.state.id ?? null, refusal.code, null, now);
        }
        return ok({ reserved, account, link, refusal });
      });
      if (!run.ok) return err(UNAVAILABLE);
      reservation = run.value;
    } catch {
      // Fail closed: the counters could not be evaluated, so nothing is hashed (6.8).
      this.#logger.warn({
        msg: 'identity.sign-in.throttle-unavailable',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err(UNAVAILABLE);
    }
    if (reservation.refusal !== null) return err(reservation.refusal);
    const { reserved, account, link } = reservation;

    // Step 3: the hash check, outside any unit (HF12).
    const verified = await hasher.verify(
      password,
      account === null ? null : account.state.credential.passwordHash,
    );
    if (!verified.ok) {
      // Nothing was verified: the reservation is given back.
      const released = await this.#failClosed(context, 'release', () =>
        unitOfWork.run(market, async () => {
          await throttles.release(
            market,
            reserved.map((r) => r.reservation),
          );
          await this.record(
            context,
            client,
            account?.state.id ?? null,
            'request.busy',
            null,
            this.deps.clock.now(),
          );
          return ok(undefined);
        }),
      );
      if (!released.ok) return err(UNAVAILABLE);
      return err(verified.error);
    }
    const matches = account !== null && verified.value.matches;
    // Slow work before the closing unit: the new hash (older parameters) and the token.
    const rehashed = matches && verified.value.needsRehash ? await hasher.hash(password) : null;
    // An admin gets a challenge token in place of a session token (6.3 step 5).
    // A seller may be asked for a code instead (the account may have a factor): both tokens are
    // minted here, the one not used is dropped.
    const issued = !matches
      ? null
      : this.adminStep !== null
        ? this.adminStep.issueToken()
        : this.deps.tokens.issue();
    const challengeIssued =
      matches && this.sellerStep !== null && identifier.kind === 'email'
        ? this.sellerStep.issueToken()
        : null;

    // Step 4: the closing unit (HF11).
    const closed = await this.#failClosed(context, 'closing', () =>
      unitOfWork.run(market, async (): Promise<Result<Closed, never>> => {
        const now = this.deps.clock.now();
        // Hassan slice-2 N1: before the stored hash is compared, the account's credential lock
        // is taken (one statement that changes no value), and the account is read after it. A
        // password reset or change takes the same lock before it replaces the hash and revokes
        // the sessions, so the two serialise at READ COMMITTED: either this unit commits its
        // session first and the change revokes it, or this unit reads the new hash and refuses.
        // A failed attempt takes no lock.
        let current: Account | null = null;
        if (matches && account !== null && issued !== null) {
          const locked = await accounts.lockCredential(market, account.state.id);
          current = locked ? await accounts.findById(market, account.state.id) : null;
        }
        if (
          !matches ||
          account === null ||
          issued === null ||
          current === null ||
          current.state.credential.passwordHash !== account.state.credential.passwordHash
        ) {
          const blocks = reserved.flatMap(({ reservation: r, rule }) => {
            const until = blockAfterFailure(r, rule, now);
            return until === null ? [] : [{ reservation: r, until }];
          });
          if (blocks.length > 0) await throttles.block(market, blocks);
          await this.record(
            context,
            client,
            account?.state.id ?? null,
            'credentials.invalid',
            null,
            now,
          );
          return ok({ kind: 'refused', code: 'credentials.invalid' });
        }
        await throttles.release(
          market,
          reserved.map((r) => r.reservation),
        );
        const accountId = current.state.id;
        const refuse = async (code: Refused): Promise<Result<Closed, never>> => {
          await this.record(context, client, accountId, code, null, now);
          return ok({ kind: 'refused', code });
        };
        // Hassan R1, R6: a link of another purpose closes through its own step, and no session.
        if (closer !== null && link !== null) {
          // R7: a disabled account is one more cause of link.rejected; the link stays unused.
          if (current.state.status !== 'active') return refuse('link.rejected');
          if (rehashed !== null && rehashed.ok) current.rehashPassword(rehashed.value);
          const closing = await closer({ context, account: current, link, now });
          if (!closing.ok) return refuse('link.rejected');
          await this.record(context, client, accountId, closing.value.outcome, null, now);
          return ok({ kind: 'link-closed', value: closing.value.value });
        }
        // 3.1: no link is used for a disabled account; it stays unused.
        if (link !== null && current.state.status !== 'active') return refuse('account.disabled');
        if (link === null && !current.isEmailVerified) {
          return refuse('email-verification-required');
        }
        // Step 5 for an admin (slice 7b), before the account's state is told (6.3): a password
        // alone never opens an admin session (AC 10).
        if (this.adminStep !== null && adminPolicy !== null) {
          if (rehashed !== null && rehashed.ok) current.rehashPassword(rehashed.value);
          if (current.state.version !== current.persistedVersion) {
            await accounts.save(market, current);
          }
          const step = await this.adminStep.decide(context, current, adminPolicy, issued, now);
          await this.record(context, client, accountId, step.code, null, now);
          return ok({ kind: 'admin-step', step });
        }
        // Step 5 for a seller (optional factor), before the account's state is told (6.3): an
        // active factor leads to a challenge, never to a session. A link (the email
        // confirmation) never meets one: only an unverified account has a usable link, and an
        // unverified account cannot have enrolled.
        if (this.sellerStep !== null && challengeIssued !== null) {
          const step = await this.sellerStep.decide(
            context,
            current,
            sellerPolicy,
            challengeIssued,
            now,
          );
          if (step !== null) {
            // No Market policy for an account that has a factor: refused, never a session.
            if (step.code === 'access.unavailable') return refuse('access.unavailable');
            if (rehashed !== null && rehashed.ok) current.rehashPassword(rehashed.value);
            if (current.state.version !== current.persistedVersion) {
              await accounts.save(market, current);
            }
            await this.record(context, client, accountId, step.code, null, now);
            return ok({ kind: 'seller-step', step });
          }
        }
        if (current.state.status !== 'active') return refuse('account.disabled');
        // Step 6 for the seller side (3.3): an active membership and a seller not suspended.
        // Read before a link is consumed, so a refused link stays unused.
        let seller: SellerAccess | null = null;
        if (population === 'seller') {
          const gate = await resolveSellerGate(this.sellerDeps!, market, accountId);
          if (gate.kind === 'refused') {
            if (gate.code === 'membership.none') return refuse('membership.none');
            await this.record(context, client, accountId, 'seller-access.suspended', null, now);
            return ok({
              kind: 'refused',
              code: 'seller-access.suspended',
              ...(gate.reason === undefined ? {} : { reason: gate.reason }),
            });
          }
          seller = gate.seller;
        }
        let founded = false;
        if (link !== null) {
          // Bound to the link read in the reservation unit: a link re-issued (or consumed)
          // since then has another version, and this use is refused (Hassan L1).
          const consumed = await this.linkDeps!.links.consume(
            market,
            link.state.id,
            link.state.version,
            now,
          );
          if (!consumed) return refuse('link.rejected');
          // 8.2, M4: the owner's verification publishes a self-registered seller, once.
          if (current.verifyEmail(now) && seller !== null && seller.state.origin === 'self') {
            founded = seller.recordRegistered(accountId, now);
          }
        }
        if (rehashed !== null && rehashed.ok) current.rehashPassword(rehashed.value);
        // One save for every change of this unit (Hassan L2): the verified email and a re-hash
        // step the version twice, and a second save of the same object would be stale.
        if (current.state.version !== current.persistedVersion) {
          await accounts.save(market, current);
        }
        if (seller !== null && seller.state.version !== seller.persistedVersion) {
          await this.sellerDeps!.sellerAccess.save(market, seller);
        }
        const events = [...current.pendingEvents, ...(seller?.pendingEvents ?? [])];
        if (events.length > 0) await this.linkDeps!.outbox.append(context, events);
        // 5.5 (slice 6b): the founding takes effect now, so its rows are written now, once.
        if (founded && seller !== null) await this.#recordFounding(context, seller, accountId);
        if (lifetime === null) throw new Error('SignInFlow: no lifetime for a session');
        const session = openSession({
          id: this.deps.ids.next<'Session'>(),
          marketId: market.marketId,
          accountId,
          population,
          sellerId: seller?.state.sellerId ?? null,
          transport: 'cookie',
          device: client.device ?? null,
          lifetime,
          now,
        });
        await this.deps.sessions.add(market, session, issued.tokenHash);
        await this.record(context, client, accountId, 'signed-in', session.id, now);
        return ok({ kind: 'signed-in', session, sellerAccess: seller?.state.state ?? null });
      }),
    );
    if (!closed.ok && closed.error === 'rejected') {
      // The unique email key refused the closing step's save: the unit rolled back as a whole
      // (the link stays unused, the attempt stays counted). The attempt is still recorded.
      const recorded = await this.#failClosed(context, 'closing', () =>
        unitOfWork.run(market, async () => {
          await this.record(
            context,
            client,
            account?.state.id ?? null,
            'link.rejected',
            null,
            this.deps.clock.now(),
          );
          return ok(undefined);
        }),
      );
      return recorded.ok ? err({ code: 'link.rejected' }) : err(UNAVAILABLE);
    }
    if (!closed.ok) return err(UNAVAILABLE);
    const outcome = closed.value;
    if (outcome.kind === 'refused') {
      return outcome.code === 'seller-access.suspended' && outcome.reason !== undefined
        ? err({ code: outcome.code, reason: outcome.reason })
        : err({ code: outcome.code });
    }
    if (outcome.kind === 'admin-step') return ok({ kind: 'admin-step', step: outcome.step });
    if (outcome.kind === 'seller-step') return ok({ kind: 'seller-step', step: outcome.step });
    if (outcome.kind === 'link-closed') return ok({ kind: 'link-closed', value: outcome.value });
    return ok({
      kind: 'signed-in',
      value: {
        code: 'signed-in',
        token: issued!.token,
        absoluteLifetimeSeconds: lifetime!.absoluteLifetimeSeconds,
        persistent,
        sellerAccess: outcome.sellerAccess,
      },
    });
  }

  /**
   * The three founding rows of identity design 5.5 (`platform-audit.md` 5, Q1): the seller
   * access founded, the Seller Owner's membership and the assignment of the seller's system
   * role, each naming `sellerId`, `accountId` and `boundSubjectId` (the account the link and
   * password bind, W4a). The writer derives the `ANONYMOUS` actor from the context. Any refusal
   * throws, so the verification, the event and the session roll back with it (fail closed).
   */
  async #recordFounding(
    context: CallContext,
    seller: SellerAccess,
    accountId: Id<'Account'>,
  ): Promise<void> {
    if (this.foundingDeps === null) {
      throw new Error('SignInFlow: founding a seller needs the founding dependencies');
    }
    const { audit, assignments } = this.foundingDeps;
    const assignment = await assignments.findByAccount(context.market, accountId);
    const scope = scopeOfPopulation(this.population);
    if (assignment === null || scope === null) {
      throw new Error('SignInFlow: a self-registered owner has no founding assignment');
    }
    const { sellerId } = seller.state;
    const { roleId } = assignment.state;
    const named = { sellerId, accountId, boundSubjectId: accountId };
    await audit.record(
      context,
      SellerAccessFounded.entry(sellerId, {
        after: { ...named, state: seller.state.state, origin: seller.state.origin },
      }),
    );
    await audit.record(
      context,
      SellerMemberAdded.entry(sellerId, { after: { ...named, roleId, founding: true } }),
    );
    await audit.record(
      context,
      accountRoleAssigned(accountId, { ...named, roleId, scope, founding: true }),
    );
  }

  /**
   * Runs a unit after the reservation and answers access.unavailable when it throws, like the
   * reservation unit does (6.8): no session is opened and the attempt stays counted.
   */
  async #failClosed<T, E>(
    context: CallContext,
    unit: 'release' | 'closing',
    run: () => Promise<Result<T, E>>,
  ): Promise<Result<T, E | 'unavailable' | 'rejected'>> {
    try {
      return await run();
    } catch (error) {
      // Only a link close saves an address: the unique key's refusal is its `link.rejected`.
      if (unit === 'closing' && error instanceof AccountEmailTakenError) return err('rejected');
      this.#logger.warn({
        msg: 'identity.sign-in.unit-unavailable',
        unit,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return err('unavailable');
    }
  }

  /** One sign-in record (identity design 10.2): never the typed email or a token. */
  private async record(
    context: CallContext,
    client: SignInClient,
    accountId: Id<'Account'> | null,
    outcome: string,
    sessionId: Id<'Session'> | null,
    now: Temporal.Instant,
  ): Promise<void> {
    const record: SignInRecord = {
      id: this.deps.ids.next<'SignInRecord'>(),
      population: this.population,
      accountId,
      outcome,
      occurredAt: now,
      address: client.address,
      sessionId,
      correlationId: context.correlationId,
      device: client.device ?? null,
    };
    await this.deps.records.add(context.market, record);
    await recordSignInSecurityEvent(this.deps.securityEvents, context, record);
  }
}
