import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { taxDifferenceDays, type ReadTaxControlsDependencies } from '../tax-control-reads';

/** `ReadTaxDifferenceDays` for the system actor of an event handler or a job. */
export class ReadTaxDifferenceDaysSystem extends UseCase<Record<string, never>, number, never> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-tax-difference-days-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReadTaxControlsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<number, never>> {
    return taxDifferenceDays(this.deps, context);
  }
}
