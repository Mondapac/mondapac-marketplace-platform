import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { ORDERING_ORDER_VIEW } from '../../../ordering';
import type { BuyerOrderMails } from '../../contracts/order-mails.facade';
import type { BuyerOrderMailRepository } from '../ports/buyer-order-mail.repository';

export interface ListBuyerOrderMailsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly orderMails: BuyerOrderMailRepository;
}

/** The most mails one answer lists: an order gets one confirmation and a few per part and refund. */
export const MAX_BUYER_ORDER_MAILS = 200;

type Input = { readonly orderId: unknown };
type Failure = AccessDenied | { readonly code: 'validation.failed' };

/**
 * `notifications.list-buyer-order-mails` (accounting PR 3.1): which emails about one order went to
 * the mail provider for its buyer, and when. Key `ordering.order.view`. No address, no text.
 */
export class ListBuyerOrderMails extends UseCase<Input, BuyerOrderMails, Failure> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.list-buyer-order-mails',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ListBuyerOrderMailsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<BuyerOrderMails, Failure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const orderId = parseId<'Order'>(typeof input?.orderId === 'string' ? input.orderId : '');
    if (!orderId.ok) return err({ code: 'validation.failed' });
    const { market } = context;
    return this.deps.unitOfWork.run<BuyerOrderMails, Failure>(
      market,
      async () => {
        const mails = await this.deps.orderMails.ofOrder(
          market,
          orderId.value,
          MAX_BUYER_ORDER_MAILS,
        );
        return ok({
          mails: mails.map(({ kind, sellerOrderId, sentAt }) => ({
            kind,
            sellerOrderId: sellerOrderId as Id<'SellerOrder'> | null,
            sentAt,
          })),
          recordedSince: await this.deps.orderMails.recordedSince(market),
        });
      },
      { readOnly: true },
    );
  }
}
