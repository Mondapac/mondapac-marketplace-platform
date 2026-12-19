import { Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_BUSINESS_ACTIVITY_MANAGE } from '../../contracts/permissions';
import { type ChangeRequestDependencies } from '../activity-change-requests/change-request-flow';
import {
  bulkDecide,
  type BulkDecideAnswer,
  type BulkDecideFailure,
} from '../activity-change-requests/change-request-bulk-export';
export type { BulkDecideAnswer } from '../activity-change-requests/change-request-bulk-export';

/**
 * `sellers.activity-requests-bulk-decide` (business activities v2 phase 3; ADR-0040 decision 4). An admin approves, or turns down with one reason, up to 50 change requests; each is decided on
 * its own. Rule `permissions [sellers.business-activity.manage]` (protected); the route asks for a
 * fresh two-step code.
 */
export class ActivityRequestsBulkDecide extends UseCase<
  { readonly body?: unknown },
  BulkDecideAnswer,
  BulkDecideFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.activity-requests-bulk-decide',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_ACTIVITY_MANAGE.key] },
  };

  readonly #logger = new Logger('ActivityRequestsBulkDecide');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ChangeRequestDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly body?: unknown },
  ): Promise<Result<BulkDecideAnswer, BulkDecideFailure>> {
    const result = await bulkDecide(this.deps, context, input?.body);
    this.#logger.log({
      msg: 'sellers.activity-requests-bulk-decide',
      code: result.ok ? 'decided' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
