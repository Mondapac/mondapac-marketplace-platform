import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  moveEarlierSources,
  type MoveReport,
  type SourceDependencies,
  type SourceFailure,
} from '../source-flow';

/**
 * `marketing.move-account-sources`: the worker's copy of the sources that `customers` and
 * `promotions` recorded before marketing owned them (ADR-0065). Rule `system`. Repeatable.
 */
export class MoveAccountSources extends UseCase<void, MoveReport, SourceFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.move-account-sources',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SourceDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<MoveReport, SourceFailure>> {
    return moveEarlierSources(this.deps, context);
  }
}
