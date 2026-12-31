import {
  ok,
  UseCase,
  type AccessDeclaration,
  type CallContext,
  type Result,
  type UseCaseGate,
} from '../../../../../platform';
import type { Purge } from './purge.use-case';

export class RunsASystemUseCase extends UseCase<void, void> {
  static override readonly access: AccessDeclaration = {
    name: 'alpha.runs-a-system-use-case',
    rule: { kind: 'own-resources' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly purge: Purge,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<void, never>> {
    await this.purge.execute(context, undefined);
    return ok(undefined);
  }
}
