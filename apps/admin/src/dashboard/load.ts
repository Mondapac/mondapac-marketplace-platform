import 'server-only';
import { workQueueRows } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { serverGet, type ServerGet } from '../server/server-fetch.ts';
import type { AdminSession } from '../server/session.ts';
import { LIST_PERMISSION as SELLERS_VIEW, type SellerListPage } from '../sellers/types.ts';
import {
  adminQueue,
  mayHaveWorkQueue,
  WORK_QUEUE_PATH,
  type WorkQueueAnswer,
} from '../work-queue/queues.ts';
import {
  addedCards,
  AHEAD_PATH,
  NOW_PATH,
  type DashboardAhead,
  type DashboardNow,
} from './added-types.ts';
import { KPI_ORDERS_PERMISSION, SELLER_ACCESS_PERMISSION } from './kpi-types.ts';
import type { SellerCounts } from './seller-states.tsx';
import type { AdminDashboardSources, Widget } from './types.ts';

/**
 * One widget: not asked for without its key (null), else a read that answers on its own. Hidden
 * when the API still says forbidden, an in-place error for any other failure. A rejected session
 * sends the whole page to sign-in.
 */
export function startWidget<T>(
  allowed: boolean,
  read: () => Promise<ServerGet<T>>,
  shown: (value: T) => boolean = () => true,
): Promise<Widget<T> | null> | null {
  if (!allowed) return null;
  const answer = read().then((answer): Widget<T> | null => {
    if (answer.kind === 'ok') return shown(answer.body) ? { kind: 'ok', value: answer.body } : null;
    if (answer.kind === 'signed-out') redirect('/session-ended');
    if (answer.kind === 'forbidden') return null;
    return { kind: 'error' };
  });
  // The page reads it while it streams; until a card does, a rejection (the redirect) is not unhandled.
  answer.catch(() => undefined);
  return answer;
}

/**
 * Starts the reads of the admin dashboard beside its KPI figures (startAdminKpis), at once, and does
 * not wait for them: each card streams in when its own read answers (panel loading L4), and a
 * widget that fails does not fail the others.
 */
export function startAdminDashboard(session: AdminSession): AdminDashboardSources {
  const keys = new Set(session.permissionKeys);
  const added = addedCards(session.permissionKeys);
  return {
    // No key of its own: asked when the session holds a key of one queue, and absent when the API
    // shows the admin no queue the panel knows.
    workQueue: startWidget<WorkQueueAnswer>(
      mayHaveWorkQueue(session.permissionKeys),
      () => serverGet<WorkQueueAnswer>(WORK_QUEUE_PATH),
      (answer) =>
        workQueueRows(answer, (key) =>
          adminQueue(key) === null ? null : { label: key, href: null, signal: 'age' },
        ).length > 0,
    ),
    // One line of the highlights' Sellers tile, which needs the orders key.
    sellerCounts: keys.has(KPI_ORDERS_PERMISSION) ? startSellerCounts(session) : null,
    // Each answers two cards; asked for with a key that opens one of them.
    now: startWidget<DashboardNow>(
      added.today || added.inProgress,
      () => serverGet<DashboardNow>(NOW_PATH),
      (answer) =>
        answer.todaySales !== null ||
        answer.todayOrders !== null ||
        answer.ordersInProgress !== null,
    ),
    ahead: startWidget<DashboardAhead>(
      added.money || added.nextDays,
      () => serverGet<DashboardAhead>(AHEAD_PATH),
      (answer) => answer.moneyToSellers !== null || answer.nextDays !== null,
    ),
  };
}

/**
 * The counts of the sellers list (every account, and by access state), without its rows: a page that
 * shows totals never carries a seller's or an owner's name. Read only with both keys the state
 * counts need.
 */
export function startSellerCounts(
  session: AdminSession,
): Promise<Widget<SellerCounts> | null> | null {
  const keys = new Set(session.permissionKeys);
  return startWidget<SellerCounts>(
    keys.has(SELLERS_VIEW) && keys.has(SELLER_ACCESS_PERMISSION),
    async () => {
      const answer = await serverGet<SellerListPage>('sellers/admin/list', {
        post: { body: { tab: 'all', limit: 1 }, csrfToken: session.csrfToken },
      });
      if (answer.kind !== 'ok') return answer;
      const { counts, stateCounts } = answer.body;
      return { ...answer, body: { counts, stateCounts } };
    },
  );
}
