import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { OneTapTokenRepository } from '../ports/one-tap-token.repository';
import type { SignInProviderFlowSecrets, SignInProviderName } from '../ports/sign-in-providers';
import { oneTapClientIdFor, type OneTapGateDependencies } from '../social/one-tap';

export interface DismissOneTapInput {
  readonly provider: SignInProviderName;
  /** The ticket of this browser's cookie; null when it sent none. */
  readonly ticket: string | null;
}

export type DismissOneTapFailure =
  { readonly code: 'sign-in-provider.not-configured' } | { readonly code: 'access.unavailable' };

export interface DismissOneTapDependencies extends OneTapGateDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly flowSecrets: SignInProviderFlowSecrets;
  readonly oneTapTokens: OneTapTokenRepository;
}

/**
 * "Not now" on the confirm step of Google One Tap (rule `anonymous`): this browser's ticket, and with
 * it the address and the provider's id of the person, is deleted at once, also when One Tap was
 * switched off meanwhile. The answer never tells whether there was one.
 */
export class DismissOneTap extends UseCase<DismissOneTapInput, void, DismissOneTapFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.dismiss-one-tap',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('DismissOneTap');

  constructor(
    gate: UseCaseGate,
    private readonly deps: DismissOneTapDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { provider, ticket }: DismissOneTapInput,
  ): Promise<Result<void, DismissOneTapFailure>> {
    const { market } = context;
    const ticketHash = ticket === null ? null : this.deps.flowSecrets.oneTapHash(ticket);
    if (ticketHash !== null) {
      try {
        await this.deps.unitOfWork.run(market, async () =>
          ok(await this.deps.oneTapTokens.dropTicket(market, ticketHash)),
        );
      } catch {
        this.#logger.warn({
          msg: 'identity.dismiss-one-tap.unit-unavailable',
          marketId: market.marketId,
          correlationId: context.correlationId,
        });
        return err({ code: 'access.unavailable' });
      }
    }
    return (await oneTapClientIdFor(context, provider, this.deps)) === null
      ? err({ code: 'sign-in-provider.not-configured' })
      : ok(undefined);
  }
}
