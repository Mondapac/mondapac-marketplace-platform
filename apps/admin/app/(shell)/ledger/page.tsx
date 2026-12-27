import { LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { MarketLedgerList } from '../../../src/ledger/market-ledger-list.tsx';
import {
  VIEW_PERMISSION,
  type MarketLedgerPage,
} from '../../../src/ledger/list/market-ledger-types.ts';
import { LIST_PERMISSION as SELLERS_VIEW_PERMISSION } from '../../../src/sellers/types.ts';
import { ORDER_VIEW_PERMISSION } from '../../../src/sales/order-name.tsx';
import { toId } from '../../../src/sales/search-route.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';
import { localZone } from '../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('ledger.title') };
}

const one = (value: string | readonly string[] | undefined): string | undefined =>
  typeof value === 'string' ? value : undefined;

/**
 * Ledger (accounting plan 2.3): the ledger rows of every seller as a super list, read only. A link
 * may open one seller's rows (`?sellerId=`, a UUID v7); the page reads the Market's List paging
 * setting and the ledger's currency, and the list reads its own rows.
 */
export default async function LedgerPage({
  searchParams,
}: {
  readonly searchParams: Promise<{
    readonly sellerId?: string | readonly string[];
  }>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  const title = t('ledger.title');
  if (gate.kind === 'unavailable') {
    // No session, so no shell; the page still has its heading.
    return (
      <div className="flex flex-col gap-4 p-4">
        <PageHeader title={title} />
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      </div>
    );
  }
  const { session } = gate;
  if (!session.permissionKeys.includes(VIEW_PERMISSION)) {
    return (
      <AdminShell session={session} activeId="ledger" title={title}>
        <PageHeader title={title} className="mb-4" />
        <p className="text-fg-muted">{t('ledger.no-access')}</p>
        <p className="mt-4">
          <a className="font-medium text-link underline" href="/">
            {t('ledger.back-home')}
          </a>
        </p>
      </AdminShell>
    );
  }
  const query = await searchParams;
  const seller = one(query.sellerId);
  // The API takes UUID v7 ids only; any other text is dropped rather than sent and refused.
  const sellerId = seller === undefined ? null : toId(seller);
  // List paging (settings): page numbers only when the Market says so; a value that cannot be
  // read means Previous and next.
  const [mode, newest, host] = await Promise.all([
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
    // The amount filters are whole units of the ledger's currency, which its rows say.
    serverGet<MarketLedgerPage>('commission-payouts/admin/ledger?limit=1'),
    headers(),
  ]);
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), host.get('host'))?.marketId ?? '';
  return (
    <AdminShell session={session} activeId="ledger" title={title}>
      <PageHeader title={title} className="mb-2" />
      <div className="flex flex-col gap-4">
        <MarketLedgerList
          // A link to another seller is a fresh list.
          key={sellerId ?? ''}
          sellerId={sellerId}
          canSeeOrders={session.permissionKeys.includes(ORDER_VIEW_PERMISSION)}
          canSeeSellers={session.permissionKeys.includes(SELLERS_VIEW_PERMISSION)}
          currency={newest.kind === 'ok' ? (newest.body.entries[0]?.currency ?? null) : null}
          paging={paging}
          accountId={session.accountId}
          marketId={marketId}
          zone={localZone(session.timezone, session.marketTimezone)}
          csrfToken={session.csrfToken}
        />
        <p className="text-sm text-fg-muted">{t('ledger.footnote')}</p>
      </div>
    </AdminShell>
  );
}
