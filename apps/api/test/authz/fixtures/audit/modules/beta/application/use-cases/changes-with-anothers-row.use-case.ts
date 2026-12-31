import {
  ok,
  UseCase,
  type AccessDeclaration,
  type AuditWriter,
  type CallContext,
  type Result,
  type UnitOfWork,
  type UseCaseGate,
} from '../../../../../platform';
import { recordRow } from '../../../alpha/application/record-row';

export class ChangesWithAnothersRow extends UseCase<void, void> {
  static override readonly access: AccessDeclaration = {
    name: 'beta.changes-with-anothers-row',
    rule: { kind: 'own-resources' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly unitOfWork: UnitOfWork,
    private readonly audit: AuditWriter,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<void, never>> {
    return this.unitOfWork.run(context.market, async () => {
      await recordRow(this.audit, context);
      return ok(undefined);
    });
  }
}
