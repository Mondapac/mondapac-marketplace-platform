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
import { recordRow } from '../record-row';

export class AuditsInAPrivateMethod extends UseCase<void, void> {
  static override readonly access: AccessDeclaration = {
    name: 'alpha.audits-in-a-private-method',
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
    return this.#write(context);
  }

  async #write(context: CallContext): Promise<Result<void, never>> {
    return this.unitOfWork.run(context.market, async () => {
      await recordRow(this.audit, context);
      return ok(undefined);
    });
  }
}
