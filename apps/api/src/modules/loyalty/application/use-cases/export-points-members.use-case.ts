import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_MEMBER_VIEW, LOYALTY_MEMBER_EXPORT } from '../../contracts/permissions';
import type { MembersDependencies, MembersFailure } from '../members-dependencies';
import type { ExportFile } from '../../../../platform/list-export';
import { exportMembers, type MemberExportInput } from '../member-list-flow';
type Input = MemberExportInput;

/** `loyalty.export-points-members`: the members as a file, with a fresh two-step code. */
export class ExportPointsMembers extends UseCase<Input, ExportFile, MembersFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.export-points-members',
    rule: { kind: 'permissions', allOf: [LOYALTY_MEMBER_VIEW.key, LOYALTY_MEMBER_EXPORT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembersDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<ExportFile, MembersFailure>> {
    return exportMembers(this.deps, context, input);
  }
}
