import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { Account } from '../../domain/account';
import { parseDisplayName } from '../../domain/display-name';
import { parseEmailAddress } from '../../domain/email-address';
import { signUpWindowEnd, type EmailSignInCode } from '../../domain/email-sign-in-code';
import type { SignUpSource } from '../../domain/sign-up-source';
import {
  openEmailCodeSession,
  recordEmailCodeAttempt,
  type EmailCodeSessionDependencies,
  type EmailCodeSignedIn,
} from '../email-code/email-code-session';
import type { EmailCodes } from '../ports/email-code-secrets';
import type { EmailSignInCodeRepository } from '../ports/email-sign-in-code.repository';
import type { PasswordHasher } from '../ports/password-hasher';
import type { SignUpSourceRepository } from '../ports/sign-up-source.repository';
import type { SignInClient } from '../sign-in/sign-in-flow';
import { signUpDayOf } from '../sign-up/sign-up-source-days';
import type { FieldProblem } from './register-customer.use-case';

export interface CompleteEmailSignUpInput {
  /** The optional first name of the "Welcome" step; absent, null or blank means none. */
  readonly firstName: unknown;
  /** The browser token of this browser's code cookie; null when it sent none. */
  readonly browserToken: string | null;
  readonly client: SignInClient;
  /**
   * Where on the site the account is created, as the browser says (guest sign-up PR 1.2); null or
   * absent when it said nothing or sent Global Privacy Control. Counted only; written only with a new account.
   */
  readonly signUpSource?: SignUpSource | null;
}

export type CompleteEmailSignUpOutput = EmailCodeSignedIn;

export type CompleteEmailSignUpFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | { readonly code: 'email-code.unavailable' }
  /** No verified request for this browser, or its window ended or it was used: start again. */
  | { readonly code: 'code.expired' }
  | { readonly code: 'account.disabled' }
  | { readonly code: 'request.busy' }
  | { readonly code: 'access.unavailable' };

export interface CompleteEmailSignUpDependencies extends EmailCodeSessionDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly emailSignInCodes: EmailSignInCodeRepository;
  readonly emailCodes: EmailCodes;
  readonly hasher: PasswordHasher;
  /** Where new accounts were created, kept for at most 34 days. */
  readonly signUpSources: SignUpSourceRepository;
}

type Decided =
  | { readonly kind: 'signed-in'; readonly token: string; readonly created: boolean }
  | { readonly kind: 'refused'; readonly code: 'code.expired' | 'account.disabled' };

const UNAVAILABLE = Object.freeze({ code: 'access.unavailable' as const });

/**
 * "Create account" on the "Welcome" step (buyer sign-in redesign phase 1, design v3 section 3).
 * Rule `anonymous`. Only a request this browser verified with the correct code, within its window
 * (30 minutes) and not used yet, creates an account: active, verified, with the optional first
 * name and no usable password (a random one nobody holds is hashed outside any unit, HF12). The
 * marketing consent of the step is the storefront's call to `legal` once signed in.
 *
 * One serializable unit (HF8: it inserts into `accounts`) uses the request by its guarded
 * statement and checks the address again: if an account appeared meanwhile (a password sign-up
 * or a Google sign-up of the same person), the proven mailbox signs in to it instead, or answers
 * `account.disabled`. An unconfirmed password sign-up of the address (never verified) is claimed
 * instead: its password is replaced by the random one, the step's name is set, the email is
 * verified and a `password-reset` record is written, so whoever made that sign-up has no way in
 * (Hassan, PR 1615). A concurrent "Create account" of the same request loses the guarded use and
 * answers `code.expired`.
 */
