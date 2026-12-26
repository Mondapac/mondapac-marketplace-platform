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
import type { SecurityEvents } from '../../../../platform/security-events/security-events';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { emailCodeStateAt, parseEmailCode } from '../../domain/email-sign-in-code';
import {
  passwordWindowLeft,
  type SellerSignUpCodePolicy,
  type SellerSignUpRequest,
} from '../../domain/seller-sign-up-request';
import { blockAfterFailure, reservationVerdict } from '../../domain/throttle';
import { recordEmailCodeAttempt } from '../email-code/email-code-session';
import type { AccountRepository } from '../ports/account.repository';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { SellerSignUpJourneyRepository } from '../ports/seller-sign-up-journey.repository';
import type { SellerSignUpRequestRepository } from '../ports/seller-sign-up-request.repository';
import type { SellerSignUpSecrets } from '../ports/seller-sign-up-secrets';
import type { ThrottleKeys } from '../ports/session-secrets';
import type { SignInRecordRepository } from '../ports/sign-in-record.repository';
import type { ThrottleRepository } from '../ports/throttle.repository';
import type { SignInClient } from '../sign-in/sign-in-flow';
import type { FieldProblem } from './register-customer.use-case';

export interface VerifySellerSignUpCodeInput {
  readonly code: unknown;
  /** The browser token of this browser's sign-up cookie; null when it sent none. */
  readonly browserToken: string | null;
  readonly client: SignInClient;
}

/** The correct code. Only now is it told whether the address already has a seller account. */
export type VerifySellerSignUpCodeOutput =
  | {
      readonly code: 'password-required';
      /** The address as typed. */
      readonly email: string;
      readonly windowSeconds: number;
    }
  /** A verified account has this address. Nothing changed: the person signs in as usual. */
  | { readonly code: 'account-exists' };

export type VerifySellerSignUpCodeFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  /** No request for this browser, or it expired, was replaced or was used. */
  | { readonly code: 'code.expired' }
  | { readonly code: 'code.invalid'; readonly attemptsLeft: number }
  | { readonly code: 'code.attempts-exhausted' }
  /** The address's wrong codes reached the limit across codes (10 a day). */
  | { readonly code: 'code.locked'; readonly retryAfterSeconds: number }
  | { readonly code: 'access.unavailable' };

export interface VerifySellerSignUpCodeDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sellerSignUps: SellerSignUpRequestRepository;
  readonly sellerSignUpJourneys: SellerSignUpJourneyRepository;
  readonly sellerSignUpSecrets: SellerSignUpSecrets;
  readonly throttles: ThrottleRepository;
  readonly keys: ThrottleKeys;
  readonly accounts: AccountRepository;
  readonly records: SignInRecordRepository;
  readonly securityEvents: SecurityEvents;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

type Decided = Result<VerifySellerSignUpCodeOutput, VerifySellerSignUpCodeFailure>;

const EXPIRED: Decided = err({ code: 'code.expired' });

/**
 * The code step of seller sign-up (ADR-0071 decision 6). Rule `anonymous`. The request is found only
 * by this browser's cookie. In one unit, so every refusal and its counters commit (PN1), in the
 * order of the buyer's code step (`VerifyEmailSignInCode`):
 *
 * 1. The request's state: none, expired or used is `code.expired`; with its attempts spent,
 *    `code.attempts-exhausted`. A request already verified (a second press, a reload) takes the same
 *    code again, only to answer the password step.
 * 2. The address's `email-code.account` counter of the seller population (10 wrong codes a day, then
 *    a 24-hour lock): refused, `code.locked` with the wait.
 * 3. One attempt is reserved by a guarded statement (HF1), then the keyed hash is compared in
 *    constant time.
 * 4. Wrong: the counter attempt stays. Right: it is given back, the request is verified and only now
 *    the account is read. None, or one never confirmed: `password-required`. Any other: the request
 *    is used and `account-exists`; that account is not changed and no session opens.
 *
 * Every outcome writes one sign-in record; never the email, the code or a token.
 */
