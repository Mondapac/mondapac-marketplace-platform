import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SignOutDependencies, SignOutFailure, SignOutOutput } from './sign-out.use-case';

/**
 * Sign-out for an agent (ADR-0045 decision 6; agents A2): what {@link SignOut} does, under the
 * rule `agent-self`, the only rule an agent actor passes. Revokes the session the request was
 * authenticated with, with the reason `sign-out`; the controller clears the agent cookie.
 */
export class SignOutAgent extends UseCase<Record<string, never>, SignOutOutput, SignOutFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.sign-out-agent',
    rule: { kind: 'agent-self' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SignOutDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<SignOutOutput, SignOutFailure>> {
    const { market, actor } = context;
    // The gate admits only an authenticated agent under agent-self.
    if (actor.kind !== 'authenticated' || actor.population !== 'agent') {
      return err({ code: 'access.denied' });
    }
    await this.deps.unitOfWork.run(market, async () => {
      await this.deps.sessions.revoke(
        context,
        actor.sessionId,
        actor.accountId,
        'sign-out',
        this.deps.clock.now(),
      );
      return ok(undefined);
    });
    return ok({ code: 'signed-out' });
  }
}
