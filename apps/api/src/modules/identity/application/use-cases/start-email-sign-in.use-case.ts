import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { parseEmailAddress } from '../../domain/email-address';
import {
  requestEmailSignInCode,
  resendAllowed,
  type EmailCodePolicy,
} from '../../domain/email-sign-in-code';
import { EmailSignInCodeRequested } from '../../domain/events';
import { reservationVerdict } from '../../domain/throttle';
import type { EmailCodes } from '../ports/email-code-secrets';
import type { EmailSignInCodeRepository } from '../ports/email-sign-in-code.repository';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { ThrottleKeys } from '../ports/session-secrets';
import type { ThrottleRepository } from '../ports/throttle.repository';
import { countMailAttempt } from '../sign-up/mail-attempt';
import type { FieldProblem } from './register-customer.use-case';

/** The fixed key of the Market's `email-code.global` counter (one row per Market). */
export const GLOBAL_EMAIL_CODE_KEY = 'email-code.global';

export interface StartEmailSignInInput {
  readonly email: string;
  /** The IPv4 address or the IPv6 /64 of the client (ADR-0037 resolver): the `mail.origin` key. */
  readonly origin: string;
  /** The browser token of this browser's code cookie, when it sent one. */
  readonly browserToken: string | null;
}

/**
 * The one answer for every address (design v3 section 8: same body, length and work). The
 * browser token goes into the cookie only, never a body or a log; null means "keep the cookie
 * this browser already holds".
 */
export interface StartEmailSignInOutput {
  readonly code: 'email-code.sent';
  readonly browserToken: string | null;
  readonly expiresInSeconds: number;
  readonly resendAfterSeconds: number;
  /** How long the cookie lives: the code's lifetime plus the "Welcome" window. */
  readonly cookieSeconds: number;
}

export type StartEmailSignInFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | { readonly code: 'email-code.unavailable' }
  | { readonly code: 'access.unavailable' };

export interface StartEmailSignInDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly emailSignInCodes: EmailSignInCodeRepository;
  readonly emailCodes: EmailCodes;
  readonly throttles: ThrottleRepository;
  readonly keys: ThrottleKeys;
  readonly outbox: OutboxWriter;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/**
 * "Continue" with an email (buyer sign-in redesign phase 1, design v3 sections 3 and 8). Rule
 * `anonymous`. One answer, `email-code.sent`, for every address: the request never reads whether
 * the address has an account, so neither its answer nor its work tells membership. The code is
 * minted and mailed after the answer, by `identity.email-sign-in-code-mail`; the mail is the
 * same for an address with or without an account.
 *
 * 1. The mail counters, in a short unit of their own (`countMailAttempt`): `mail.account`
 *    (3 an hour per address) and `mail.origin` (10 an hour per origin, IPv6 as its /64).
 *    Unreachable: `access.unavailable`, for every address alike.
 * 2. One unit: the resend gap (45 seconds since the address's last code), then the Market's
 *    `email-code.global` counter (the hourly cap; reaching it logs an alert). Only when all let
 *    it go is the address's request replaced (the older code stops working) and the event
 *    recorded.
 *
 * Refused by any counter, nothing changes and the answer is the same. The browser keeps the
 * cookie it holds for this address's current request, so its code still works; any other
 * browser gets a token that matches nothing.
 */
