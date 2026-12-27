import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BuyerTermsAgreement, BuyerTermsFacade } from '../../../legal';
import type { IdentityFacade } from '../../../identity';
import type { OrderingFacade } from '../../../ordering';
import type { ReadModelFailure } from '../customer-read-model-flow';

export interface BuyerTermsRecordDependencies {
  readonly identity: Pick<IdentityFacade, 'customerDirectoryRecords'>;
  readonly ordering: Pick<OrderingFacade, 'orderNotice'>;
  readonly legal: Pick<BuyerTermsFacade, 'recordBuyerTerms'>;
}

/** What the customer did, as its event names it. */
export type RecordBuyerTermsInput =
  | { readonly act: 'sign-up'; readonly accountId: string; readonly at: Temporal.Instant }
  /** `accountId` may be a seller's: the event of a repeated sign-up does not say. */
  | { readonly act: 'sign-up-again'; readonly accountId: string; readonly at: Temporal.Instant }
  | { readonly act: 'order'; readonly orderId: string };

/**
 * `customers.record-buyer-terms`: from a subscription on the sign-up of a customer or the payment of
 * an order, has legal record the version of the Terms of use the customer agreed to by it (lawyer's
 * answer 24). Rule `system`. The instant is the sign-up's, or the one the order was placed at: the
 * payment can be later. Safe to repeat: legal keeps the first record of a version.
 */
export class RecordCustomerBuyerTerms extends UseCase<
  RecordBuyerTermsInput,
  { readonly recorded: boolean },
  ReadModelFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'customers.record-buyer-terms',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BuyerTermsRecordDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: RecordBuyerTermsInput,
  ): Promise<Result<{ readonly recorded: boolean }, ReadModelFailure>> {
    const agreement = await this.#agreementOf(context, input);
    if (!agreement.ok) return agreement;
    if (agreement.value === null) return ok({ recorded: false });
    const recorded = await this.deps.legal.recordBuyerTerms(context, agreement.value);
    return recorded.ok ? recorded : err({ code: 'customers.unavailable' });
  }

  /** Null: the order is gone, or the account is not a customer's. */
  async #agreementOf(
    context: CallContext,
    input: RecordBuyerTermsInput,
  ): Promise<Result<BuyerTermsAgreement | null, ReadModelFailure>> {
    if (input.act !== 'order') {
      const accountId = parseId<'Account'>(input.accountId);
      if (accountId === null || !accountId.ok) return err({ code: 'validation.failed' });
      if (input.act === 'sign-up-again') {
        const found = await this.deps.identity.customerDirectoryRecords(context, [accountId.value]);
        if (!found.ok) return err({ code: 'customers.unavailable' });
        if (found.value.length === 0) return ok(null);
      }
      return ok({ act: 'sign-up', accountId: accountId.value, orderId: null, at: input.at });
    }
    const orderId = parseId<'Order'>(input.orderId);
    if (orderId === null || !orderId.ok) return err({ code: 'validation.failed' });
    const order = await this.deps.ordering.orderNotice(context, input.orderId);
    if (!order.ok) {
      return order.error.code.endsWith('not-found')
        ? ok(null)
        : err({ code: 'customers.unavailable' });
    }
    const { accountId, placedAt } = order.value;
    return ok({ act: 'order', accountId, orderId: orderId.value, at: placedAt });
  }
}
