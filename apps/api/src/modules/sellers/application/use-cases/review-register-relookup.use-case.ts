import { Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_SELLER_FILE_REVIEW } from '../../contracts/permissions';
import {
  relookupRegister,
  type RegisterRelookup,
  type RegisterRelookupDependencies,
  type RegisterRelookupFailure,
  type RegisterRelookupInput,
} from '../register/register-relookup';

/**
 * `review.register-relookup` (sellers design 6.5, 7.7; seller sign-up PR 2.1b): a reviewer asks
 * the register again for the number the file holds now. It is the only way out of a wrong "not
 * found" besides another number (AC 31), and that answer already closes the submission, so it
 * works on any file that is not approved, submitted or not. Rule `permissions
 * [sellers.seller-file.review]`; the seller id is read with the request's Market, so a seller of
 * another Market, an unknown id and a malformed id are all `file.not-found` (AC 1). The steps are
 * {@link relookupRegister}; an approved seller is asked again from its GST card.
 */
export class ReviewRegisterRelookup extends UseCase<
  RegisterRelookupInput,
  RegisterRelookup,
  RegisterRelookupFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.review-register-relookup',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_FILE_REVIEW.key] },
  };

  readonly #logger = new Logger('ReviewRegisterRelookup');

  constructor(
    gate: UseCaseGate,
    private readonly deps: RegisterRelookupDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: RegisterRelookupInput,
  ): Promise<Result<RegisterRelookup, RegisterRelookupFailure>> {
    const result = await relookupRegister(this.deps, context, input ?? {}, 'application');
    this.#logger.log({
      msg: 'sellers.review-register-relookup',
      code: result.ok ? result.value.answer : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
