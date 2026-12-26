import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { parseEmailAddress } from '../../domain/email-address';
import type { SignUpSource } from '../../domain/sign-up-source';
import type { OneTapTicket, OneTapTokenRepository } from '../ports/one-tap-token.repository';
import type { PasswordHasher } from '../ports/password-hasher';
import type { SignInProviderFlowSecrets, SignInProviderName } from '../ports/sign-in-providers';
import type { SignInClient } from '../sign-in/sign-in-flow';
import { oneTapClientIdFor, type OneTapGateDependencies } from '../social/one-tap';
import {
  createProviderAccount,
  openProviderAccount,
  recordProviderAttempt,
  type ProviderSessionDependencies,
} from '../social/provider-session';

export interface ConfirmOneTapSignUpInput {
  readonly provider: SignInProviderName;
  /** The ticket of this browser's cookie; null when it sent none. */
  readonly ticket: string | null;
  readonly client: SignInClient;
  /** As the browser says it (guest sign-up PR 1.2); null with Global Privacy Control. Counted only. */
  readonly signUpSource?: SignUpSource | null;
}

export type ConfirmOneTapSignUpOutput =
  | {
      readonly code: 'signed-in';
      readonly token: string;
      readonly absoluteLifetimeSeconds: number;
      /** Whether this call created the account. */
      readonly created: boolean;
    }
  /** The address got an account since the ticket was issued: never connected by itself. */
  | { readonly code: 'link-required' };

export type ConfirmOneTapSignUpFailure =
  | { readonly code: 'sign-in-provider.not-configured' }
  /** No ticket, or it ended or was used: start again. */
  | { readonly code: 'ticket.expired' }
  | { readonly code: 'account.disabled' }
  | { readonly code: 'request.busy' }
  | { readonly code: 'access.unavailable' };

export interface ConfirmOneTapSignUpDependencies
  extends OneTapGateDependencies, ProviderSessionDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly flowSecrets: SignInProviderFlowSecrets;
  readonly oneTapTokens: OneTapTokenRepository;
  readonly hasher: PasswordHasher;
}

type Decided =
  | { readonly kind: 'signed-in'; readonly sessionToken: string; readonly created: boolean }
  | { readonly kind: 'link-required' }
  | { readonly kind: 'refused'; readonly code: 'ticket.expired' | 'account.disabled' };

const UNAVAILABLE = Object.freeze({ code: 'access.unavailable' as const });

/**
 * "Create account" after Google One Tap (guest sign-up phase 4; rule `anonymous`): only here does a
 * new buyer's account come to exist. The switches are checked again. One serializable unit (HF8: it
 * inserts into `accounts`) uses the ticket and reads the person and the address again: a person
 * connected meanwhile signs in, an address that got an account answers `link-required`, and otherwise
 * the verified account, its provider identity and a session are created. Two presses at once: one
 * wins, the other answers `ticket.expired`.
 *
 * The caller refuses a browser that already has a session before it comes here.
 */
export class ConfirmOneTapSignUp extends UseCase<
  ConfirmOneTapSignUpInput,
  ConfirmOneTapSignUpOutput,
  ConfirmOneTapSignUpFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.confirm-one-tap-sign-up',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('ConfirmOneTapSignUp');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ConfirmOneTapSignUpDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ConfirmOneTapSignUpInput,
  ): Promise<Result<ConfirmOneTapSignUpOutput, ConfirmOneTapSignUpFailure>> {
    const { market } = context;
    const { provider } = input;
    const { unitOfWork, oneTapTokens, externalIdentities, accounts } = this.deps;
    if ((await oneTapClientIdFor(context, provider, this.deps)) === null) {
      return err({ code: 'sign-in-provider.not-configured' });
    }
    const lifetime = this.deps.policy.sessionLifetime(market, 'customer');
    if (lifetime === null) return err(UNAVAILABLE);
    const ticketHash =
      input.ticket === null ? null : this.deps.flowSecrets.oneTapHash(input.ticket);
    if (ticketHash === null) return err({ code: 'ticket.expired' });
    const usable = async (): Promise<OneTapTicket | null> => {
      const ticket = await oneTapTokens.findTicket(market, ticketHash, this.deps.clock.now());
      return ticket !== null && ticket.provider === provider ? ticket : null;
    };

    // A cheap read first, so a stale cookie never buys a password hash.
    try {
      const read = await unitOfWork.run(market, async () => ok(await usable()), { readOnly: true });
      if (!read.ok) return err(UNAVAILABLE);
      if (read.value === null) return err({ code: 'ticket.expired' });
    } catch {
      return this.unavailable(context, 'read');
    }

    // HF12: the throwaway password nobody holds is hashed outside every unit.
    const hashed = await this.deps.hasher.hash(this.deps.tokens.issue().token);
    if (!hashed.ok) return err({ code: 'request.busy' });

    let decided: Decided;
    try {
      const run = await unitOfWork.run(
        market,
        async (): Promise<Result<Decided, never>> => {
          const ticket = await usable();
          if (ticket === null || !(await oneTapTokens.dropTicket(market, ticketHash))) {
            return ok({ kind: 'refused', code: 'ticket.expired' });
          }
          const now = this.deps.clock.now();
          const known = await externalIdentities.findBySubject(market, provider, ticket.subject);
          if (known !== null) {
            const opened = await openProviderAccount(
              this.deps,
              context,
              input,
              known.accountId,
              now,
            );
            return ok(opened.kind === 'signed-in' ? { ...opened, created: false } : opened);
          }
          const email = parseEmailAddress(ticket.email);
          if (!email.ok) throw new Error('ConfirmOneTapSignUp: a stored address does not parse');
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
          const opened = await createProviderAccount(
            this.deps,
            context,
            input,
            { subject: ticket.subject, email: email.value },
            hashed.value,
            now,
          );
          return ok({ ...opened, created: true });
        },
        { isolation: 'serializable' },
      );
      if (!run.ok) return err(UNAVAILABLE);
      decided = run.value;
    } catch {
      return this.unavailable(context, 'create');
    }
    if (decided.kind === 'refused') return err({ code: decided.code });
    if (decided.kind === 'link-required') return ok({ code: 'link-required' });
    return ok({
      code: 'signed-in',
      token: decided.sessionToken,
      absoluteLifetimeSeconds: lifetime.absoluteLifetimeSeconds,
      created: decided.created,
    });
  }

  private unavailable(
    context: CallContext,
    unit: 'read' | 'create',
  ): Result<never, ConfirmOneTapSignUpFailure> {
    this.#logger.warn({
      msg: 'identity.confirm-one-tap-sign-up.unit-unavailable',
      unit,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err(UNAVAILABLE);
  }
}
