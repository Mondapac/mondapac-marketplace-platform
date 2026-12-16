import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { AGENTS_CODES_ISSUE } from '../../contracts/permissions';
import type { AgentsDependencies } from '../agents-dependencies';
import {
  revokeJoinCode,
  type JoinCodeFailure,
  type RevokedJoinCode,
  type RevokeJoinCodeInput,
} from '../join-codes-flow';

/** `agents.revoke-join-code`: an admin revokes a join code that is not closed, then its agent invitation (ADR-0045 decision 3). No two-step code: it only takes access away. Refused in acting-as. Rule `permissions [agents.codes.issue]` (protected). */
export class RevokeJoinCode extends UseCase<RevokeJoinCodeInput, RevokedJoinCode, JoinCodeFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.revoke-join-code',
    rule: { kind: 'permissions', allOf: [AGENTS_CODES_ISSUE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: RevokeJoinCodeInput,
  ): Promise<Result<RevokedJoinCode, JoinCodeFailure>> {
    return revokeJoinCode(this.deps, context, input);
  }
}
