import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { MEMBERSHIPS_MEMBER_EXPORT, MEMBERSHIPS_MEMBER_VIEW } from '../../contracts/permissions';
import { exportMembers, type MemberExportInput } from '../member-list-flow';
import type { MembersDependencies } from '../members-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

/**
 * `memberships.export-members`: the Members list as a CSV or XLSX file. Spends a two-step code for
 * `memberships.member.export`; audited with the row count.
 */
export class ExportMembers extends UseCase<MemberExportInput, ExportFile, MembershipsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.export-members',
    rule: {
      kind: 'permissions',
      allOf: [MEMBERSHIPS_MEMBER_VIEW.key, MEMBERSHIPS_MEMBER_EXPORT.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembersDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: MemberExportInput,
  ): Promise<Result<ExportFile, MembershipsFailure>> {
    return exportMembers(this.deps, context, input);
  }
}
