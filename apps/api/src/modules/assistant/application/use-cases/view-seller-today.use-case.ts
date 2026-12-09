import { Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ASSISTANT_SELLER_USE } from '../../contracts/permissions';
import type { AssistantDependencies } from '../assistant-dependencies';
import {
  viewSellerToday,
  type SellerTodayFailure,
  type SellerTodayView,
} from '../seller-today-flow';

/**
 * `assistant.view-seller-today`: the counts of the Today card at the top of the seller assistant
 * panel (seller assistant phase 3): drafts, Offers in review or sent back, low and out-of-stock
 * units, and Offers whose certification tag is suspended. Read only, no model. Rule:
 * `assistant.seller-assistant.use`; the Market's switch, the plan's `today` feature and a seller
 * session that is not Login-as-Seller are checked as well, and each count runs through the owning
 * module's own use case with the caller's `CallContext`, so its permission decides.
 */
export class ViewSellerToday extends UseCase<
  Record<string, never>,
  SellerTodayView,
  SellerTodayFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.view-seller-today',
    rule: { kind: 'permissions', allOf: [ASSISTANT_SELLER_USE.key] },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('ViewSellerToday');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AssistantDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext) {
    const result = await viewSellerToday(this.deps, context);
    // Fixed fields only: never a count's meaning, a name or an id.
    this.#logger.log({
      msg: 'assistant.view-seller-today',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
