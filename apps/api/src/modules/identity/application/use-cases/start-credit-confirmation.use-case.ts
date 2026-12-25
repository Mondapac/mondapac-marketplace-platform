import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  creditLockedUntil,
  requestCreditConfirmationCode,
  resendWaitSeconds,
} from '../../domain/credit-confirmation';
import { CreditConfirmationRequested } from '../../domain/events';
import { reservationVerdict } from '../../domain/throttle';
import type { AccountRepository } from '../ports/account.repository';
import type { CreditConfirmationRepository } from '../ports/credit-confirmation.repository';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { ThrottleKeys } from '../ports/session-secrets';
import type { ThrottleRepository } from '../ports/throttle.repository';
import { isActingAsSession } from '../sellers/access-decision-reads';
import { countMailAttempt } from '../sign-up/mail-attempt';
import { GLOBAL_EMAIL_CODE_KEY } from './start-email-sign-in.use-case';

export interface StartCreditConfirmationInput {
  /** The IPv4 address or the IPv6 /64 of the client: the `mail.origin` key. */
  readonly origin: string;
}

export interface StartCreditConfirmationOutput {
  readonly code: 'credit-confirmation.sent';
  /** How long the current code still works. */
  readonly expiresInSeconds: number;
  /** The wait before a new code may be asked for. */
  readonly resendAfterSeconds: number;
}

export type StartCreditConfirmationFailure =
  /** The Market does not offer the confirmation. */
  | { readonly code: 'credit-confirmation.unavailable' }
  | { readonly code: 'account.email-unverified' }
  /** The sign-in details changed lately: no code opens the credit before `until`. */
  | { readonly code: 'credit.locked'; readonly until: Temporal.Instant }
  /** Too many mails for this account, this origin or the Market. */
  | { readonly code: 'request.throttled' }
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' };

export interface StartCreditConfirmationDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly creditConfirmations: CreditConfirmationRepository;
  readonly throttles: ThrottleRepository;
  readonly keys: ThrottleKeys;
  readonly outbox: OutboxWriter;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

type Answer = Result<StartCreditConfirmationOutput, StartCreditConfirmationFailure>;

/**
 * "Confirm it's you" before spending store credit (marketing 3.1e): asks for a six-digit code to
 * the account's own verified address. Rule `own-resources`, customers only, never an acting-as
 * session. The code is bound to this session and account; it is minted and mailed after the
 * answer by `identity.credit-confirmation-mail`.
 *
 * Unlike the sign-in code, the caller is signed in, so refusals are told: nothing here reveals
 * whether some address has an account. A request within the resend gap answers with the current
 * code's times and mails nothing. Mails count on the shared mail counters (per account and per
 * origin) and on the Market's hourly cap of mailed codes.
 */
export class StartCreditConfirmation extends UseCase<
  StartCreditConfirmationInput,
  StartCreditConfirmationOutput,
  StartCreditConfirmationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.start-credit-confirmation',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('StartCreditConfirmation');

  constructor(
    gate: UseCaseGate,
    private readonly deps: StartCreditConfirmationDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: StartCreditConfirmationInput,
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
    const { accountId, sessionId } = actor;
    const { unitOfWork, accounts, creditConfirmations, throttles, keys, outbox } = this.deps;
    const now = this.deps.clock.now();

    /** What stops a new code, or null. Read before the mail is counted and again under the lock. */
    const held = async (): Promise<Answer | null> => {
      const state = await creditConfirmations.signInStateOf(market, accountId);
      if (state === null || !state.active) return err({ code: 'access.denied' });
      if (!state.emailVerified) return err({ code: 'account.email-unverified' });
      const until = creditLockedUntil(state.signInChangedAt, policy, now);
      if (until !== null) return err({ code: 'credit.locked', until });
      const current = await creditConfirmations.findBySession(market, sessionId);
      const wait = resendWaitSeconds(current, policy, now);
      if (current === null || wait === 0) return null;
      return ok({
        code: 'credit-confirmation.sent',
        expiresInSeconds: Math.max(
          0,
          Math.floor(now.until(current.expiresAt).total({ unit: 'seconds' })),
        ),
        resendAfterSeconds: wait,
      });
    };

    try {
      let address: string | null = null;
      const early = await unitOfWork.run<Answer | null, never>(
        market,
        async () => {
          const stop = await held();
          if (stop === null) {
            const account = await accounts.findById(market, accountId);
            address = account?.state.email.normalized ?? null;
          }
          return ok(stop);
        },
        { readOnly: true },
      );
      if (!early.ok) return err({ code: 'access.unavailable' });
      if (early.value !== null) return this.settle(context, early.value);
      if (address === null) return err({ code: 'access.denied' });
      if (!(await countMailAttempt(this.deps, context, 'customer', address, input.origin, now))) {
        return this.settle(context, err({ code: 'request.throttled' }));
      }

      const run = await unitOfWork.run<Answer, never>(market, async () => {
        // The account first, then the counters, then the code: the order of every unit here.
        if (!(await accounts.lockCredential(market, accountId))) {
          return ok(err({ code: 'access.denied' }));
        }
        const stop = await held();
        if (stop !== null) return ok(stop);
        const rule = { limit: policy.code.hourlyCap, windowMinutes: 60, blockMinutes: 0 };
        const [reservation] = await throttles.reserve(
          market,
          [
            {
              kind: 'email-code.global',
              keyHash: keys.origin(market, GLOBAL_EMAIL_CODE_KEY),
              accountKey: null,
              rule,
            },
          ],
          now,
        );
        if (!reservationVerdict([{ reservation: reservation!, rule }], now).allowed) {
          this.#logger.error({
            msg: 'identity.email-code.hourly-cap-reached',
            alarm: 'abuse',
            marketId: market.marketId,
            correlationId: context.correlationId,
          });
          return ok(err({ code: 'request.throttled' }));
        }
        const code = requestCreditConfirmationCode({
          id: this.deps.ids.next<'CreditConfirmationCode'>(),
          marketId: market.marketId,
          accountId,
          sessionId,
          policy,
          now,
        });
        await creditConfirmations.replace(market, code);
        await outbox.append(context, [
          CreditConfirmationRequested.record({
            aggregateId: code.id,
            aggregateVersion: 1,
            occurredAt: now,
            payload: { codeId: code.id },
          }),
        ]);
        return ok(
          ok({
            code: 'credit-confirmation.sent',
            expiresInSeconds: policy.code.challenge.lifetimeSeconds,
            resendAfterSeconds: policy.code.resendSeconds,
          }),
        );
      });
      return this.settle(context, run.ok ? run.value : err({ code: 'access.unavailable' }));
    } catch {
      return this.settle(context, err({ code: 'access.unavailable' }));
    }
  }

  /** Outcome codes only: never the address or a token (P 12.3). */
  private settle(context: CallContext, answer: Answer): Answer {
    this.#logger.log({
      msg: 'identity.start-credit-confirmation',
      outcome: answer.ok ? answer.value.code : answer.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return answer;
  }
}
