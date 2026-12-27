import { LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';
import { localZone } from '../../../src/shared/format.ts';
import { EventsList } from '../../../src/stripe-events/events-list.tsx';
import { isView } from '../../../src/stripe-events/list/events-list-types.ts';
import { VIEW_PERMISSION } from '../../../src/stripe-events/types.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('stripe-events.title') };
}

/**
 * Stripe events (accounting 1.5): the events Stripe sent that were not applied, as a super list. A
 * link may open a view (`?view=`). The page reads the Market's List paging setting; the list reads
 * its own rows.
 */
export default async function StripeEventsPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly view?: string | readonly string[] }>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  const title = t('stripe-events.title');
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
      <AdminShell session={session} activeId="stripe-events" title={title}>
        <PageHeader title={title} className="mb-4" />
        <p className="text-fg-muted">{t('stripe-events.no-access')}</p>
        <p className="mt-4">
          <a className="font-medium text-link underline" href="/">
            {t('stripe-events.back-home')}
          </a>
        </p>
      </AdminShell>
    );
  }
  const asked = (await searchParams).view;
  const view = isView(asked) ? asked : 'attention';
  // List paging (settings): page numbers only when the Market says so; a value that cannot be
  // read means Previous and next.
  const [mode, host] = await Promise.all([
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
    headers(),
  ]);
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), host.get('host'))?.marketId ?? '';
  return (
    <AdminShell session={session} activeId="stripe-events" title={title}>
      <PageHeader title={title} className="mb-2" />
      <EventsList
        // A link to another view is a fresh list.
        key={view}
        initialView={view}
        paging={paging}
        accountId={session.accountId}
        marketId={marketId}
        zone={localZone(session.timezone, session.marketTimezone)}
        csrfToken={session.csrfToken}
      />
    </AdminShell>
  );
}
