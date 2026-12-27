import { LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { HeldMoneyList } from '../../../src/held-money/held-money-list.tsx';
import { VIEW_PERMISSION, isView, type View } from '../../../src/held-money/held-money-types.ts';
import {
  FOLLOW_UP_PERMISSION,
  VIEW_PERMISSION as ACCOUNT_VIEW_PERMISSION,
} from '../../../src/payments/types.ts';
import { toId } from '../../../src/sales/search-route.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';
import { localZone } from '../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('held-money.title') };
}

const one = (value: string | readonly string[] | undefined): string | undefined =>
  typeof value === 'string' ? value : undefined;

/**
 * Held money (accounting PR 2.2): what stops money on its way to a seller, as a super list. A link
 * may open a view (`?view=held`) or one seller's rows (`?sellerId=`). The page reads the Market's
 * List paging setting and hands the list its zone; the list reads its own rows.
 */
export default async function HeldMoneyPage({
  searchParams,
}: {
  readonly searchParams: Promise<{
    readonly view?: string | readonly string[];
    readonly sellerId?: string | readonly string[];
  }>;
}) {
  const query = await searchParams;
  const gate = await requireSession();
  const t = await getTranslations();
  const title = t('held-money.title');
  if (gate.kind === 'unavailable') {
    return (
      <div className="flex flex-col gap-4 p-4">
        <PageHeader title={title} />
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      </div>
    );
  }
  const { session } = gate;
  const may = (key: string) => session.permissionKeys.includes(key);
  if (!may(VIEW_PERMISSION)) {
    return (
      <AdminShell session={session} activeId="held-money" title={title}>
        <PageHeader title={title} className="mb-4" />
        <p className="text-fg-muted">{t('held-money.no-access')}</p>
        <p className="mt-4">
          <a className="font-medium text-link underline" href="/">
            {t('held-money.back-home')}
          </a>
        </p>
      </AdminShell>
    );
  }
  const asked = one(query.view);
  const view: View = isView(asked) ? asked : 'all';
  const seller = one(query.sellerId);
  // The API takes ids only; any other text is dropped rather than sent and refused.
  const sellerId = seller === undefined ? null : toId(seller);
  // List paging (settings): page numbers only when the Market says so; a value that cannot be
  // read means Previous and next.
  const [mode, host] = await Promise.all([
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
    headers(),
  ]);
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), host.get('host'))?.marketId ?? '';
  return (
    <AdminShell session={session} activeId="held-money" title={title}>
      <PageHeader title={title} className="mb-2" />
      <HeldMoneyList
        // A link to another view or seller is a fresh list.
        key={`${view}:${sellerId ?? ''}`}
        initialView={view}
        sellerId={sellerId}
        paging={paging}
        accountId={session.accountId}
        marketId={marketId}
        zone={localZone(session.timezone, session.marketTimezone)}
        csrfToken={session.csrfToken}
        canRemind={may(FOLLOW_UP_PERMISSION)}
        access={{
          sellers: may('sellers.seller.view'),
          accounts: may(ACCOUNT_VIEW_PERMISSION),
          disputes: may('commission-payouts.dispute.view'),
        }}
      />
    </AdminShell>
  );
}
