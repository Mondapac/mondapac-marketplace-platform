import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import {
  CUSTOMER_REVIEW_HELD,
  CUSTOMER_REVIEW_HELD_DISPUTED,
  CUSTOMER_REVIEW_HIDDEN,
  CUSTOMER_REVIEW_PUBLISHED,
  CUSTOMER_REVIEW_REMOVED,
  CUSTOMER_REVIEW_REPLIED,
  CUSTOMER_REVIEW_RESTORED,
  NOTICES_PER_CUSTOMER,
  type CUSTOMER_REVIEW_REASONS,
  type CustomerNoticeKind,
} from '../../domain/in-app-notice';
import type { InAppNoticeDependencies } from '../in-app-notice-flow';

/** What reviews says happened to the buyer's own review (its event's update codes). */
export type CustomerReviewUpdate =
  'published' | 'held' | 'held-disputed' | 'hidden' | 'removed' | 'restored' | 'seller-replied';

/** One buyer notice, as the event's payload says it (ids and codes only). */
export interface CustomerNoticeItem {
  readonly accountId: string;
  readonly reviewId: string;
  readonly productId: string;
  readonly update: CustomerReviewUpdate;
  /** The moderator's reason of a hide or a removal; `none` otherwise. */
  readonly reason: 'none' | (typeof CUSTOMER_REVIEW_REASONS)[number];
}

export interface RecordCustomerNoticeInput {
  readonly delivery: EventDelivery;
  readonly item: CustomerNoticeItem;
}

export type RecordCustomerNoticeOutput =
  | { readonly code: 'notices.recorded'; readonly notices: 1 }
  | { readonly code: 'notices.already-handled' };

export type RecordCustomerNoticeFailure = { readonly code: 'access.denied' };

const KIND_OF: Readonly<Record<CustomerReviewUpdate, CustomerNoticeKind>> = {
  published: CUSTOMER_REVIEW_PUBLISHED,
  held: CUSTOMER_REVIEW_HELD,
  'held-disputed': CUSTOMER_REVIEW_HELD_DISPUTED,
  hidden: CUSTOMER_REVIEW_HIDDEN,
  removed: CUSTOMER_REVIEW_REMOVED,
  restored: CUSTOMER_REVIEW_RESTORED,
  'seller-replied': CUSTOMER_REVIEW_REPLIED,
};

/** The stored params: the review and product ids, and the reason of a hide or a removal. */
function paramsOf(item: CustomerNoticeItem): Readonly<Record<string, string>> {
  const ids = { reviewId: item.reviewId, productId: item.productId };
  if (item.update !== 'hidden' && item.update !== 'removed') return ids;
  // A hide or removal always names a reason; one the event left out reads as "other".
  return { ...ids, reason: item.reason === 'none' ? 'other' : item.reason };
}

/**
 * The buyer's notice (reviews v2 phase 5): something happened to the buyer's own review, so one
 * notice is written for that customer account, shown in the buyer's account on the storefront.
 * From the subscription on `reviews.review-update-for-author.v1`. Written in the inbox unit, so a
 * repeated delivery adds nothing; the customer's oldest notices of the same kind beyond the cap
 * leave in the same unit. Ids and codes only, never a text or a seller. Rule `system`.
 */
export class RecordCustomerNotice extends UseCase<
  RecordCustomerNoticeInput,
  RecordCustomerNoticeOutput,
  RecordCustomerNoticeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.record-customer-notice',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('RecordCustomerNotice');

  constructor(
    gate: UseCaseGate,
    private readonly deps: InAppNoticeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: RecordCustomerNoticeInput,
  ): Promise<Result<RecordCustomerNoticeOutput, RecordCustomerNoticeFailure>> {
    const { item } = input;
    const owner = { audience: 'customer' as const, accountId: item.accountId as Id<'Account'> };
    const notice = {
      id: this.deps.ids.next<'InAppNotice'>(),
      owner,
      kind: KIND_OF[item.update],
      params: paramsOf(item),
      createdAt: this.deps.clock.now(),
    };
    const written = await this.deps.unitOfWork.runOnce(context.market, input.delivery, async () => {
      await this.deps.notices.add(context.market, [notice]);
      await this.deps.notices.trim(context.market, owner, NOTICES_PER_CUSTOMER, notice.kind);
      return ok(1 as const);
    });
    if (!written.ok) throw new Error('customer-notice: the inbox unit failed');
    const output: RecordCustomerNoticeOutput = written.value.handled
      ? { code: 'notices.recorded', notices: 1 }
      : { code: 'notices.already-handled' };
    // Codes only: never the account.
    this.#logger.log({
      msg: `notifications.${output.code}`,
      kind: notice.kind,
      eventId: input.delivery.eventId,
      attempt: input.delivery.attempt,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return ok(output);
  }
}
