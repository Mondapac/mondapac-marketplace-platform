import { ok } from '@mondapac/shared-kernel';
import { STOREFRONT_PAGE_SCHEDULE_ALERTS } from '../../../storefront';
import { PAGE_SCHEDULE_ALERT_CODES } from '../../domain/in-app-notice';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { SubscriberContext } from '../../../../platform/events/event-subscriptions';
import type { RecordAdminReviewNotice } from '../../application/use-cases/record-admin-review-notice.use-case';
import type {
  RecordSellerNotice,
  RecordSellerNoticeInput,
} from '../../application/use-cases/record-seller-notice.use-case';
import type { RecordSellerOrderNotices } from '../../application/use-cases/record-seller-order-notices.use-case';
import {
  ADMIN_ASSISTANT_SPEND_CAP_NOTICE_SUBSCRIBER,
  ADMIN_AI_IN_HOUSE_ROLLBACK_NOTICE_SUBSCRIBER,
  ADMIN_LANGUAGE_TURNED_OFF_NOTICE_SUBSCRIBER,
  ADMIN_LAW_RULE_RISK_NOTICE_SUBSCRIBER,
  ADMIN_PAGE_SCHEDULE_NOTICE_SUBSCRIBER,
  inAppNoticeSubscriptions,
  SELLER_NOTICE_SUBSCRIBERS,
} from './in-app-notice.subscriptions';

// The seller notice subscriptions (package 4): each event becomes one item for its seller, with
// ids and enums only; a superseded hold and a PLATFORM product's revision make none.

const delivery = {} as EventDelivery;
const context = {} as SubscriberContext;
const OFFER = '01990000-0000-7000-8000-000000000031';
const PRODUCT = '01990000-0000-7000-8000-000000000071';

function subscriptions() {
  const inputs: RecordSellerNoticeInput[] = [];
  const sellerNotices = {
    execute: (_context: unknown, input: RecordSellerNoticeInput) => {
      inputs.push(input);
      return Promise.resolve(ok({ code: 'notices.recorded', notices: 1 }));
    },
  };
  const all = inAppNoticeSubscriptions(
    {} as RecordSellerOrderNotices,
    {} as RecordAdminReviewNotice,
    sellerNotices as unknown as RecordSellerNotice,
  );
  /** The handler of one subscriber, called as the dispatcher calls it. */
  const named = (name: string) => {
    const found = all.find((item) => item.name === name)!;
    return {
      handle: (event: never, delivery: EventDelivery, context: SubscriberContext) =>
        found.handle(event, delivery, context),
    };
  };
  return { all, inputs, named };
}