export class VerifySellerSignUpCode extends UseCase<
  VerifySellerSignUpCodeInput,
  VerifySellerSignUpCodeOutput,
  VerifySellerSignUpCodeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.verify-seller-sign-up-code',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('VerifySellerSignUpCode');

  constructor(
    gate: UseCaseGate,
    private readonly deps: VerifySellerSignUpCodeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: VerifySellerSignUpCodeInput,
  ): Promise<Decided> {
    const { market } = context;
    const policy = this.deps.policy.sellerSignUpCodePolicy(market);
    if (policy === null) return err({ code: 'access.unavailable' });
    const code = parseEmailCode(input.code);
    if (code === null) {
      return err({ code: 'validation.failed', fields: [{ path: 'code', code: 'format' }] });
    }
    const tokenHash =
      input.browserToken === null
        ? null
        : this.deps.sellerSignUpSecrets.browserTokenHashOf(input.browserToken);
    if (tokenHash === null) return EXPIRED;
    try {
      const run = await this.deps.unitOfWork.run(
        market,
        async (): Promise<Result<Decided, never>> => {
          const request = await this.deps.sellerSignUps.findByBrowserTokenHash(market, tokenHash);
          return ok(await this.decide(context, input.client, policy, request, code));
        },
      );
      if (!run.ok) return err({ code: 'access.unavailable' });
      this.log(context, run.value.ok ? run.value.value.code : run.value.error.code);
      return run.value;
    } catch {
      this.log(context, 'unit-unavailable');
      return err({ code: 'access.unavailable' });
    }
  }

  /** Inside the unit: the steps of the class comment. */
  private async decide(
    context: CallContext,
    client: SignInClient,
    policy: SellerSignUpCodePolicy,
    request: SellerSignUpRequest | null,
    code: string,
  ): Promise<Decided> {
    const { market } = context;
    const { sellerSignUps, sellerSignUpJourneys, throttles } = this.deps;
    const now = this.deps.clock.now();
    const refuse = async (outcome: string, decided: Decided): Promise<Decided> => {
      await this.record(context, client, null, outcome, now);
      return decided;
    };
    if (request === null) return refuse('email-code.expired', EXPIRED);
    const presented = this.deps.sellerSignUpSecrets.hashOf(market, request.id, code);
    const state = emailCodeStateAt(request, policy, now);
    if (state === 'verified') {
      return (await sellerSignUps.codeMatches(market, request.id, presented))
        ? this.passwordStep(request, policy, now)
        : EXPIRED;
    }
    if (state === 'completed' || state === 'expired') return refuse('email-code.expired', EXPIRED);
    if (state === 'attempts-exhausted') {
      return refuse('email-code.attempts-exhausted', err({ code: 'code.attempts-exhausted' }));
    }

    const accountKey = this.deps.keys.account(market, 'seller', request.emailNormalized);
    const rule = policy.failedThrottle;
    const [reservation] = await throttles.reserve(
      market,
      [{ kind: 'email-code.account', keyHash: accountKey, accountKey, rule }],
      now,
    );
    const verdict = reservationVerdict([{ reservation: reservation!, rule }], now);
    if (!verdict.allowed) {
      return refuse(
        'email-code.locked',
        err({ code: 'code.locked', retryAfterSeconds: verdict.retryAfterSeconds }),
      );
    }

    const { maxAttempts } = policy.challenge;
    if (!(await sellerSignUps.reserveAttempt(market, request.id, maxAttempts, now))) {
      // Not mailed yet, or it ended since it was read: nothing was checked, the count goes back.
      await throttles.release(market, [reservation!]);
      return request.mailed
        ? refuse('email-code.expired', EXPIRED)
        : refuse(
            'email-code.invalid',
            err({ code: 'code.invalid', attemptsLeft: maxAttempts - request.attempts }),
          );
    }
    if (!(await sellerSignUps.codeMatches(market, request.id, presented))) {
      const until = blockAfterFailure(reservation!, rule, now);
      if (until !== null) await throttles.block(market, [{ reservation: reservation!, until }]);
      const attemptsLeft = Math.max(0, maxAttempts - (request.attempts + 1));
      return refuse(
        'email-code.invalid',
        err(
          attemptsLeft === 0
            ? { code: 'code.attempts-exhausted' }
            : { code: 'code.invalid', attemptsLeft },
        ),
      );
    }

    await throttles.release(market, [reservation!]);
    if (!(await sellerSignUps.markVerified(market, request.id, now))) {
      // A concurrent check verified it first; this one is refused, that one goes on.
      return refuse('email-code.expired', EXPIRED);
    }
    await sellerSignUpJourneys.emailProven(market, request.id, now);
    const account = await this.deps.accounts.findByEmail(market, 'seller', request.emailNormalized);
    if (account !== null && !account.canBeClaimed) {
      await sellerSignUps.markCompleted(market, request.id, now);
      await sellerSignUpJourneys.hadAccount(market, request.id);
      await this.record(context, client, account.state.id, 'email-code.account-exists', now);
      return ok({ code: 'account-exists' });
    }
    return this.passwordStep({ ...request, verifiedAt: now }, policy, now);
  }

  private passwordStep(
    request: SellerSignUpRequest,
    policy: SellerSignUpCodePolicy,
    now: Temporal.Instant,
  ): Decided {
    const windowSeconds = passwordWindowLeft(request, policy, now);
    if (windowSeconds === null) return EXPIRED;
    return ok({ code: 'password-required', email: request.emailTyped, windowSeconds });
  }

  private async record(
    context: CallContext,
    client: SignInClient,
    accountId: Id<'Account'> | null,
    outcome: string,
    now: Temporal.Instant,
  ): Promise<void> {
    await recordEmailCodeAttempt(
      this.deps,
      context,
      client,
      accountId,
      outcome,
      null,
      now,
      'seller',
    );
  }

  /** Outcome codes only: never the address, the code or a token (P 12.3). */
  private log(context: CallContext, outcome: string): void {
    this.#logger.log({
      msg: 'identity.verify-seller-sign-up-code',
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
