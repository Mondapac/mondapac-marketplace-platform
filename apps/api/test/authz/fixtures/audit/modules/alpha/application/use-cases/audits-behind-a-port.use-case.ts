import {
  ok,
  UseCase,
  type AccessDeclaration,
  type CallContext,
  type Result,
  type UnitOfWork,
  type UseCaseGate,
} from '../../../../../platform';
import type { Notes } from '../ports';

export class AuditsBehindAPort extends UseCase<void, void> {
  static override readonly access: AccessDeclaration = {
    name: 'alpha.audits-behind-a-port',
    rule: { kind: 'own-resources' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly unitOfWork: UnitOfWork,
    private readonly notes: Notes,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<void, never>> {
    return this.unitOfWork.run(context.market, async () => {
      await this.notes.keep();
      return ok(undefined);
    });
  }
}
