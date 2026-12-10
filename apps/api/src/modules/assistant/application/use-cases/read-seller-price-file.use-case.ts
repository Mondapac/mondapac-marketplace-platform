import { Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ASSISTANT_SELLER_USE } from '../../contracts/permissions';
import type { AssistantDependencies } from '../assistant-dependencies';
import {
  readPriceFile,
  type ReadPriceFileFailure,
  type ReadPriceFileInput,
  type ReadPriceFileResult,
} from '../seller-file-flow';

/**
 * `assistant.read-seller-price-file`: the seller gives a picture or PDF of a price list or invoice
 * and the model copies its table for the seller to check (seller assistant phase 4). Rule:
 * `assistant.seller-assistant.use`; the Market's switch, the plan's `price-list` and `photo-pdf`
 * features, the file allowance, the gateway's switches and the daily cap are checked as well, and a
 * Login-as-Seller session is refused. Nothing is matched or saved, and the file, its words and the
 * table are not stored or logged: the log has counts only.
 */
export class ReadSellerPriceFile extends UseCase<
  ReadPriceFileInput,
  ReadPriceFileResult,
  ReadPriceFileFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.read-seller-price-file',
    rule: { kind: 'permissions', allOf: [ASSISTANT_SELLER_USE.key] },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('ReadSellerPriceFile');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AssistantDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: ReadPriceFileInput) {
    const result = await readPriceFile(this.deps, context, input);
    this.#logger.log({
      msg: 'assistant.read-seller-price-file',
      code: result.ok ? 'read' : result.error.code,
      ...(result.ok ? { rows: result.value.rows.length, pages: result.value.pages } : {}),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