describe('seller notice subscriptions', () => {
  it('subscribes once per event, under the names of the inbox', () => {
    const { all } = subscriptions();
    for (const name of Object.values(SELLER_NOTICE_SUBSCRIBERS)) {
      expect(all.filter((item) => item.name === name)).toHaveLength(1);
    }
  });

  it("turns a held price's decision into a notice for the Offer's seller", async () => {
    const { inputs, named } = subscriptions();
    const handle = named(SELLER_NOTICE_SUBSCRIBERS.priceHoldDecided).handle;
    const payload = { offerId: OFFER, variantId: 'v', recordId: 'r', kind: 'special' };
    await handle({ payload: { ...payload, outcome: 'approved' } } as never, delivery, context);
    await handle({ payload: { ...payload, outcome: 'superseded' } } as never, delivery, context);
    expect(inputs.map((input) => input.item)).toEqual([
      {
        kind: 'seller.price-hold-decided',
        owner: { by: 'offer', offerId: OFFER },
        params: {
          offerId: OFFER,
          variantId: 'v',
          recordId: 'r',
          outcome: 'approved',
          priceKind: 'special',
        },
      },
    ]);
  });

  it('tells the proposing seller what became of a brand proposal', async () => {
    const { inputs, named } = subscriptions();
    await named(SELLER_NOTICE_SUBSCRIBERS.brandProposalDecided).handle(
      { payload: { brandId: 'b', sellerId: 's', outcome: 'turned-down' } } as never,
      delivery,
      context,
    );
    expect(inputs.map((input) => input.item)).toEqual([
      {
        kind: 'seller.brand-proposal-decided',
        owner: { by: 'seller', sellerId: 's' },
        params: { brandId: 'b', outcome: 'turned-down' },
      },
    ]);
  });

  it('tells the seller that a decided brand proposal waits again', async () => {
    const { inputs, named } = subscriptions();
    await named(SELLER_NOTICE_SUBSCRIBERS.brandProposalReopened).handle(
      { payload: { brandId: 'b', sellerId: 's' } } as never,
      delivery,
      context,
    );
    expect(inputs.map((input) => input.item)).toEqual([
      {
        kind: 'seller.brand-proposal-reopened',
        owner: { by: 'seller', sellerId: 's' },
        params: { brandId: 'b' },
      },
    ]);
  });

  it('asks the seller once a year whether the food facts of its product are still correct', async () => {
    const { inputs, named } = subscriptions();
    await named(SELLER_NOTICE_SUBSCRIBERS.foodFactsConfirmationDue).handle(
      { payload: { productId: PRODUCT, sellerId: 's' } } as never,
      delivery,
      context,
    );
    expect(inputs.map((input) => input.item)).toEqual([
      {
        kind: 'seller.food-facts-confirmation-due',
        owner: { by: 'seller', sellerId: 's' },
        params: { productId: PRODUCT },
      },
    ]);
  });

  it("tells a seller about its own product's revision, never about a PLATFORM one", async () => {
    const { inputs, named } = subscriptions();
    const handle = named(SELLER_NOTICE_SUBSCRIBERS.productChangesRequested).handle;
    const payload = { productId: PRODUCT, revisionId: 'r', reasonCode: 'content-unclear' };
    await handle({ payload: { ...payload, scope: 'platform' } } as never, delivery, context);
    await handle({ payload: { ...payload, scope: 'seller' } } as never, delivery, context);
    expect(inputs.map((input) => input.item)).toEqual([
      {
        kind: 'seller.product-changes-requested',
        owner: { by: 'product', productId: PRODUCT },
        params: { productId: PRODUCT, revisionId: 'r', reason: 'content-unclear' },
      },
    ]);
  });

  it('makes the same notice from v2 of the change request, with a product reason', async () => {
    const { inputs, named } = subscriptions();
    const handle = named(SELLER_NOTICE_SUBSCRIBERS.productChangesRequestedV2).handle;
    const payload = { productId: PRODUCT, revisionId: 'r', reasonCode: 'tax-category' };
    await handle({ payload: { ...payload, scope: 'platform' } } as never, delivery, context);
    await handle({ payload: { ...payload, scope: 'seller' } } as never, delivery, context);
    expect(inputs.map((input) => input.item)).toEqual([
      {
        kind: 'seller.product-changes-requested',
        owner: { by: 'product', productId: PRODUCT },
        params: { productId: PRODUCT, revisionId: 'r', reason: 'tax-category' },
      },
    ]);
  });

  it('keeps the outcome a certificate event stands for', async () => {
    const { inputs, named } = subscriptions();
    const payload = { sellerCertificationId: 'c', sellerId: 's', submissionId: 'x' };
    await named(SELLER_NOTICE_SUBSCRIBERS.certificateDeclined).handle(
      { payload } as never,
      delivery,
      context,
    );
    await named(SELLER_NOTICE_SUBSCRIBERS.certificateRevoked).handle(
      { payload: { ...payload, typeId: 't' } } as never,
      delivery,
      context,
    );
    expect(inputs.map((input) => [input.item.kind, input.item.params])).toEqual([
      ['seller.certificate-decided', { sellerCertificationId: 'c', outcome: 'declined' }],
      ['seller.certificate-ended', { sellerCertificationId: 'c', cause: 'revoked' }],
    ]);
  });

  it("tells a seller about its own import's end, with counts only", async () => {
    const { inputs, named } = subscriptions();
    await named(SELLER_NOTICE_SUBSCRIBERS.importFinished).handle(
      {
        payload: {
          importId: 'imp-1',
          sellerId: 'seller-a',
          outcome: 'completed',
          created: 3,
          updated: 2,
          failed: 1,
          filename: 'secret.csv',
        },
      } as never,
      delivery,
      context,
    );
    expect(inputs.map((input) => input.item)).toEqual([
      {
        kind: 'seller.import-finished',
        owner: { by: 'seller', sellerId: 'seller-a' },
        params: {
          importId: 'imp-1',
          sellerId: 'seller-a',
          outcome: 'completed',
          created: 3,
          updated: 2,
          failed: 1,
        },
      },
    ]);
  });

  it('tells a seller its business activity request was decided, by ids and outcome only', async () => {
    const { inputs, named } = subscriptions();
    await named(SELLER_NOTICE_SUBSCRIBERS.activityRequestDecided).handle(
      {
        payload: { requestId: 'req-1', sellerId: 'seller-a', outcome: 'turned-down' },
      } as never,
      delivery,
      context,
    );
    expect(inputs.map((input) => input.item)).toEqual([
      {
        kind: 'seller.activity-request-decided',
        owner: { by: 'seller', sellerId: 'seller-a' },
        params: { requestId: 'req-1', outcome: 'turned-down' },
      },
    ]);
  });

  it('throws when the use case refuses', async () => {
    const all = inAppNoticeSubscriptions(
      {} as never,
      {} as never,
      {
        execute: () => Promise.resolve({ ok: false, error: { code: 'access.denied' } }),
      } as unknown as RecordSellerNotice,
    );
    const lowStock = all.find((item) => item.name === SELLER_NOTICE_SUBSCRIBERS.lowStock)!;
    await expect(
      lowStock.handle(
        { payload: { sellerId: 's', offerId: 'o', variantId: 'v', onlyLeft: 1 } } as never,
        delivery,
        context,
      ),
    ).rejects.toThrow(/refused/);
  });
});

