import { Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ASSISTANT_SELLER_USE } from '../../contracts/permissions';
import type { AssistantDependencies } from '../assistant-dependencies';
import {
  readPriceList,
  type PriceListFailure,
  type ReadPriceListInput,
  type ReadPriceListResult,
} from '../price-list-flow';

/**
 * `assistant.read-seller-price-list`: the seller gives a pasted table or a CSV or XLSX file and
 * the server reads it and matches each row to a platform product, with no model and no write
 * (seller assistant phase 1, PR 5). Rule: `assistant.seller-assistant.use`; the Market's switch,
 * the plan's `price-list` feature, the file allowance and the seller's own search permission are
 * checked as well, and a Login-as-Seller session is refused. Nothing is stored: not the file, not
 * a row; the log has counts only.
 */
export class ReadSellerPriceList extends UseCase<
  ReadPriceListInput,
  ReadPriceListResult,
  PriceListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.read-seller-price-list',
    rule: { kind: 'permissions', allOf: [ASSISTANT_SELLER_USE.key] },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('ReadSellerPriceList');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AssistantDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: ReadPriceListInput) {
    const result = await readPriceList(this.deps, context, input);
    // Fixed fields only: never a file name, a cell or a product.
    this.#logger.log({
      msg: 'assistant.read-seller-price-list',
      code: result.ok ? 'read' : result.error.code,
      ...(result.ok
        ? { rows: result.value.rows.length, skipped: result.value.skipped.length }
        : {}),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
