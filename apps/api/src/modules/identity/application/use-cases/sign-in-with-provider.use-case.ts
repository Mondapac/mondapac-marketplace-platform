import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { EmailAddress } from '../../domain/email-address';
import type { SignUpSource } from '../../domain/sign-up-source';
import type { PasswordHasher } from '../ports/password-hasher';
import type { SignInMethodSwitches } from '../ports/sign-in-method-switches';
import type { SignInProviderFlowSecrets, SignInProviders } from '../ports/sign-in-providers';
import {
  verifyProviderCallback,
  type ProviderCallbackFailure,
  type ProviderCallbackInput,
} from '../social/provider-callback';
import {
  createProviderAccount,
  openProviderAccount,
  recordProviderAttempt,
  type ProviderSessionDependencies,
} from '../social/provider-session';
import type { SignInClient } from './sign-in-customer.use-case';

export interface SignInWithProviderInput extends ProviderCallbackInput {
  readonly client: SignInClient;
  /**
   * Where on the site the account is created, as the browser says (guest sign-up PR 1.2); null or
   * absent when it said nothing or sent Global Privacy Control. Counted only; written only with a new account.
   */
  readonly signUpSource?: SignUpSource | null;
}

/** A new customer session. The token goes into the cookie only, never a body or a log. */
export interface SignInWithProviderOutput {
  readonly code: 'signed-in';
  readonly token: string;
  readonly absoluteLifetimeSeconds: number;
  /** Whether this sign-in created the account. */
  readonly created: boolean;
}

export type SignInWithProviderFailure =
  | ProviderCallbackFailure
  /**
   * A customer account already holds the email and is not connected to this provider identity:
   * never connected automatically. The holder signs in with the password and connects it.
   */
  | { readonly code: 'link-required' }
  /**
   * The provider vouches for no email and this identity is not connected yet: the person signs in,
   * or up, with an emailed code first, then connects it.
   */
  | { readonly code: 'email-needed' }
  | { readonly code: 'account.disabled' }
  | { readonly code: 'request.busy' }
  | { readonly code: 'access.unavailable' };

export interface SignInWithProviderDependencies extends ProviderSessionDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly hasher: PasswordHasher;
  readonly signInProviders: SignInProviders;
  readonly signInSwitches: SignInMethodSwitches;
  readonly flowSecrets: SignInProviderFlowSecrets;
}

type Decided =
  | { readonly kind: 'signed-in'; readonly sessionToken: string }
  | { readonly kind: 'create'; readonly email: EmailAddress }
  | {
      readonly kind: 'refused';
      readonly code: 'link-required' | 'email-needed' | 'account.disabled';
    };

const UNAVAILABLE = Object.freeze({ code: 'access.unavailable' as const });

/**
 * A customer's sign-in, or sign-up, through a sign-in provider (social sign-in; rule `anonymous`,
 * the caller has no session yet). After {@link verifyProviderCallback}:
 *
 * 1. One READ COMMITTED unit reads the provider identity by (Market, provider, subject). Known:
 *    its account signs in (a disabled account answers `account.disabled`). Unknown: a customer
 *    account that holds the email answers `link-required`; it is never connected automatically,
 *    verified or not (an unverified holder can still prove the mailbox with the reset link).
 *    Without an email from the provider, unknown answers `email-needed` and creates nothing.
 * 2. Only when no account holds the email, a throwaway password nobody holds is hashed outside
 *    any unit, then one serializable unit (HF8: it inserts into `accounts`) checks both again and
 *    creates a verified customer account, its provider identity and a session. A concurrent
 *    sign-up of the same person loses on a unique key and answers `access.unavailable`; the next
 *    attempt signs in.
 *
 * Every outcome writes one sign-in record (never the email or the subject). The session is the
 * customer session of the password sign-in: the same lifetimes, cookie and CSRF token.
 */