export class StartEmailSignIn extends UseCase<
  StartEmailSignInInput,
  StartEmailSignInOutput,
  StartEmailSignInFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.start-email-sign-in',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('StartEmailSignIn');

  constructor(
    gate: UseCaseGate,
    private readonly deps: StartEmailSignInDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: StartEmailSignInInput,
  ): Promise<Result<StartEmailSignInOutput, StartEmailSignInFailure>> {
    const { market } = context;
    const { unitOfWork, emailSignInCodes, emailCodes, outbox } = this.deps;
    const policy = this.deps.policy.emailCodePolicy(market);
    if (policy === null) return err({ code: 'email-code.unavailable' });
    const email = parseEmailAddress(input.email);
    if (!email.ok) {
      return err({ code: 'validation.failed', fields: [{ path: 'email', code: 'format' }] });
    }
    const answer = (browserToken: string | null) =>
      ok({
        code: 'email-code.sent' as const,
        browserToken,
        expiresInSeconds: policy.challenge.lifetimeSeconds,
        resendAfterSeconds: policy.resendSeconds,
        cookieSeconds: cookieSecondsOf(policy),
      });

    const now = this.deps.clock.now();
    let allowed: boolean;
    try {
      allowed = await countMailAttempt(
        this.deps,
        context,
        'customer',
        email.value.normalized,
        input.origin,
        now,
      );
    } catch {
      this.log('identity.start-email-sign-in.unavailable', context);
      return err({ code: 'access.unavailable' });
    }

    const issued = emailCodes.issueBrowserToken();
    const presentedHash =
      input.browserToken === null ? null : emailCodes.browserTokenHashOf(input.browserToken);
    type Decided =
      { readonly kind: 'requested' } | { readonly kind: 'held'; readonly keep: boolean };
    let decided: Decided;
    try {
      const run = await unitOfWork.run(market, async (): Promise<Result<Decided, never>> => {
        const latest = await emailSignInCodes.findByEmail(market, email.value.normalized);
        // This browser already holds the address's current request: it keeps its cookie.
        const keep =
          latest !== null &&
          presentedHash !== null &&
          (await emailSignInCodes.findByBrowserTokenHash(market, presentedHash))?.id === latest.id;
        if (!allowed) return ok({ kind: 'held', keep });
        if (!resendAllowed(latest, policy, now)) return ok({ kind: 'held', keep });
        const [reservation] = await this.deps.throttles.reserve(
          market,
          [
            {
              kind: 'email-code.global',
              keyHash: this.deps.keys.origin(market, GLOBAL_EMAIL_CODE_KEY),
              accountKey: null,
              rule: { limit: policy.hourlyCap, windowMinutes: 60, blockMinutes: 0 },
            },
          ],
          now,
        );
        const verdict = reservationVerdict(
          [
            {
              reservation: reservation!,
              rule: { limit: policy.hourlyCap, windowMinutes: 60, blockMinutes: 0 },
            },
          ],
          now,
        );
        if (!verdict.allowed) {
          // Kazem's alert: the Market's hourly cap of mailed codes is reached (design v3 8).
          this.#logger.error({
            msg: 'identity.email-code.hourly-cap-reached',
            alarm: 'abuse',
            marketId: market.marketId,
            correlationId: context.correlationId,
          });
          return ok({ kind: 'held', keep });
        }
        const code = requestEmailSignInCode({
          id: this.deps.ids.next<'EmailSignInCode'>(),
          marketId: market.marketId,
          emailTyped: email.value.typed,
          emailNormalized: email.value.normalized,
          policy,
          now,
        });
        await emailSignInCodes.replace(market, code, issued.tokenHash);
        await outbox.append(context, [
          EmailSignInCodeRequested.record({
            aggregateId: code.id,
            aggregateVersion: 1,
            occurredAt: now,
            payload: { codeId: code.id },
          }),
        ]);
        return ok({ kind: 'requested' });
      });
      if (!run.ok) return err({ code: 'access.unavailable' });
      decided = run.value;
    } catch {
      this.log('identity.start-email-sign-in.unit-unavailable', context);
      return err({ code: 'access.unavailable' });
    }
    if (decided.kind === 'requested') {
      this.log('identity.start-email-sign-in.requested', context);
      return answer(issued.token);
    }
    this.log('identity.start-email-sign-in.held', context);
    // A token that matches no request: the same cookie shape for a held request.
    return answer(decided.keep ? null : issued.token);
  }

  /** Codes only: never the address or a token (P 12.3). */
  private log(msg: string, context: CallContext): void {
    this.#logger.log({
      msg,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}

/** The code cookie lives as long as the code plus the "Welcome" window that may follow it. */
export function cookieSecondsOf(policy: EmailCodePolicy): number {
  return policy.challenge.lifetimeSeconds + policy.signUpWindowMinutes * 60;
}
