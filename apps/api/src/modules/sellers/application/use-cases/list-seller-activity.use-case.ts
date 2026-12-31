import { Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_SELLER_ACTIVITY_VIEW } from '../../contracts/permissions';
import {
  listSellerActivity,
  type SellerActivityDependencies,
  type SellerActivityFailure,
  type SellerActivityPage,
} from '../seller-activity-flow';

export type { SellerActivityPage };

type Input = Readonly<Record<string, unknown>>;

/**
 * `sellers.list-seller-activity` (seller page v2, phase 9): an admin reads one seller's Activity,
 * the audit rows of every module about the seller, as a super list. Rule `permissions
 * [sellers.seller-activity.view]` (protected), admin population only. Rows of other records that
 * only name the seller also need `security.audit-log.view`; without it they are left out. Who, action, field names and
 * when; never a value. No `*.viewed` row: the list holds ids, codes and field names, not personal
 * or business-identity data (platform-audit 10, the settings history rule); the file is audited.
 */
export class ListSellerActivity extends UseCase<Input, SellerActivityPage, SellerActivityFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.list-seller-activity',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_ACTIVITY_VIEW.key] },
  };

  readonly #logger = new Logger('ListSellerActivity');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerActivityDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<SellerActivityPage, SellerActivityFailure>> {
    const result = await listSellerActivity(this.deps, context, input ?? {});
    this.#logger.log({
      msg: 'sellers.list-seller-activity',
      code: result.ok ? 'listed' : result.error.code,
      ...(result.ok ? { rows: result.value.items.length } : {}),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
