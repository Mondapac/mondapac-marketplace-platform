import { ok } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { SubscriberContext } from '../../../../platform/events/event-subscriptions';
import type { RecordAdminReviewNotice } from '../../application/use-cases/record-admin-review-notice.use-case';
import type { SendPayoutAccountChangedMail } from '../../application/use-cases/send-payout-account-changed-mail.use-case';
import {
  ADMIN_PAYOUT_ACCOUNT_REPORT_NOTED_NOTICE_SUBSCRIBER,
  ADMIN_PAYOUT_ACCOUNT_REPORTED_NOTICE_SUBSCRIBER,
  PAYOUT_ACCOUNT_CHANGED_MAIL_SUBSCRIBER,
  payoutAccountChangeSubscriptions,
} from './payout-account-change.subscriptions';

// Who hears of a changed payout account (condition HP-2): ids only; a refusal is thrown so the
// delivery is retried.

const delivery = {} as EventDelivery;
const context = {} as SubscriberContext;
const sellerId = '01990000-0000-7000-8000-000000000051';
const reportId = '01990000-0000-7000-8000-0000000000e1';

function subscriptions(refuse = false) {
  const seen: { mail: unknown[]; admin: unknown[] } = { mail: [], admin: [] };
  const answer = () =>
    Promise.resolve(refuse ? { ok: false as const, error: { code: 'x' } } : ok({ code: 'ok' }));
  const mail = {
    execute: (_c: unknown, input: unknown) => (seen.mail.push(input), answer()),
  } as unknown as SendPayoutAccountChangedMail;
  const admin = {
    execute: (_c: unknown, input: unknown) => (seen.admin.push(input), answer()),
  } as unknown as RecordAdminReviewNotice;
  const all = payoutAccountChangeSubscriptions(mail, admin);
  const tell = (name: string, payload: unknown) =>
    all.find((item) => item.name === name)!.handle({ payload } as never, delivery, context);
  return { seen, tell, names: all.map((item) => item.name) };
}

describe('payout account change subscriptions', () => {
  it('sends the owner one mail for each change', async () => {
    const { seen, tell } = subscriptions();
    await tell(PAYOUT_ACCOUNT_CHANGED_MAIL_SUBSCRIBER, { changeId: reportId, sellerId });
    expect(seen).toEqual({ mail: [{ delivery, sellerId }], admin: [] });
  });

  it('tells the admins of a report, of its withdrawal and of the end of the pause', async () => {
    const { seen, tell } = subscriptions();
    await tell(ADMIN_PAYOUT_ACCOUNT_REPORTED_NOTICE_SUBSCRIBER, { reportId, sellerId });
    for (const news of ['withdrawn', 'pause-ended']) {
      await tell(ADMIN_PAYOUT_ACCOUNT_REPORT_NOTED_NOTICE_SUBSCRIBER, { reportId, sellerId, news });
    }
    const kind = 'admin.payout-account-reported';
    expect(seen.admin).toEqual(
      ['reported', 'withdrawn', 'pause-ended'].map((news) => ({
        delivery,
        item: { kind, sellerId, news },
      })),
    );
    expect(seen.mail).toEqual([]);
  });

  it('throws a refusal', async () => {
    const { tell, names } = subscriptions(true);
    for (const name of names) {
      await expect(tell(name, { reportId, sellerId, news: 'withdrawn' })).rejects.toThrow(
        'refused',
      );
    }
  });
});
