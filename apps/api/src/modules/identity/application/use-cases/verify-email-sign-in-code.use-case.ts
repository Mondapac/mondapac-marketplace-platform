import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  emailCodeStateAt,
  parseEmailCode,
  signUpWindowEnd,
  type EmailCodePolicy,
  type EmailSignInCode,
} from '../../domain/email-sign-in-code';
import { blockAfterFailure, reservationVerdict } from '../../domain/throttle';
import {
  openEmailCodeSession,
  recordEmailCodeAttempt,
  type EmailCodeSessionDependencies,
  type EmailCodeSignedIn,
} from '../email-code/email-code-session';
import type { EmailCodes } from '../ports/email-code-secrets';
import type { EmailSignInCodeRepository } from '../ports/email-sign-in-code.repository';
import type { ThrottleKeys } from '../ports/session-secrets';
import type { ThrottleRepository } from '../ports/throttle.repository';
import type { SignInClient } from '../sign-in/sign-in-flow';
import type { FieldProblem } from './register-customer.use-case';

export interface VerifyEmailSignInCodeInput {
  readonly code: unknown;
  /** The browser token of this browser's code cookie; null when it sent none. */
  readonly browserToken: string | null;
  readonly client: SignInClient;
}

/**
 * The correct code: an existing account signs in; an address without one goes on to the
 * "Welcome" step (`CompleteEmailSignUp`), which alone creates the account. Only now, after the
 * mailbox is proven, is membership told (design v3 section 8).
 */
export type VerifyEmailSignInCodeOutput =
  | EmailCodeSignedIn
  | {
      readonly code: 'welcome-required';
      /** The address as typed, for "sam@example.com · verified" on the Welcome step. */
      readonly email: string;
      readonly windowSeconds: number;
    };

export type VerifyEmailSignInCodeFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | { readonly code: 'email-code.unavailable' }
  /** No request for this browser, or it expired, was replaced or was used: ask for a new code. */
  | { readonly code: 'code.expired' }
  | { readonly code: 'code.invalid'; readonly attemptsLeft: number }
  | { readonly code: 'code.attempts-exhausted' }
  /** The address's wrong codes reached the limit across codes (10 a day): the wait. */
  | { readonly code: 'code.locked'; readonly retryAfterSeconds: number }
  | { readonly code: 'account.disabled' }
  | { readonly code: 'access.unavailable' };

export interface VerifyEmailSignInCodeDependencies extends EmailCodeSessionDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly emailSignInCodes: EmailSignInCodeRepository;
  readonly emailCodes: EmailCodes;
  readonly throttles: ThrottleRepository;
  readonly keys: ThrottleKeys;
}

type Decided =
  | { readonly kind: 'signed-in'; readonly token: string }
  | { readonly kind: 'welcome'; readonly email: string; readonly windowSeconds: number }
  | { readonly kind: 'refused'; readonly failure: VerifyEmailSignInCodeFailure };

const UNAVAILABLE = Object.freeze({ code: 'access.unavailable' as const });
const EXPIRED: Decided = Object.freeze({
  kind: 'refused' as const,
  failure: { code: 'code.expired' as const },
});

/**
 * The code step (buyer sign-in redesign phase 1, design v3 sections 3 and 8). Rule `anonymous`.
 * The request is found only by this browser's cookie, so a code works only where it was asked
 * for. In one unit, so every refusal and its counters commit (PN1):
 *
 * 1. The request's state: none, expired, replaced or used is `code.expired`; one whose attempts
 *    are spent is `code.attempts-exhausted`. A request already verified for an address without
 *    an account (a reload of the Welcome step) answers `welcome-required` again within its window.
 * 2. The address's `email-code.account` counter is reserved (10 wrong codes a day, then a
 *    24-hour lock): refused, `code.locked` with the wait.
 * 3. One attempt on the request is reserved by a guarded statement (HF1), then the keyed hash of
 *    the presented code is compared in constant time.
 * 4. Wrong: the counter attempt stays (the one that reaches the limit blocks it), and the answer
 *    is `code.invalid` with the attempts left. Right: the counter attempt is given back, the
 *    request is verified, and the account is read: active, it signs in (its email verified if it
 *    was not) and the request is used; disabled, `account.disabled`; none, `welcome-required`.
 *
 * Every outcome writes one sign-in record; never the email, the code or a token.
 */