export class CompleteEmailSignUp extends UseCase<
  CompleteEmailSignUpInput,
  CompleteEmailSignUpOutput,
  CompleteEmailSignUpFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.complete-email-sign-up',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('CompleteEmailSignUp');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CompleteEmailSignUpDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CompleteEmailSignUpInput,
  ): Promise<Result<CompleteEmailSignUpOutput, CompleteEmailSignUpFailure>> {
    const { market } = context;
    const { unitOfWork, emailSignInCodes, policy } = this.deps;
    const codePolicy = policy.emailCodePolicy(market);
    if (codePolicy === null) return err({ code: 'email-code.unavailable' });
    const lifetime = policy.sessionLifetime(market, 'customer');
    if (lifetime === null) return err(UNAVAILABLE);
    let displayName: string | null = null;
    if (typeof input.firstName === 'string' && input.firstName.trim() !== '') {
      const parsed = parseDisplayName(input.firstName);
      if (!parsed.ok) {
        return err({
          code: 'validation.failed',
          fields: [{ path: 'firstName', code: parsed.error.rule }],
        });
      }
      displayName = parsed.value;
    } else if (
      input.firstName !== undefined &&
      input.firstName !== null &&
      typeof input.firstName !== 'string'
    ) {
      return err({ code: 'validation.failed', fields: [{ path: 'firstName', code: 'type' }] });
    }
    const tokenHash =
      input.browserToken === null
        ? null
        : this.deps.emailCodes.browserTokenHashOf(input.browserToken);
    if (tokenHash === null) return err({ code: 'code.expired' });

    const open = (request: EmailSignInCode | null, now: Temporal.Instant) => {
      const end = request === null ? null : signUpWindowEnd(request, codePolicy);
      return (
        request !== null &&
        request.completedAt === null &&
        end !== null &&
        Temporal.Instant.compare(now, end) < 0
      );
    };

    // A cheap read first, so a stale cookie never buys a password hash.
    let found: EmailSignInCode | null;
    try {
      const read = await unitOfWork.run(
        market,
        async () => ok(await emailSignInCodes.findByBrowserTokenHash(market, tokenHash)),
        { readOnly: true },
      );
      if (!read.ok) return err(UNAVAILABLE);
      found = read.value;
    } catch {
      return this.unavailable(context, 'read');
    }
    if (!open(found, this.deps.clock.now())) {
      this.log(context, 'code.expired');
      return err({ code: 'code.expired' });
    }

    // HF12: the throwaway password is hashed outside every unit.
    const hashed = await this.deps.hasher.hash(this.deps.tokens.issue().token);
    if (!hashed.ok) return err({ code: 'request.busy' });

    let decided: Decided;
    try {
      const run = await unitOfWork.run(
        market,
        async (): Promise<Result<Decided, never>> => {
          const now = this.deps.clock.now();
          const request = await emailSignInCodes.findByBrowserTokenHash(market, tokenHash);
          if (!open(request, now)) return ok({ kind: 'refused', code: 'code.expired' });
          const end = signUpWindowEnd(request!, codePolicy);
          if (!(await emailSignInCodes.markCompleted(market, request!.id, now, end))) {
            return ok({ kind: 'refused', code: 'code.expired' });
          }
          const existing = await this.deps.accounts.findByEmail(
            market,
            'customer',
            request!.emailNormalized,
          );
          if (existing !== null) {
            if (existing.state.status !== 'active') {
              await recordEmailCodeAttempt(
                this.deps,
                context,
                input.client,
                existing.state.id,
                'account.disabled',
                null,
                now,
              );
              return ok({ kind: 'refused', code: 'account.disabled' });
            }
            // An unconfirmed sign-up of this address: the proven mailbox claims it, and the
            // password whoever made it chose stops working (Hassan, PR 1615).
            const claimed = existing.claimWithEmailCode({
              passwordHash: hashed.value,
              displayName,
              now,
            });
            if (claimed) {
              await this.deps.accounts.save(market, existing);
              // What the unconfirmed sign-up said goes too, also when this one says nothing.
              await this.deps.signUpSources.put(
                market,
                existing.state.id,
                input.signUpSource ?? null,
                signUpDayOf(now),
              );
              await this.deps.outbox.append(context, [...existing.pendingEvents]);
              await recordEmailCodeAttempt(
                this.deps,
                context,
                input.client,
                existing.state.id,
                'password-reset',
                null,
                now,
              );
            }
            const token = await openEmailCodeSession(
              this.deps,
              context,
              input.client,
              existing,
              now,
            );
            return ok({ kind: 'signed-in', token, created: claimed });
          }
          const email = parseEmailAddress(request!.emailTyped);
          if (!email.ok) throw new Error('CompleteEmailSignUp: a stored address does not parse');
          const account = Account.registerCustomerWithEmailCode({
            id: this.deps.ids.next<'Account'>(),
            marketId: market.marketId,
            email: email.value,
            passwordHash: hashed.value,
            displayName,
            now,
          });
          const added = await this.deps.accounts.add(market, account);
          if (!added.ok) throw new Error(`CompleteEmailSignUp: ${added.error.code}`);
          if (input.signUpSource != null) {
            await this.deps.signUpSources.put(
              market,
              account.state.id,
              input.signUpSource,
              signUpDayOf(now),
            );
          }
          await this.deps.outbox.append(context, [...account.pendingEvents]);
          const token = await openEmailCodeSession(this.deps, context, input.client, account, now);
          return ok({ kind: 'signed-in', token, created: true });
        },
        { isolation: 'serializable' },
      );
      if (!run.ok) return err(UNAVAILABLE);
      decided = run.value;
    } catch {
      return this.unavailable(context, 'create');
    }
    if (decided.kind === 'refused') {
      this.log(context, decided.code);
      return err({ code: decided.code });
    }
    this.log(context, decided.created ? 'signed-up' : 'signed-in');
    return ok({
      code: 'signed-in',
      token: decided.token,
      absoluteLifetimeSeconds: lifetime.absoluteLifetimeSeconds,
      created: decided.created,
    });
  }

  private unavailable(
    context: CallContext,
    unit: 'read' | 'create',
  ): Result<never, CompleteEmailSignUpFailure> {
    this.#logger.warn({
      msg: 'identity.complete-email-sign-up.unit-unavailable',
      unit,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err(UNAVAILABLE);
  }

  /** Outcome codes only: never the address, the name or a token (P 12.3). */
  private log(context: CallContext, outcome: string): void {
    this.#logger.log({
      msg: 'identity.complete-email-sign-up',
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
