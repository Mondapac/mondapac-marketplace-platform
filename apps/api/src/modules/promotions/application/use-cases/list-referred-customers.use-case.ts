import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  REFERRAL_PAGE_LIMIT,
  type ReferredCustomer,
} from '../../contracts/promotions-referral.facade';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { referredOf } from '../referral-flow';

export interface ListReferredCustomersInput {
  readonly after: Id<'Account'> | null;
  readonly limit: number;
}

type Failure = { readonly code: 'validation.failed' };

/**
 * `promotions.list-referred-customers`: the friend referrals by the referred account, a page at a
 * time, for marketing's copy of the older ones (marketing plan PR 3.2). Rule `system`; ids and the
 * instant only. Not exposed over HTTP.
 */
export class ListReferredCustomers extends UseCase<
  ListReferredCustomersInput,
  readonly ReferredCustomer[],
  Failure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-referred-customers',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ListReferredCustomersInput,
  ): Promise<Result<readonly ReferredCustomer[], Failure>> {
    const { after, limit } = input;
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > REFERRAL_PAGE_LIMIT ||
      (after !== null && !parseId<'Account'>(after).ok)
    ) {
      return err({ code: 'validation.failed' });
    }
    return this.deps.unitOfWork.run<readonly ReferredCustomer[], Failure>(
      context.market,
      async () =>
        ok((await this.deps.referrals.listAfter(context.market, after, limit)).map(referredOf)),
      { readOnly: true },
    );
  }
}
