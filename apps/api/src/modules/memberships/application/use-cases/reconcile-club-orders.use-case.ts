import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CountingDependencies } from '../counting/counting-dependencies';
import {
  sweepCountedOrders,
  type CountingFailure,
  type SweepOutput,
} from '../counting/counting-flow';

/**
 * `memberships.reconcile-club-orders`: the one-off backfill and the daily compare of the counted
 * orders with the Market's delivered orders (job `memberships.reconcile-club-orders`). Rule
 * `system`. Resumable, and safe to run twice and concurrently.
 */
export class ReconcileClubOrders extends UseCase<
  Record<string, never>,
  SweepOutput,
  CountingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.reconcile-club-orders',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CountingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<SweepOutput, CountingFailure>> {
    return sweepCountedOrders(this.deps, context);
  }
}
