import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { parseEmailAddress } from '../../domain/email-address';
import type { OneTapTokenRepository } from '../ports/one-tap-token.repository';
import type {
  ProviderExchangeFailure,
  SignInProviderFlowSecrets,
  SignInProviderName,
} from '../ports/sign-in-providers';
import type { SignInClient } from '../sign-in/sign-in-flow';
import {
  ONE_TAP_TICKET_SECONDS,
  oneTapClientIdFor,
  type OneTapGateDependencies,
} from '../social/one-tap';
import {
  openProviderAccount,
  recordProviderAttempt,
  type ProviderSessionDependencies,
} from '../social/provider-session';

export interface SignInWithOneTapInput {
  readonly provider: SignInProviderName;
  /** The ID token the provider's window gave the page. */
  readonly credential: string;
  /** The secret of this browser's One Tap cookie; null when it sent none. */
  readonly flowSecret: string | null;
  readonly client: SignInClient;
}

export type SignInWithOneTapOutput =
  /** The person's connected account signed in. The token goes into the cookie only. */
  | {
      readonly code: 'signed-in';
      readonly token: string;
      readonly absoluteLifetimeSeconds: number;
    }
  /** A customer account holds the address and is not connected: never connected by itself. */
  | { readonly code: 'link-required' }
  /** Nobody has the address: no account exists until the person confirms with this ticket. */
  | { readonly code: 'confirm-needed'; readonly ticket: string; readonly ticketSeconds: number };

export type SignInWithOneTapFailure =
  | { readonly code: 'sign-in-provider.not-configured' }
  /** No cookie of ours, or not one we could have set. */
  | { readonly code: 'flow.rejected' }
  | { readonly code: ProviderExchangeFailure }
  /** The address is not one an account can hold. */
  | { readonly code: 'email.unverified' }
  /** This nonce already gave an answer (a replay). */
  | { readonly code: 'credential.used' }
  | { readonly code: 'account.disabled' }
  | { readonly code: 'access.unavailable' };

export interface SignInWithOneTapDependencies
  extends OneTapGateDependencies, ProviderSessionDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly flowSecrets: SignInProviderFlowSecrets;
  readonly oneTapTokens: OneTapTokenRepository;
}

type Decided =
  | { readonly kind: 'signed-in'; readonly sessionToken: string }
  | { readonly kind: 'link-required' }
  | { readonly kind: 'confirm-needed'; readonly ticket: string }
  | { readonly kind: 'refused'; readonly code: 'credential.used' | 'account.disabled' };

const UNAVAILABLE = Object.freeze({ code: 'access.unavailable' as const });

/**
 * A guest pressed "Continue as ..." in Google's own window (guest sign-up phase 4; rule `anonymous`).
 * After the switches, the browser's nonce and every check of the credential, one READ COMMITTED unit
 * marks the nonce as used and, with it, either opens the session of the connected account or issues a
 * confirm ticket, so a credential gives one answer only. An address whose account is not connected to
 * the person answers `link-required`, as in the redirect flow. Nothing here creates an account.
 *
 * The caller refuses a browser that already has a session before it comes here.
 */
export class SignInWithOneTap extends UseCase<
  SignInWithOneTapInput,
  SignInWithOneTapOutput,
  SignInWithOneTapFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.sign-in-with-one-tap',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('SignInWithOneTap');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SignInWithOneTapDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SignInWithOneTapInput,
  ): Promise<Result<SignInWithOneTapOutput, SignInWithOneTapFailure>> {
    const { market } = context;
    const { provider } = input;
    const { flowSecrets, oneTapTokens, externalIdentities, accounts } = this.deps;
    if ((await oneTapClientIdFor(context, provider, this.deps)) === null) {
      return err({ code: 'sign-in-provider.not-configured' });
    }
    const lifetime = this.deps.policy.sessionLifetime(market, 'customer');
    if (lifetime === null) return err(UNAVAILABLE);
    const nonce =
      input.flowSecret === null
        ? null
        : flowSecrets.oneTapNonce(input.flowSecret, market, provider);
    const nonceHash = nonce === null ? null : flowSecrets.oneTapHash(nonce);
    if (nonce === null || nonceHash === null) return err({ code: 'flow.rejected' });
    const verified = await this.deps.signInProviders.verifyCredential(
      market,
      provider,
      input.credential,
      nonce,
    );
    if (!verified.ok) return err({ code: verified.error });
    const person = verified.value;
    const email = parseEmailAddress(person.email);
    if (!email.ok) return err({ code: 'email.unverified' });

    let decided: Decided;
    try {
      const run = await this.deps.unitOfWork.run(
        market,
        async (): Promise<Result<Decided, never>> => {
          const now = this.deps.clock.now();
          if (!(await oneTapTokens.useNonce(market, provider, nonceHash, person.deadFrom, now))) {
            return ok({ kind: 'refused', code: 'credential.used' });
          }
          const known = await externalIdentities.findBySubject(market, provider, person.subject);
          if (known !== null) {
            return ok(await openProviderAccount(this.deps, context, input, known.accountId, now));
          }
          const holder = await accounts.findByEmail(market, 'customer', email.value.normalized);
          if (holder !== null) {
            await recordProviderAttempt(
              this.deps,
              context,
              input,
              holder.state.id,
              'link-required',
              null,
              now,
            );
            return ok({ kind: 'link-required' });
          }
          const ticket = flowSecrets.issue();
          const ticketHash = flowSecrets.oneTapHash(ticket);
          if (ticketHash === null) throw new Error('SignInWithOneTap: a new ticket has no hash');
          await oneTapTokens.addTicket(
            market,
            ticketHash,
            {
              provider,
              subject: person.subject,
              email: email.value.typed,
              expiresAt: now.add({ seconds: ONE_TAP_TICKET_SECONDS }),
            },
            now,
          );
          return ok({ kind: 'confirm-needed', ticket });
        },
      );
      if (!run.ok) return err(UNAVAILABLE);
      decided = run.value;
    } catch {
      this.#logger.warn({
        msg: 'identity.sign-in-with-one-tap.unit-unavailable',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err(UNAVAILABLE);
    }
    switch (decided.kind) {
      case 'refused':
        return err({ code: decided.code });
      case 'link-required':
        return ok({ code: 'link-required' });
      case 'confirm-needed':
        return ok({
          code: 'confirm-needed',
          ticket: decided.ticket,
          ticketSeconds: ONE_TAP_TICKET_SECONDS,
        });
      case 'signed-in':
        return ok({
          code: 'signed-in',
          token: decided.sessionToken,
          absoluteLifetimeSeconds: lifetime.absoluteLifetimeSeconds,
        });
    }
  }
}
