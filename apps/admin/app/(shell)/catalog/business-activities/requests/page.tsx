import { LinkButton, LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { ActivityRequestsList } from '../../../../../src/business-activities/requests/requests-list.tsx';
import {
  REQUESTS_MANAGE_PERMISSION,
  REQUESTS_VIEW_PERMISSION,
  type ActivityName,
} from '../../../../../src/business-activities/requests/types.ts';
import {
  ACTIVITIES_PATH,
  API_ACTIVITIES,
  READ_PERMISSION,
} from '../../../../../src/business-activities/types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../../../src/server/bff.ts';
import { panelConfig } from '../../../../../src/server/config.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { localZone } from '../../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('business-activities.requests.title') };
}

/** The Market's activities named in its default language; null without the read key or on failure. */
async function loadActivities(permissionKeys: readonly string[]): Promise<ActivityName[] | null> {
  if (!permissionKeys.includes(READ_PERMISSION)) return null;
  const list = await serverGet<{
    readonly items: readonly {
      readonly id: string;
      readonly code: string;
      readonly names: Readonly<Record<string, string>>;
    }[];
    readonly locales: { readonly default: string };
  }>(`${API_ACTIVITIES}?limit=100`);
  if (list.kind !== 'ok') return null;
  return list.body.items.map((activity) => ({
    id: activity.id,
    name: activity.names[list.body.locales.default] ?? activity.code,
  }));
}

/**
 * The Requests queue of business activity changes (business activities v2 phase 3): sellers'
 * requests to change their activities, decided here. Needs `sellers.business-activity.view`;
 * deciding needs `sellers.business-activity.manage` (the server checks both again).
 */
export default async function ActivityRequestsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken } = gate.session;
  const title = t('business-activities.requests.title');
  const canView = permissionKeys.includes(REQUESTS_VIEW_PERMISSION);
  // List paging (settings): page numbers only when the Market says so; unreadable means Previous and next.
  const [mode, activities] = canView
    ? await Promise.all([
        serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
        loadActivities(permissionKeys),
      ])
    : [null, null];
  const paging = mode?.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  return (
    <AdminShell session={gate.session} activeId="business-activities" title={title}>
      <PageHeader
        title={title}
        className="mb-4"
        actions={
          <LinkButton variant="secondary" href={ACTIVITIES_PATH}>
            {t('business-activities.requests.back')}
          </LinkButton>
        }
      />
      {canView ? (
        <ActivityRequestsList
          activities={activities}
          canDecide={permissionKeys.includes(REQUESTS_MANAGE_PERMISSION)}
          paging={paging}
          accountId={gate.session.accountId}
          marketId={marketId}
          zone={localZone(gate.session.timezone, gate.session.marketTimezone)}
          csrfToken={csrfToken}
        />
      ) : (
        <>
          <p className="text-fg-muted">{t('business-activities.requests.no-access')}</p>
          <p className="mt-4">
            <a className="font-medium text-link underline" href="/">
              {t('business-activities.back-home')}
            </a>
          </p>
        </>
      )}
    </AdminShell>
  );
}
