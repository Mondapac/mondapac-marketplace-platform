import {
  ok,
  UseCase,
  type AccessDeclaration,
  type CallContext,
  type Result,
  type UnitOfWork,
  type UseCaseGate,
} from '../../../../../platform';
import type { Memos } from '../memos';

export class ChangesWithUnwiredMemos extends UseCase<void, void> {
  static override readonly access: AccessDeclaration = {
    name: 'beta.changes-with-unwired-memos',
    rule: { kind: 'own-resources' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly unitOfWork: UnitOfWork,
    private readonly memos: Memos,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<void, never>> {
    return this.unitOfWork.run(context.market, async () => {
      await this.memos.keep();
      return ok(undefined);
    });
  }
}
