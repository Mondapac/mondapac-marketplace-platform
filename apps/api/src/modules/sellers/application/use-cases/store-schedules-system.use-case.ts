import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  storeSchedulesFor,
  type StoreSchedulesDependencies,
  type StoreSchedulesFailure,
  type StoreSchedulesInput,
  type StoreSchedulesMap,
} from './store-schedules.use-case';

/**
 * `storeSchedulesOf` for jobs and event handlers (ordering's payment confirmation and deadlines):
 * rule `system`, the same answer.
 */
export class StoreSchedulesSystem extends UseCase<
  StoreSchedulesInput,
  StoreSchedulesMap,
  StoreSchedulesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.store-schedules-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StoreSchedulesDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: StoreSchedulesInput,
  ): Promise<Result<StoreSchedulesMap, StoreSchedulesFailure>> {
    return storeSchedulesFor(this.deps, context, input);
  }
}
