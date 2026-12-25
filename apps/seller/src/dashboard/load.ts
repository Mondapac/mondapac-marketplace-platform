import 'server-only';
import { workQueueRows } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { CERTIFICATE_VIEW_PERMISSION, type CertificateList } from '../certificates/types.ts';
import { PAYOUT_VIEW_PERMISSION, type PayoutAccount } from '../payout/types.ts';
import { HEALTH_PATH, type OwnHealth } from '../performance/types.ts';
import { serverGet, type ServerGet } from '../server/server-fetch.ts';
import type { SellerSession } from '../server/session.ts';
import { STOCK_VIEW_PERMISSION, type SourcesView } from '../stock/types.ts';
import {
  mayHaveTasks,
  SELLER_TASKS_PATH,
  sellerQueue,
  type WorkQueueAnswer,
} from '../work-queue/queues.ts';
import { READ_TIMEOUT_MS, readGetReady } from './get-ready/load.ts';
import {
  COUNT_LIMIT,
  type LowStockPage,
  type SellerDashboardSources,
  type Widget,
} from './types.ts';

/**
 * One widget: not asked for without its key (null), else a read that answers on its own. Hidden
 * when the API still says forbidden, an in-place error for any other failure. A rejected session
 * sends the whole page to sign-in.
 */
function widget<T>(
  allowed: boolean,
  read: () => Promise<ServerGet<T>>,
  shown: (value: T) => boolean = () => true,
): Promise<Widget<T> | null> | null {
  if (!allowed) return null;
  const answer = read().then((answer): Widget<T> | null => {
    if (answer.kind === 'ok') return shown(answer.body) ? { kind: 'ok', value: answer.body } : null;
    // A refusal means the session may not see this widget after all: hide it, no error card.
    if (answer.kind === 'forbidden') return null;
    if (answer.kind === 'signed-out') redirect('/session-ended');
    return { kind: 'error' };
  });
  // The page reads it while it streams; until a card does, a rejection (the redirect) is not unhandled.
  answer.catch(() => undefined);
  return answer;
}

/**
 * Starts every read of the seller dashboard at once (one call each, no per-row calls) and does
 * not wait for them: each card streams in when its own read answers (panel loading L4), and a
 * widget that fails does not fail the others.
 */
export function startSellerDashboard(session: SellerSession): SellerDashboardSources {
  const keys = new Set(session.permissionKeys);
  // "Get ready to sell" waits for these two as well, so neither may hang.
  const payout = widget<PayoutAccount>(keys.has(PAYOUT_VIEW_PERMISSION), () =>
    serverGet<PayoutAccount>('payments/seller/payout-account', { timeoutMs: READ_TIMEOUT_MS }),
  );
  const sources = widget<SourcesView>(keys.has(STOCK_VIEW_PERMISSION), () =>
    serverGet<SourcesView>('inventory/seller/sources', { timeoutMs: READ_TIMEOUT_MS }),
  );
  return {
    // No key of its own: asked when the member holds a key of one task, and absent when the API
    // shows no task the panel knows. Always the session's own store (the API reads it).
    tasks: widget<WorkQueueAnswer>(
      mayHaveTasks(session.permissionKeys),
      () => serverGet<WorkQueueAnswer>(SELLER_TASKS_PATH),
      (answer) =>
        workQueueRows(answer, (key) =>
          sellerQueue(key) === null ? null : { label: key, href: null, signal: 'age' },
        ).length > 0,
    ),
    payout,
    sources,
    // A full page of signals, so the few shown are the latest ones.
    lowStock: widget<LowStockPage>(keys.has(STOCK_VIEW_PERMISSION), () =>
      serverGet<LowStockPage>(`inventory/seller/low-stock?limit=${COUNT_LIMIT}`),
    ),
    // One page: a seller holds one open certificate per type, so a few rows at most.
    certificates: widget<CertificateList>(keys.has(CERTIFICATE_VIEW_PERMISSION), () =>
      serverGet<CertificateList>(`certification/seller/certificates?limit=${COUNT_LIMIT}`),
    ),
    // No key: every approved seller's member may read it, whatever other reads they have.
    health: widget<OwnHealth>(true, () => serverGet<OwnHealth>(HEALTH_PATH)),
    getReady: readGetReady(session, { payout, sources }),
  };
}
