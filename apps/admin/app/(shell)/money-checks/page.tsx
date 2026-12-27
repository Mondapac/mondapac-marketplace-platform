import { LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { isCheck, isView } from '../../../src/money-checks/list/differences-list-types.ts';
import { MoneyChecksView } from '../../../src/money-checks/money-checks-view.tsx';
import { VIEW_PERMISSION, type MoneyCheck } from '../../../src/money-checks/types.ts';
import { toId } from '../../../src/sales/search-route.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';
import { localZone } from '../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('money-checks.title') };
}

const one = (value: string | readonly string[] | undefined): string | undefined =>
  typeof value === 'string' ? value : undefined;

/**
 * Money checks (accounting 1.4): what each nightly check said last, and the differences they found
 * as a super list. A link may open a view (`?view=`), one check (`?check=`) and one seller's
 * differences (`?sellerId=`, a UUID v7). The page reads the checks and the Market's List paging
 * setting; the list reads its own rows.
 */
export default async function MoneyChecksPage({
  searchParams,
}: {
  readonly searchParams: Promise<{
    readonly view?: string | readonly string[];
    readonly check?: string | readonly string[];
    readonly sellerId?: string | readonly string[];
  }>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  const title = t('money-checks.title');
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
      <AdminShell session={session} activeId="money-checks" title={title}>
        <PageHeader title={title} className="mb-4" />
        <p className="text-fg-muted">{t('money-checks.no-access')}</p>
        <p className="mt-4">
          <a className="font-medium text-link underline" href="/">
            {t('money-checks.back-home')}
          </a>
        </p>
      </AdminShell>
    );
  }
  const query = await searchParams;
  const asked = one(query.view);
  const view = isView(asked) ? asked : 'open';
  const named = one(query.check);
  const check = isCheck(named) ? named : null;
  const seller = one(query.sellerId);
  // The API takes UUID v7 ids only; any other text is dropped rather than sent and refused.
  const sellerId = seller === undefined ? null : toId(seller);
  // List paging (settings): page numbers only when the Market says so; a value that cannot be
  // read means Previous and next.
  const [checks, mode, host] = await Promise.all([
    serverGet<{ readonly checks: readonly MoneyCheck[] }>('commission-payouts/admin/money-checks'),
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
    headers(),
  ]);
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), host.get('host'))?.marketId ?? '';
  return (
    <AdminShell session={session} activeId="money-checks" title={title}>
      <PageHeader title={title} className="mb-2" />
      <MoneyChecksView
        // A link to another view, check or seller is a fresh list.
        key={`${view}:${check ?? ''}:${sellerId ?? ''}`}
        initial={checks.kind === 'ok' ? checks.body.checks : null}
        initialView={view}
        check={check}
        sellerId={sellerId}
        paging={paging}
        accountId={session.accountId}
        marketId={marketId}
        zone={localZone(session.timezone, session.marketTimezone)}
        csrfToken={session.csrfToken}
      />
    </AdminShell>
  );
}