export class SignInWithProvider extends UseCase<
  SignInWithProviderInput,
  SignInWithProviderOutput,
  SignInWithProviderFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.sign-in-with-provider',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('SignInWithProvider');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SignInWithProviderDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SignInWithProviderInput,
  ): Promise<Result<SignInWithProviderOutput, SignInWithProviderFailure>> {
    const { market } = context;
    const { unitOfWork, accounts, externalIdentities, policy, hasher, tokens } = this.deps;
    const lifetime = policy.sessionLifetime(market, 'customer');
    if (lifetime === null) return err(UNAVAILABLE);
    const verified = await verifyProviderCallback(
      context,
      'sign-in',
      input,
      this.deps.signInProviders,
      this.deps.signInSwitches,
      this.deps.flowSecrets,
    );
    if (!verified.ok) return err(verified.error);
    const person = verified.value;
    const signedIn = (sessionToken: string, created: boolean) =>
      ok({
        code: 'signed-in' as const,
        token: sessionToken,
        absoluteLifetimeSeconds: lifetime.absoluteLifetimeSeconds,
        created,
      });

    let decided: Decided;
    try {
      const run = await unitOfWork.run(market, async (): Promise<Result<Decided, never>> => {
        const now = this.deps.clock.now();
        const known = await externalIdentities.findBySubject(
          market,
          input.provider,
          person.subject,
        );
        if (known !== null)
          return ok(await openProviderAccount(this.deps, context, input, known.accountId, now));
        if (person.email === null) {
          await recordProviderAttempt(this.deps, context, input, null, 'email-needed', null, now);
          return ok({ kind: 'refused', code: 'email-needed' });
        }
        const holder = await accounts.findByEmail(market, 'customer', person.email.normalized);
        if (holder === null) return ok({ kind: 'create', email: person.email });
        await recordProviderAttempt(
          this.deps,
          context,
          input,
          holder.state.id,
          'link-required',
          null,
          now,
        );
        return ok({ kind: 'refused', code: 'link-required' });
      });
      if (!run.ok) return err(UNAVAILABLE);
      decided = run.value;
    } catch {
      return this.unavailable(context, 'read');
    }
    if (decided.kind === 'signed-in') return signedIn(decided.sessionToken, false);
    if (decided.kind === 'refused') return err({ code: decided.code });
    const { email } = decided;

    // HF12: the throwaway password is hashed outside every unit.
    const hashed = await hasher.hash(tokens.issue().token);
    if (!hashed.ok) return err({ code: 'request.busy' });
    try {
      const run = await unitOfWork.run(
        market,
        async (): Promise<Result<Decided, never>> => {
          const now = this.deps.clock.now();
          const known = await externalIdentities.findBySubject(
            market,
            input.provider,
            person.subject,
          );
          if (known !== null)
            return ok(await openProviderAccount(this.deps, context, input, known.accountId, now));
          if ((await accounts.findByEmail(market, 'customer', email.normalized)) !== null) {
            await recordProviderAttempt(
              this.deps,
              context,
              input,
              null,
              'link-required',
              null,
              now,
            );
            return ok({ kind: 'refused', code: 'link-required' });
          }
          return ok(
            await createProviderAccount(
              this.deps,
              context,
              input,
              { subject: person.subject, email },
              hashed.value,
              now,
            ),
          );
        },
        { isolation: 'serializable' },
      );
      if (!run.ok) return err(UNAVAILABLE);
      decided = run.value;
    } catch {
      return this.unavailable(context, 'create');
    }
    if (decided.kind === 'signed-in') return signedIn(decided.sessionToken, true);
    if (decided.kind === 'refused') return err({ code: decided.code });
    return err(UNAVAILABLE);
  }

  private unavailable(
    context: CallContext,
    unit: 'read' | 'create',
  ): Result<never, SignInWithProviderFailure> {
    this.#logger.warn({
      msg: 'identity.sign-in-with-provider.unit-unavailable',
      unit,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err(UNAVAILABLE);
  }
}
