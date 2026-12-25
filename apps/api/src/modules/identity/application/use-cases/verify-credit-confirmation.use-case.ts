import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SecurityEvents } from '../../../../platform/security-events/security-events';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CREDIT_SPEND_ACTION, creditLockedUntil } from '../../domain/credit-confirmation';
import { parseEmailCode } from '../../domain/email-sign-in-code';
import { blockAfterFailure, reservationVerdict } from '../../domain/throttle';
import { recordEmailCodeAttempt } from '../email-code/email-code-session';
import type { AccountRepository } from '../ports/account.repository';
import type { CreditConfirmationCodes } from '../ports/credit-confirmation-secrets';
import type { CreditConfirmationRepository } from '../ports/credit-confirmation.repository';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { ThrottleKeys } from '../ports/session-secrets';
import type {
  CreditConfirmationOutcome,
  SignInRecordRepository,
} from '../ports/sign-in-record.repository';
import type { StepUpRepository } from '../ports/step-up.repository';
import type { ThrottleRepository } from '../ports/throttle.repository';
import { isActingAsSession } from '../sellers/access-decision-reads';
import type { SignInClient } from '../sign-in/sign-in-flow';
import type { FieldProblem } from './register-customer.use-case';

export interface VerifyCreditConfirmationInput {
  readonly code: unknown;
  readonly client: SignInClient;
}

export type VerifyCreditConfirmationOutput = { readonly code: 'credit-confirmed' };

export type VerifyCreditConfirmationFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | { readonly code: 'credit-confirmation.unavailable' }
  /** No code in this session, or it expired, was replaced or was used: ask for a new one. */
  | { readonly code: 'code.expired' }
  | { readonly code: 'code.invalid'; readonly attemptsLeft: number }
  | { readonly code: 'code.attempts-exhausted' }
  /** Too many wrong codes across codes (the Market's daily limit). */
  | { readonly code: 'code.locked'; readonly retryAfterSeconds: number }
  | { readonly code: 'credit.locked'; readonly until: Temporal.Instant }
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' };

export interface VerifyCreditConfirmationDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly creditConfirmations: CreditConfirmationRepository;
  readonly creditCodes: CreditConfirmationCodes;
  readonly stepUp: StepUpRepository;
  readonly throttles: ThrottleRepository;
  readonly keys: ThrottleKeys;
  readonly records: SignInRecordRepository;
  readonly securityEvents: SecurityEvents;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

type Answer = Result<VerifyCreditConfirmationOutput, VerifyCreditConfirmationFailure>;

/**
 * Checks the mailed code and confirms this session for spending store credit (marketing 3.1e).
 * Rule `own-resources`, customers only, never an acting-as session. The code is found by the
 * session alone, so another session's or account's code never works here.
 *
 * One unit, so every refusal and its counters commit. It takes the account's row lock first, as
 * every change of the sign-in details does: a change that wins leaves no code to check, and one
 * that comes second removes the confirmation written here. Then the account's
 * `credit-code.account` counter (its own kind: wrong codes here never lock the sign-in), one
 * reserved attempt on the code, and the constant-time comparison. The right code is removed and
 * leaves a proof of `wallet.credit.spend` for this session. It opens no session.
 *
 * Every outcome after the shape check writes one sign-in record; never the code or the address.
 */