describe('the assistant spend-cap notice subscription', () => {
  it('turns the event into one admin notice carrying the cap only', async () => {
    const items: unknown[] = [];
    const all = inAppNoticeSubscriptions(
      {} as RecordSellerOrderNotices,
      {
        execute: (_context: unknown, input: { item: unknown }) => {
          items.push(input.item);
          return Promise.resolve(ok({ code: 'notices.recorded', notices: 1 }));
        },
      } as unknown as RecordAdminReviewNotice,
      {} as RecordSellerNotice,
    );
    const found = all.filter((item) => item.name === ADMIN_ASSISTANT_SPEND_CAP_NOTICE_SUBSCRIBER);
    expect(found).toHaveLength(1);
    await found[0]!.handle({ payload: { cap: 'monthly' } } as never, delivery, context);
    expect(items).toEqual([{ kind: 'admin.assistant-spend-cap-reached', cap: 'monthly' }]);
  });
});

describe('the in-house rollback notice subscription (G6e2)', () => {
  it('turns the event into one admin notice carrying the task type, stage and reason only', async () => {
    const items: unknown[] = [];
    const all = inAppNoticeSubscriptions(
      {} as RecordSellerOrderNotices,
      {
        execute: (_context: unknown, input: { item: unknown }) => {
          items.push(input.item);
          return Promise.resolve(ok({ code: 'notices.recorded', notices: 1 }));
        },
      } as unknown as RecordAdminReviewNotice,
      {} as RecordSellerNotice,
    );
    const found = all.filter((item) => item.name === ADMIN_AI_IN_HOUSE_ROLLBACK_NOTICE_SUBSCRIBER);
    expect(found).toHaveLength(1);
    await found[0]!.handle(
      { payload: { task: 'chat', stage: 'default', reason: 'errors' } } as never,
      delivery,
      context,
    );
    expect(items).toEqual([
      { kind: 'admin.ai-in-house-rolled-back', task: 'chat', stage: 'default', reason: 'errors' },
    ]);
  });

  it('turns a language turned off into one admin notice carrying the language code only', async () => {
    const items: unknown[] = [];
    const all = inAppNoticeSubscriptions(
      {} as RecordSellerOrderNotices,
      {
        execute: (_context: unknown, input: { item: unknown }) => {
          items.push(input.item);
          return Promise.resolve(ok({ code: 'notices.recorded', notices: 1 }));
        },
      } as unknown as RecordAdminReviewNotice,
      {} as RecordSellerNotice,
    );
    const found = all.filter((item) => item.name === ADMIN_LANGUAGE_TURNED_OFF_NOTICE_SUBSCRIBER);
    expect(found).toHaveLength(1);
    await found[0]!.handle({ payload: { language: 'fa' } } as never, delivery, context);
    expect(items).toEqual([{ kind: 'admin.language-turned-off', language: 'fa' }]);
  });

  it('turns a risky law rule change into one admin notice carrying the rule and the decision only', async () => {
    const items: unknown[] = [];
    const all = inAppNoticeSubscriptions(
      {} as RecordSellerOrderNotices,
      {
        execute: (_context: unknown, input: { item: unknown }) => {
          items.push(input.item);
          return Promise.resolve(ok({ code: 'notices.recorded', notices: 1 }));
        },
      } as unknown as RecordAdminReviewNotice,
      {} as RecordSellerNotice,
    );
    const found = all.filter((item) => item.name === ADMIN_LAW_RULE_RISK_NOTICE_SUBSCRIBER);
    expect(found).toHaveLength(1);
    await found[0]!.handle(
      { payload: { rule: 'tax-year', decision: 'cancelled' } } as never,
      delivery,
      context,
    );
    expect(items).toEqual([
      { kind: 'admin.law-rule-risk', rule: 'tax-year', decision: 'cancelled' },
    ]);
  });

  it('turns a page schedule alert into one admin notice: the page id and the alert only', async () => {
    // The notice reads the same alert list storefront publishes, so a new alert fails here first.
    expect([...PAGE_SCHEDULE_ALERT_CODES]).toEqual([...STOREFRONT_PAGE_SCHEDULE_ALERTS]);
    const items: unknown[] = [];
    const all = inAppNoticeSubscriptions(
      {} as RecordSellerOrderNotices,
      {
        execute: (_context: unknown, input: { item: unknown }) => {
          items.push(input.item);
          return Promise.resolve(ok({ code: 'notices.recorded', notices: 1 }));
        },
      } as unknown as RecordAdminReviewNotice,
      {} as RecordSellerNotice,
    );
    const found = all.filter((item) => item.name === ADMIN_PAGE_SCHEDULE_NOTICE_SUBSCRIBER);
    expect(found).toHaveLength(1);
    await found[0]!.handle(
      {
        aggregateId: OFFER,
        payload: { scheduleId: PRODUCT, alert: 'revert-skipped' },
      } as never,
      delivery,
      context,
    );
    expect(items).toEqual([
      { kind: 'admin.page-schedule-alert', pageId: OFFER, alert: 'revert-skipped' },
    ]);
  });
});
