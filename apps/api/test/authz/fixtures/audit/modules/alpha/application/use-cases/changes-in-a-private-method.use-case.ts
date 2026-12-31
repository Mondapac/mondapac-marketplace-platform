import {
  ok,
  UseCase,
  type AccessDeclaration,
  type CallContext,
  type Result,
  type UnitOfWork,
  type UseCaseGate,
} from '../../../../../platform';

export class ChangesInAPrivateMethod extends UseCase<void, void> {
  static override readonly access: AccessDeclaration = {
    name: 'alpha.changes-in-a-private-method',
    rule: { kind: 'own-resources' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly unitOfWork: UnitOfWork,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<void, never>> {
    return this.#write(context);
  }

  #write(context: CallContext): Promise<Result<void, never>> {
    return this.unitOfWork.run(context.market, () => Promise.resolve(ok(undefined)));
  }
}
