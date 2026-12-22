import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { purgeExpiredShowcaseCounts, type ShowcaseCountDependencies } from '../showcase-count-flow';

export interface PurgeExpiredShowcaseCountsOutput {
  readonly showcaseCounts: number;
}

/**
 * `engagement.purge-expired-showcase-counts`: for one Market, deletes the daily showcase counts
 * older than 13 months. Rule `system`: run by the daily job only.
 */
export class PurgeExpiredShowcaseCounts extends UseCase<
  Record<string, never>,
  PurgeExpiredShowcaseCountsOutput,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'engagement.purge-expired-showcase-counts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<
      ShowcaseCountDependencies,
      'unitOfWork' | 'showcaseCounts' | 'clock'
    >,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return purgeExpiredShowcaseCounts(this.deps, context);
  }
}
