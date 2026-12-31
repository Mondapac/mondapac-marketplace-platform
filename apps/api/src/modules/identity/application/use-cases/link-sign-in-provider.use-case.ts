import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { SecurityEvents } from '../../../../platform/security-events/security-events';
import type { AccountRepository } from '../ports/account.repository';
import type { CreditConfirmationRepository } from '../ports/credit-confirmation.repository';
import type { ExternalIdentityRepository } from '../ports/external-identity.repository';
import type { SessionRepository } from '../ports/session.repository';
import type { SignInRecordRepository } from '../ports/sign-in-record.repository';
import type { SignInMethodSwitches } from '../ports/sign-in-method-switches';
import type { SignInProviderFlowSecrets, SignInProviders } from '../ports/sign-in-providers';
import {
  verifyProviderCallback,
  type ProviderCallbackFailure,
  type ProviderCallbackInput,
} from '../social/provider-callback';
import { recordProviderAttempt } from '../social/provider-session';
import type { SignInClient } from '../sign-in/sign-in-flow';

export interface LinkSignInProviderInput extends ProviderCallbackInput {
  /** The browser that came back: the address and the device go to the sign-in record. */
  readonly client: SignInClient;
}

export type LinkSignInProviderOutput = { readonly code: 'linked' };

export type LinkSignInProviderFailure =
  | ProviderCallbackFailure
  /** The provider's verified email is not the account's sign-in email. */
  | { readonly code: 'email.mismatch' }
  /** The provider names no email, and the session is not a recent sign-in. */
  | { readonly code: 'session.not-recent' }
  /**
   * The provider identity is connected to another account, or this account is connected to
   * another identity at the provider.
   */
  | { readonly code: 'identity.taken' }
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' };

export interface LinkSignInProviderDependencies {
  /** Marketing 3.1e: a change of the sign-in details locks the buyer's store credit for a while. */
  readonly creditConfirmations: CreditConfirmationRepository;
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly externalIdentities: ExternalIdentityRepository;
  readonly sessions: SessionRepository;
  readonly records: SignInRecordRepository;
  readonly securityEvents: SecurityEvents;
  readonly signInProviders: SignInProviders;
  readonly signInSwitches: SignInMethodSwitches;
  readonly flowSecrets: SignInProviderFlowSecrets;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/** How old a session may be to connect a provider that vouches for no email. */
export const RECENT_SIGN_IN_MINUTES = 60;

const UNAVAILABLE = Object.freeze({ code: 'access.unavailable' as const });

/**
 * Connecting a sign-in provider to the signed-in customer's own account (rule `own-resources`):
 * the confirmation that follows a `link-required` answer. The customer proved the password by
 * signing in, and the provider proves the mailbox: after {@link verifyProviderCallback} (the
 * `link` intent), the provider's verified email must equal the account's sign-in email
 * (`email.mismatch` otherwise), so a provider account of someone else is never connected, even
 * through a forged flow. A provider that vouches for no email (Facebook) cannot give that proof:
 * the session itself must be a recent sign-in ({@link RECENT_SIGN_IN_MINUTES}), so an old session
 * left open somewhere cannot add a lasting way in (`session.not-recent`). Connecting the identity the account already holds answers `linked`
 * again; another identity on either side answers `identity.taken`. A new connection leaves a sign-in
 * record (`provider.linked`: the session, the address, the device, the correlation id) in the same
 * unit, because it is a lasting way in. Customers only.
 */
export class LinkSignInProvider extends UseCase<
  LinkSignInProviderInput,
  LinkSignInProviderOutput,
  LinkSignInProviderFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.link-sign-in-provider',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('LinkSignInProvider');

  constructor(
    gate: UseCaseGate,
    private readonly deps: LinkSignInProviderDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: LinkSignInProviderInput,
  ): Promise<Result<LinkSignInProviderOutput, LinkSignInProviderFailure>> {
    const { market, actor } = context;
    // The gate admits only an authenticated actor under own-resources; customers only.
    if (actor.kind !== 'authenticated' || actor.population !== 'customer') {
      return err({ code: 'access.denied' });
    }
    const verified = await verifyProviderCallback(
      context,
      'link',
      input,
      this.deps.signInProviders,
      this.deps.signInSwitches,
      this.deps.flowSecrets,
    );
    if (!verified.ok) return err(verified.error);
    const person = verified.value;
    const { unitOfWork, accounts, externalIdentities } = this.deps;
    try {
      const run = await unitOfWork.run(
        market,
        async (): Promise<Result<LinkSignInProviderOutput, LinkSignInProviderFailure>> => {
          const account = await accounts.findById(market, actor.accountId);
          if (account === null) return err({ code: 'access.denied' });
          const now = this.deps.clock.now();
          if (person.email === null) {
            const session = await this.deps.sessions.findById(market, actor.sessionId);
            const oldest = now.subtract({ minutes: RECENT_SIGN_IN_MINUTES });
            // Read again: the session may have ended while Facebook answered.
            if (
              session === null ||
              session.revokedAt !== null ||
              Temporal.Instant.compare(session.createdAt, oldest) < 0
            ) {
              return err({ code: 'session.not-recent' });
            }
          } else if (account.state.email.normalized !== person.email.normalized) {
            return err({ code: 'email.mismatch' });
          }
          const known = await externalIdentities.findBySubject(
            market,
            input.provider,
            person.subject,
          );
          if (known !== null) {
            return known.accountId === account.state.id
              ? ok({ code: 'linked' })
              : err({ code: 'identity.taken' });
          }
          const added = await externalIdentities.add(market, {
            accountId: account.state.id,
            provider: input.provider,
            subject: person.subject,
            createdAt: now,
          });
          if (!added.ok) return err({ code: 'identity.taken' });
          await recordProviderAttempt(
            this.deps,
            context,
            input,
            account.state.id,
            'linked',
            actor.sessionId,
            now,
          );
          await this.deps.creditConfirmations.recordSignInChange(market, account.state.id, now);
          return ok({ code: 'linked' });
        },
      );
      return run;
    } catch {
      this.#logger.warn({
        msg: 'identity.link-sign-in-provider.unit-unavailable',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err(UNAVAILABLE);
    }
  }
}
