import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { SellerSignUpSwitch } from '../../../../platform/market-config/seller-sign-up-switch';
import type { SecurityEvents } from '../../../../platform/security-events/security-events';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { Account } from '../../domain/account';
import { parseEmailAddress } from '../../domain/email-address';
import { LINK_PURPOSES } from '../../domain/one-time-link';
import { checkNewPassword, type PasswordRejected } from '../../domain/password-policy';
import { SellerAccess } from '../../domain/seller-access';
import { passwordWindowLeft, type SellerSignUpRequest } from '../../domain/seller-sign-up-request';
import { openSession, type SessionLifetime } from '../../domain/session';
import { recordEmailCodeAttempt } from '../email-code/email-code-session';
import type { CommonPasswordList } from '../ports/common-password-list';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { OneTimeLinkRepository } from '../ports/one-time-link.repository';
import type { PasswordHasher, PasswordHasherBusy } from '../ports/password-hasher';
import type { SecondFactorRepository } from '../ports/second-factor.repository';
import type { SellerSignUpJourneyRepository } from '../ports/seller-sign-up-journey.repository';
import type { SellerSignUpRequestRepository } from '../ports/seller-sign-up-request.repository';
import type { SellerSignUpSecrets } from '../ports/seller-sign-up-secrets';
import type { RoleRepository } from '../ports/seller-team.repository';
import type { SessionRepository } from '../ports/session.repository';
import type { SessionTokens, ThrottleKeys } from '../ports/session-secrets';
import type { SignInChallengeRepository } from '../ports/sign-in-challenge.repository';
import type { SignInRecordRepository } from '../ports/sign-in-record.repository';
import type { ThrottleRepository } from '../ports/throttle.repository';
import {
  foundSelfRegisteredSeller,
  recordSellerFounding,
  type FoundSellerDependencies,
} from '../sellers/found-seller';
import type { SignedIn, SignInClient } from '../sign-in/sign-in-flow';
import { resolveSellerGate, type SellerSignInDependencies } from '../sign-in/seller-gate';

export interface CompleteSellerSignUpInput {
  readonly password: string;
  /** The browser token of this browser's sign-up cookie; null when it sent none. */
  readonly browserToken: string | null;
  readonly client: SignInClient;
}

export type CompleteSellerSignUpOutput = SignedIn;

export type CompleteSellerSignUpFailure =
  | PasswordRejected
  | PasswordHasherBusy
  | { readonly code: 'seller-sign-up.closed' }
  /** No verified request for this browser, or its window ended or it was used. */
  | { readonly code: 'code.expired' }
  /** The address got a verified account since the code was entered; it is not changed. */
  | { readonly code: 'account-exists' }
  | { readonly code: 'access.unavailable' };

export interface CompleteSellerSignUpDependencies
  extends FoundSellerDependencies, SellerSignInDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sellerSignUps: SellerSignUpRequestRepository;
  readonly sellerSignUpJourneys: SellerSignUpJourneyRepository;
  readonly sellerSignUpSecrets: SellerSignUpSecrets;
  readonly signUpSwitch: SellerSignUpSwitch;
  readonly roles: RoleRepository;
  readonly links: OneTimeLinkRepository;
  readonly factors: SecondFactorRepository;
  readonly challenges: SignInChallengeRepository;
  readonly sessions: SessionRepository;
  readonly throttles: ThrottleRepository;
  readonly keys: ThrottleKeys;
  readonly records: SignInRecordRepository;
  readonly securityEvents: SecurityEvents;
  readonly audit: AuditWriter;
  readonly outbox: OutboxWriter;
  readonly tokens: SessionTokens;
  readonly hasher: PasswordHasher;
  readonly commonPasswords: CommonPasswordList;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
}

type Completed =
  | {
      readonly kind: 'signed-in';
      readonly accountId: Id<'Account'>;
      readonly seller: SellerAccess;
      readonly claimed: boolean;
    }
  | { readonly kind: 'refused'; readonly code: 'code.expired' | 'account-exists' };

/**
 * The person sets a password on the seller panel after the right code (ADR-0071 decision 6). Rule
 * `anonymous`. Only a request this browser verified, within its window and not used yet, gets here.
 *
 * The switch is asked again, before any store is read. The password is checked and hashed outside
 * every unit (HF12), after a cheap read, so a stale cookie never buys a hash. Then one serializable
 * unit (HF8) uses the request by its guarded statement and reads the address again:
 *
 * - no account: the seller, its owner's account, verified by the code, and its team are created as
 *   in the password sign-up (`foundSelfRegisteredSeller`);
 * - a sign-up nobody confirmed: it is claimed. Under the account's credential lock its password and
 *   name are replaced and its email verified; its second factor is removed, every open link and
 *   challenge voided, its sign-in counters cleared and its sessions ended, so whoever made it has no
 *   way in. Its seller stays the same one;
 * - any other account: `account-exists`. The request is used and the account is not changed.
 *
 * For the first two the seller is registered (`identity.seller-registered.v1`, as after an email
 * link), the three founding audit rows are written and a seller session opens. An error rolls all of
 * it back, the use of the request with it.
 */