export class VerifyCreditConfirmation extends UseCase<
  VerifyCreditConfirmationInput,
  VerifyCreditConfirmationOutput,
  VerifyCreditConfirmationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.verify-credit-confirmation',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('VerifyCreditConfirmation');

  constructor(
    gate: UseCaseGate,
    private readonly deps: VerifyCreditConfirmationDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: VerifyCreditConfirmationInput,
  ): Promise<Answer> {
    const { market, actor } = context;
    if (
      actor.kind !== 'authenticated' ||
      actor.population !== 'customer' ||
      isActingAsSession(actor)
    ) {
      return err({ code: 'access.denied' });
    }
    const policy = this.deps.policy.creditConfirmationPolicy(market);
    if (policy === null) return err({ code: 'credit-confirmation.unavailable' });
    const code = parseEmailCode(input.code);
    if (code === null) {
      return err({ code: 'validation.failed', fields: [{ path: 'code', code: 'format' }] });
    }
    const { accountId, sessionId } = actor;
    const { accounts, creditConfirmations, throttles, stepUp } = this.deps;
    let answer: Answer;
    try {
      const run = await this.deps.unitOfWork.run<Answer, never>(market, async () => {
        const now = this.deps.clock.now();
        const settle = async (
          outcome: CreditConfirmationOutcome,
          result: Answer,
        ): Promise<Result<Answer, never>> => {
          await recordEmailCodeAttempt(
            this.deps,
            context,
            input.client,
            accountId,
            outcome,
            sessionId,
            now,
          );
          return ok(result);
        };
        const locked = await accounts.lockCredential(market, accountId);
        const account = locked ? await accounts.findById(market, accountId) : null;
        const state = await creditConfirmations.signInStateOf(market, accountId);
        if (account === null || state === null || !state.active || !state.emailVerified) {
          return ok(err({ code: 'access.denied' }));
        }
        const until = creditLockedUntil(state.signInChangedAt, policy, now);
        if (until !== null) {
          return settle('credit-code.refused', err({ code: 'credit.locked', until }));
        }
        const request = await creditConfirmations.findBySession(market, sessionId);
        if (
          request === null ||
          request.accountId !== accountId ||
          Temporal.Instant.compare(now, request.expiresAt) >= 0
        ) {
          return settle('credit-code.expired', err({ code: 'code.expired' }));
        }
        const { maxAttempts } = policy.code.challenge;
        if (request.attempts >= maxAttempts) {
          return settle('credit-code.expired', err({ code: 'code.attempts-exhausted' }));
        }

        const accountKey = this.deps.keys.account(
          market,
          'customer',
          account.state.email.normalized,
        );
        const rule = policy.code.failedThrottle;
        const [reservation] = await throttles.reserve(
          market,
          [{ kind: 'credit-code.account', keyHash: accountKey, accountKey, rule }],
          now,
        );
        const verdict = reservationVerdict([{ reservation: reservation!, rule }], now);
        if (!verdict.allowed) {
          return settle(
            'credit-code.locked',
            err({ code: 'code.locked', retryAfterSeconds: verdict.retryAfterSeconds }),
          );
        }
        if (!(await creditConfirmations.reserveAttempt(market, request.id, maxAttempts, now))) {
          // Not mailed yet: nothing was compared, so the attempt is given back.
          await throttles.release(market, [reservation!]);
          return settle(
            'credit-code.expired',
            err({ code: 'code.invalid', attemptsLeft: maxAttempts - request.attempts }),
          );
        }
        const presented = this.deps.creditCodes.hashOf(market, request.id, code);
        if (!(await creditConfirmations.codeMatches(market, request.id, presented))) {
          const blockedUntil = blockAfterFailure(reservation!, rule, now);
          if (blockedUntil !== null) {
            await throttles.block(market, [{ reservation: reservation!, until: blockedUntil }]);
          }
          const attemptsLeft = Math.max(0, maxAttempts - (request.attempts + 1));
          return settle(
            'credit-code.invalid',
            attemptsLeft === 0
              ? err({ code: 'code.attempts-exhausted' })
              : err({ code: 'code.invalid', attemptsLeft }),
          );
        }
        await throttles.release(market, [reservation!]);
        if (!(await creditConfirmations.remove(market, request.id))) {
          return settle('credit-code.expired', err({ code: 'code.expired' }));
        }
        await stepUp.recordProof(market, sessionId, CREDIT_SPEND_ACTION, now);
        return settle('credit-confirmed', ok({ code: 'credit-confirmed' }));
      });
      answer = run.ok ? run.value : err({ code: 'access.unavailable' });
    } catch {
      answer = err({ code: 'access.unavailable' });
    }
    this.#logger.log({
      msg: 'identity.verify-credit-confirmation',
      outcome: answer.ok ? answer.value.code : answer.error.code,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return answer;
  }
}
