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

export class Purge extends UseCase<void, void> {
  static override readonly access: AccessDeclaration = {
    name: 'alpha.purge',
    rule: { kind: 'system' },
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
      await this.audit.record(context, null as never);
      return ok(undefined);
    });
  }
}