export class VerifyEmailSignInCode extends UseCase<
  VerifyEmailSignInCodeInput,
  VerifyEmailSignInCodeOutput,
  VerifyEmailSignInCodeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.verify-email-sign-in-code',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('VerifyEmailSignInCode');

  constructor(
    gate: UseCaseGate,
    private readonly deps: VerifyEmailSignInCodeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: VerifyEmailSignInCodeInput,
  ): Promise<Result<VerifyEmailSignInCodeOutput, VerifyEmailSignInCodeFailure>> {
    const { market } = context;
    const policy = this.deps.policy.emailCodePolicy(market);
    if (policy === null) return err({ code: 'email-code.unavailable' });
    if (this.deps.policy.sessionLifetime(market, 'customer') === null) return err(UNAVAILABLE);
    const code = parseEmailCode(input.code);
    if (code === null) {
      return err({ code: 'validation.failed', fields: [{ path: 'code', code: 'format' }] });
    }
    const tokenHash =
      input.browserToken === null
        ? null
        : this.deps.emailCodes.browserTokenHashOf(input.browserToken);
    if (tokenHash === null) return err({ code: 'code.expired' });

    let decided: Decided;
    try {
      const run = await this.deps.unitOfWork.run(
        market,
        async (): Promise<Result<Decided, never>> => {
          const request = await this.deps.emailSignInCodes.findByBrowserTokenHash(
            market,
            tokenHash,
          );
          return ok(await this.decide(context, input.client, policy, request, code));
        },
      );
      if (!run.ok) return err(UNAVAILABLE);
      decided = run.value;
    } catch {
      this.#logger.warn({
        msg: 'identity.verify-email-sign-in-code.unit-unavailable',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err(UNAVAILABLE);
    }
    const lifetime = this.deps.policy.sessionLifetime(market, 'customer')!;
    this.log(context, decided.kind === 'refused' ? decided.failure.code : decided.kind);
    if (decided.kind === 'signed-in') {
      return ok({
        code: 'signed-in',
        token: decided.token,
        absoluteLifetimeSeconds: lifetime.absoluteLifetimeSeconds,
        created: false,
      });
    }
    if (decided.kind === 'welcome') {
      return ok({
        code: 'welcome-required',
        email: decided.email,
        windowSeconds: decided.windowSeconds,
      });
    }
    return err(decided.failure);
  }

  /** Inside the unit: the steps of the class comment. */
  private async decide(
    context: CallContext,
    client: SignInClient,
    policy: EmailCodePolicy,
    request: EmailSignInCode | null,
    code: string,
  ): Promise<Decided> {
    const { market } = context;
    const { emailSignInCodes, throttles, clock } = this.deps;
    const now = clock.now();
    if (request === null)
      return this.refuse(context, client, null, 'email-code.expired', EXPIRED, now);
    const state = emailCodeStateAt(request, policy, now);
    // A verified request is not checked again: only this browser's cookie finds it, it opens no
    // session, and it can only lead back to the "Welcome" step within its window (Sajad, PR 1615).
    if (state === 'verified') return this.welcomeAgain(request, policy, now);
    if (state === 'completed' || state === 'expired') {
      return this.refuse(context, client, null, 'email-code.expired', EXPIRED, now);
    }
    if (state === 'attempts-exhausted') {
      return this.refuse(
        context,
        client,
        null,
        'email-code.attempts-exhausted',
        { kind: 'refused', failure: { code: 'code.attempts-exhausted' } },
        now,
      );
    }

    // 2. The address's counter across codes.
    const accountKey = this.deps.keys.account(market, 'customer', request.emailNormalized);
    const rule = policy.failedThrottle;
    const [reservation] = await throttles.reserve(
      market,
      [{ kind: 'email-code.account', keyHash: accountKey, accountKey, rule }],
      now,
    );
    const reserved = { reservation: reservation!, rule };
    const verdict = reservationVerdict([reserved], now);
    if (!verdict.allowed) {
      return this.refuse(
        context,
        client,
        null,
        'email-code.locked',
        {
          kind: 'refused',
          failure: { code: 'code.locked', retryAfterSeconds: verdict.retryAfterSeconds },
        },
        now,
      );
    }

    // 3. One attempt on this request, then the comparison.
    if (
      !(await emailSignInCodes.reserveAttempt(
        market,
        request.id,
        policy.challenge.maxAttempts,
        now,
      ))
    ) {
      // Not mailed yet, or it ended since it was read: nothing was checked, the attempt is given back.
      await throttles.release(market, [reserved.reservation]);
      if (!request.mailed && Temporal.Instant.compare(now, request.expiresAt) < 0) {
        return this.refuse(
          context,
          client,
          null,
          'email-code.invalid',
          {
            kind: 'refused',
            failure: {
              code: 'code.invalid',
              attemptsLeft: policy.challenge.maxAttempts - request.attempts,
            },
          },
          now,
        );
      }
      return this.refuse(context, client, null, 'email-code.expired', EXPIRED, now);
    }
    const presented = this.deps.emailCodes.hashOf(market, request.id, code);
    if (!(await emailSignInCodes.codeMatches(market, request.id, presented))) {
      const until = blockAfterFailure(reserved.reservation, rule, now);
      if (until !== null)
        await throttles.block(market, [{ reservation: reserved.reservation, until }]);
      const attemptsLeft = Math.max(0, policy.challenge.maxAttempts - (request.attempts + 1));
      return this.refuse(
        context,
        client,
        null,
        'email-code.invalid',
        attemptsLeft === 0
          ? { kind: 'refused', failure: { code: 'code.attempts-exhausted' } }
          : { kind: 'refused', failure: { code: 'code.invalid', attemptsLeft } },
        now,
      );
    }

    // 4. Right: the counter attempt is given back and the mailbox is proven.
    await throttles.release(market, [reserved.reservation]);
    if (!(await emailSignInCodes.markVerified(market, request.id, now))) {
      // A concurrent check verified it first; this one is refused, that one goes on.
      return this.refuse(context, client, null, 'email-code.expired', EXPIRED, now);
    }
    const account = await this.deps.accounts.findByEmail(
      market,
      'customer',
      request.emailNormalized,
    );
    // No account, or an unconfirmed sign-up (active and never verified): the "Welcome" step
    // creates or claims it, and a claim replaces the unconfirmed password (Hassan, PR 1615).
    if (account === null || (account.state.status === 'active' && !account.isEmailVerified)) {
      return this.welcomeAgain({ ...request, verifiedAt: now }, policy, now);
    }
    await emailSignInCodes.markCompleted(market, request.id, now, null);
    if (account.state.status !== 'active') {
      return this.refuse(
        context,
        client,
        account.state.id,
        'account.disabled',
        { kind: 'refused', failure: { code: 'account.disabled' } },
        now,
      );
    }
    const token = await openEmailCodeSession(this.deps, context, client, account, now);
    return { kind: 'signed-in', token };
  }

  /** A verified request for an address without an account, within its window; else expired. */
  private welcomeAgain(
    request: EmailSignInCode,
    policy: EmailCodePolicy,
    now: Temporal.Instant,
  ): Decided {
    const end = signUpWindowEnd(request, policy);
    if (end === null || Temporal.Instant.compare(now, end) >= 0) return EXPIRED;
    return {
      kind: 'welcome',
      email: request.emailTyped,
      windowSeconds: Math.max(1, Math.floor(now.until(end).total({ unit: 'seconds' }))),
    };
  }

  private async refuse(
    context: CallContext,
    client: SignInClient,
    accountId: EmailCodeAccountId,
    outcome: string,
    decided: Decided,
    now: Temporal.Instant,
  ): Promise<Decided> {
    await recordEmailCodeAttempt(this.deps, context, client, accountId, outcome, null, now);
    return decided;
  }

  /** Outcome codes only: never the address, the code or a token (P 12.3). */
  private log(context: CallContext, outcome: string): void {
    this.#logger.log({
      msg: 'identity.verify-email-sign-in-code',
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}

type EmailCodeAccountId = Parameters<typeof recordEmailCodeAttempt>[3];