export class CompleteSellerSignUp extends UseCase<
  CompleteSellerSignUpInput,
  CompleteSellerSignUpOutput,
  CompleteSellerSignUpFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.complete-seller-sign-up',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('CompleteSellerSignUp');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CompleteSellerSignUpDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CompleteSellerSignUpInput,
  ): Promise<Result<CompleteSellerSignUpOutput, CompleteSellerSignUpFailure>> {
    const { market } = context;
    const { policy, unitOfWork, sellerSignUps, sellerSignUpJourneys } = this.deps;
    if (!(await this.deps.signUpSwitch.isOpen(context))) {
      return err({ code: 'seller-sign-up.closed' });
    }
    const codePolicy = policy.sellerSignUpCodePolicy(market);
    const lifetime = policy.sessionLifetime(market, 'seller');
    if (codePolicy === null || lifetime === null) return err({ code: 'access.unavailable' });
    const tokenHash =
      input.browserToken === null
        ? null
        : this.deps.sellerSignUpSecrets.browserTokenHashOf(input.browserToken);
    if (tokenHash === null) return err({ code: 'code.expired' });

    /** The request this browser verified, while its window is open; else null. */
    const usable = async (now: Temporal.Instant): Promise<SellerSignUpRequest | null> => {
      const request = await sellerSignUps.findByBrowserTokenHash(market, tokenHash);
      return request !== null && passwordWindowLeft(request, codePolicy, now) !== null
        ? request
        : null;
    };

    let found: SellerSignUpRequest | null;
    try {
      const read = await unitOfWork.run(
        market,
        async () => ok(await usable(this.deps.clock.now())),
        { readOnly: true },
      );
      if (!read.ok) return err({ code: 'access.unavailable' });
      found = read.value;
    } catch {
      this.log('read-unavailable', context);
      return err({ code: 'access.unavailable' });
    }
    if (found === null) return err({ code: 'code.expired' });

    const checked = checkNewPassword(
      input.password,
      policy.passwordRules(market, 'seller'),
      { email: found.emailNormalized, displayName: found.displayName },
      (comparable) => this.deps.commonPasswords.isCommon(comparable),
    );
    if (!checked.ok) return err(checked.error);
    const hashed = await this.deps.hasher.hash(input.password);
    if (!hashed.ok) return err(hashed.error);

    const issued = this.deps.tokens.issue();
    let completed: Completed;
    try {
      const run = await unitOfWork.run(
        market,
        async (): Promise<Result<Completed, 'unavailable'>> => {
          const now = this.deps.clock.now();
          const request = await usable(now);
          if (
            request === null ||
            // The password was checked against this request's name and address.
            request.id !== found.id ||
            !(await sellerSignUps.markCompleted(market, request.id, now))
          ) {
            return ok({ kind: 'refused', code: 'code.expired' });
          }
          const existing = await this.deps.accounts.findByEmail(
            market,
            'seller',
            request.emailNormalized,
          );
          const done =
            existing === null
              ? await this.create(context, request, hashed.value, now)
              : await this.claim(context, input.client, existing, request, hashed.value, now);
          if (!done.ok) return done;
          if (done.value.kind === 'refused') {
            await sellerSignUpJourneys.hadAccount(market, request.id);
            return done;
          }
          const { accountId, seller } = done.value;
          await sellerSignUpJourneys.accountMade(market, request.id, seller.state.sellerId);
          await recordSellerFounding(this.deps, context, seller, accountId);
          await this.openSellerSession(
            context,
            input.client,
            accountId,
            seller,
            lifetime,
            issued.tokenHash,
            now,
          );
          return done;
        },
        { isolation: 'serializable' },
      );
      if (!run.ok) {
        this.log('unavailable', context);
        return err({ code: 'access.unavailable' });
      }
      completed = run.value;
    } catch {
      this.log('unit-unavailable', context);
      return err({ code: 'access.unavailable' });
    }
    if (completed.kind === 'refused') {
      this.log(completed.code, context);
      return err({ code: completed.code });
    }
    this.log(completed.claimed ? 'claimed' : 'created', context);
    return ok({
      code: 'signed-in',
      token: issued.token,
      absoluteLifetimeSeconds: lifetime.absoluteLifetimeSeconds,
      persistent: false,
      sellerAccess: completed.seller.state.state,
    });
  }

  /** Inside the unit: a new seller with its owner, whose mailbox the code proved. */
  private async create(
    context: CallContext,
    request: SellerSignUpRequest,
    passwordHash: string,
    now: Temporal.Instant,
  ): Promise<Result<Completed, 'unavailable'>> {
    const { market } = context;
    const { ids } = this.deps;
    const ownerRole = await this.deps.roles.findSystemRole(market, 'seller');
    if (ownerRole === null) return err('unavailable');
    const email = parseEmailAddress(request.emailTyped);
    if (!email.ok) throw new Error('CompleteSellerSignUp: a stored address does not parse');
    const account = Account.registerSeller({
      id: ids.next<'Account'>(),
      marketId: market.marketId,
      email: email.value,
      displayName: request.displayName,
      passwordHash,
      now,
    });
    account.verifyEmail(now);
    const seller = SellerAccess.forSelfRegistration({
      sellerId: ids.next<'Seller'>(),
      marketId: market.marketId,
      approvalRequired: this.deps.policy.sellerApprovalRequired(market),
      now,
    });
    seller.recordRegistered(account.state.id, now);
    const added = await foundSelfRegisteredSeller(this.deps, market, {
      access: seller,
      account,
      ownerRole,
      now,
    });
    // An error result rolls the unit back, the seller access and its key with it.
    if (!added.ok) return err('unavailable');
    await this.deps.outbox.append(context, [...account.pendingEvents, ...seller.pendingEvents]);
    return ok({ kind: 'signed-in', accountId: account.state.id, seller, claimed: false });
  }

  /** Inside the unit: the account this address already has, claimed when nobody confirmed it. */
  private async claim(
    context: CallContext,
    client: SignInClient,
    existing: Account,
    request: SellerSignUpRequest,
    passwordHash: string,
    now: Temporal.Instant,
  ): Promise<Result<Completed, 'unavailable'>> {
    const { market } = context;
    const { accounts } = this.deps;
    const accountId = existing.state.id;
    // As every change of a credential (HF11): the lock, then the account as it now is.
    const locked = await accounts.lockCredential(market, accountId);
    const account = locked ? await accounts.findById(market, accountId) : null;
    if (account === null) return err('unavailable');
    const claimed = account.claimSeller({ passwordHash, displayName: request.displayName, now });
    if (!claimed) {
      await this.record(context, client, accountId, 'email-code.account-exists', null, now);
      return ok({ kind: 'refused', code: 'account-exists' });
    }
    const gate = await resolveSellerGate(this.deps, market, accountId);
    // Only a self-registered owner is ever unconfirmed, and its seller is not registered yet.
    if (gate.kind === 'refused' || !gate.seller.recordRegistered(accountId, now)) {
      return err('unavailable');
    }
    await accounts.save(market, account);
    await this.deps.sellerAccess.save(market, gate.seller);
    // Throttle rows before challenge rows, as in a password reset (data design 3.3).
    await this.deps.throttles.clearAccount(
      market,
      this.deps.keys.account(market, 'seller', account.state.email.normalized),
    );
    await this.deps.challenges.voidAllOf(market, accountId);
    await this.deps.factors.removeOf(market, accountId);
    for (const purpose of LINK_PURPOSES) {
      await this.deps.links.cancelUnused(market, accountId, purpose);
    }
    await this.deps.sessions.revokeAllOf(context, accountId, 'password-reset', now, null);
    await this.record(context, client, accountId, 'password-reset', null, now);
    await this.deps.outbox.append(context, [
      ...account.pendingEvents,
      ...gate.seller.pendingEvents,
    ]);
    return ok({ kind: 'signed-in', accountId, seller: gate.seller, claimed: true });
  }

  private async openSellerSession(
    context: CallContext,
    client: SignInClient,
    accountId: Id<'Account'>,
    seller: SellerAccess,
    lifetime: SessionLifetime,
    tokenHash: Uint8Array,
    now: Temporal.Instant,
  ): Promise<void> {
    const { market } = context;
    const session = openSession({
      id: this.deps.ids.next<'Session'>(),
      marketId: market.marketId,
      accountId,
      population: 'seller',
      sellerId: seller.state.sellerId,
      transport: 'cookie',
      device: client.device ?? null,
      lifetime,
      // After a claim ended every session at `now`: a session is cut off by such an end unless it
      // began later (`sessionsInvalidatedAt`).
      now: now.add({ milliseconds: 1 }),
    });
    await this.deps.sessions.add(market, session, tokenHash);
    await this.record(context, client, accountId, 'signed-in', session.id, now);
  }

  private async record(
    context: CallContext,
    client: SignInClient,
    accountId: Id<'Account'>,
    outcome: string,
    sessionId: Id<'Session'> | null,
    now: Temporal.Instant,
  ): Promise<void> {
    await recordEmailCodeAttempt(
      this.deps,
      context,
      client,
      accountId,
      outcome,
      sessionId,
      now,
      'seller',
    );
  }

  /** Outcome codes only: never the address, the name, the password or a token (P 12.3). */
  private log(outcome: string, context: CallContext): void {
    this.#logger.log({
      msg: 'identity.complete-seller-sign-up',
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
