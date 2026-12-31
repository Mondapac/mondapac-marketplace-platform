import {
  ok,
  UseCase,
  type AccessDeclaration,
  type CallContext,
  type Result,
  type UnitOfWork,
  type UseCaseGate,
} from '../../../../../platform';
import type { Stamps } from '../../../alpha/application/ports';

export class ChangesWithAnothersStamps extends UseCase<void, void> {
  static override readonly access: AccessDeclaration = {
    name: 'beta.changes-with-anothers-stamps',
    rule: { kind: 'own-resources' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly unitOfWork: UnitOfWork,
    private readonly stamps: Stamps,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<void, never>> {
    return this.unitOfWork.run(context.market, async () => {
      await this.stamps.stamp();
      return ok(undefined);
    });
  }
}
