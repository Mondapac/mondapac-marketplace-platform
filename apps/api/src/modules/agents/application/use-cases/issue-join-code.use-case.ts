import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { AGENTS_CODES_ISSUE } from '../../contracts/permissions';
import type { AgentsDependencies } from '../agents-dependencies';
import {
  issueJoinCode,
  type IssueJoinCodeInput,
  type IssuedJoinCode,
  type JoinCodeFailure,
} from '../join-codes-flow';

/** `agents.issue-join-code`: a senior admin issues a join code for one email, with its agent invitation (ADR-0045 decision 3). A fresh two-step code (`agents.join-code.issue`); refused in acting-as and while the module is off. Rule `permissions [agents.codes.issue]` (protected). */
export class IssueJoinCode extends UseCase<IssueJoinCodeInput, IssuedJoinCode, JoinCodeFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.issue-join-code',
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
    input: IssueJoinCodeInput,
  ): Promise<Result<IssuedJoinCode, JoinCodeFailure>> {
    return issueJoinCode(this.deps, context, input);
  }
}
