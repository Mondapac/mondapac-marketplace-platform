import 'server-only';
import { startWidget } from '../dashboard/load.ts';
import type { PayoutFunding } from '../payouts/types.ts';
import { serverGet } from '../server/server-fetch.ts';
import type { AdminSession } from '../server/session.ts';
import type { CreditSummary } from '../wallet/types.ts';
import { ADMIN_QUEUES, WORK_QUEUE_PATH, type WorkQueueAnswer } from '../work-queue/queues.ts';
import {
  CREDIT_VIEW,
  DISPUTE_VIEW,
  isMoneyQueue,
  PAYOUT_VIEW,
  SETTLEMENT_VIEW,
  type NextRunAnswer,
  type OpenDisputes,
  type OverviewSources,
  type OwedToSellers,
} from './types.ts';

/** A little more than the API gives the longest of them, the money owed to sellers. */
const TIMEOUT_MS = 25_000;

/**
 * Starts the reads of the accounting Overview, each with the key its own route needs, and does not
 * wait for them: every part of the page streams in when its read answers (panel loading L4).
 */
export function startAccountingOverview(session: AdminSession): OverviewSources {
  const keys = new Set(session.permissionKeys);
  const get = <T>(path: string) => serverGet<T>(path, { timeoutMs: TIMEOUT_MS });
  // Asked for once; two parts of the page show it.
  const owed = keys.has(SETTLEMENT_VIEW)
    ? get<OwedToSellers>('commission-payouts/admin/owed-to-sellers')
    : null;
  return {
    queues: startWidget<WorkQueueAnswer>(
      ADMIN_QUEUES.some(({ key, requires }) => isMoneyQueue(key) && keys.has(requires)),
      () => get(WORK_QUEUE_PATH),
      ({ queues }) =>
        Array.isArray(queues) &&
        (queues as WorkQueueAnswer['queues']).some(({ key }) => isMoneyQueue(key)),
    ),
    owed: owed && startWidget<OwedToSellers>(true, () => owed),
    nextRun:
      owed &&
      startWidget<NextRunAnswer>(keys.has(PAYOUT_VIEW), async () => {
        const [money, funding] = await Promise.all([
          owed,
          get<PayoutFunding>('commission-payouts/admin/payout-funding'),
        ]);
        if (money.kind !== 'ok') return money;
        if (funding.kind !== 'ok') return funding;
        return { kind: 'ok', body: { owed: money.body, funding: funding.body } };
      }),
    credit: startWidget<CreditSummary>(keys.has(CREDIT_VIEW), () =>
      get('wallet/admin/credit-summary'),
    ),
    disputes: startWidget<OpenDisputes>(keys.has(DISPUTE_VIEW), () =>
      get('commission-payouts/admin/open-disputes'),
    ),
  };
}
