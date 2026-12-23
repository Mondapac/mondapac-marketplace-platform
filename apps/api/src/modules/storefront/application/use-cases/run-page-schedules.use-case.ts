import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { runPageSchedules, type ScheduleRunReport } from '../page-schedule-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.run-page-schedules` (rule `system`): publishes the page schedules whose time has
 * come and makes their automatic returns, each in its own unit (page editor PR 4.1).
 */
export class RunStorefrontPageSchedules extends UseCase<
  Record<string, never>,
  ScheduleRunReport,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.run-page-schedules',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return runPageSchedules(this.deps, context);
  }
}
