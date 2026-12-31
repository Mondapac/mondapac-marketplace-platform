import { LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { ActivityView } from '../../../../src/activity-log/activity-view.tsx';
import {
  TEAM_VIEW_PERMISSION,
  VIEW_PERMISSION,
  type Person,
} from '../../../../src/activity-log/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SELLER_VIEW_PERMISSION } from '../../../../src/offer-review/standing.ts';
import { localZone } from '../../../../src/shared/format.ts';
import type { TeamPage } from '../../../../src/team/types.ts';

/** Pages of the team that are read for the person filter; a bigger team is still in the rows. */
const TEAM_PAGES = 10;

export async function generateMetadata() {
  const t = await getTranslations('activity-log');
  return { title: t('title') };
}

/** The team for the person filter, sorted by name; what cannot be read is only not offered. */
async function readPeople(): Promise<readonly Person[]> {
  const people: Person[] = [];
  let after: string | null = null;
  for (let page = 0; page < TEAM_PAGES; page += 1) {
    const result: Awaited<ReturnType<typeof serverGet<TeamPage>>> = await serverGet<TeamPage>(
      `identity/admin/team${after === null ? '' : `?after=${encodeURIComponent(after)}`}`,
    );
    if (result.kind !== 'ok') break;
    for (const row of result.body.items) {
      if (row.type === 'account')
        people.push({ id: row.accountId, name: row.displayName ?? row.email });
    }
    after = result.body.next;
    if (after === null) break;
  }
  return people;
}

/** Audit Logs > Activity: everything that was done in the Market, and one record beside the list. */
export default async function ActivityPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const title = t('activity-log.title');
  const keys = session.permissionKeys;
  const shell = (children: React.ReactNode) => (
    <AdminShell session={session} activeId="activity" title={title}>
      <PageHeader title={title} className="mb-4" />
      {children}
    </AdminShell>
  );
  if (!keys.includes(VIEW_PERMISSION)) {
    return shell(<p className="text-fg-muted">{t('activity-log.no-access')}</p>);
  }
  const [params, mode, host, people] = await Promise.all([
    searchParams,
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
    headers(),
    keys.includes(TEAM_VIEW_PERMISSION) ? readPeople() : [],
  ]);
  const search = new URLSearchParams(
    Object.entries(params).flatMap(([name, value]) =>
      typeof value === 'string' ? [[name, value]] : [],
    ),
  );
  return shell(
    <ActivityView
      search={search.toString()}
      permissionKeys={keys}
      people={people}
      canPickSellers={keys.includes(SELLER_VIEW_PERMISSION)}
      zone={localZone(session.timezone, session.marketTimezone)}
      paging={mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next'}
      accountId={session.accountId}
      marketId={panelHostFor(panelConfig(), host.get('host'))?.marketId ?? ''}
      csrfToken={session.csrfToken}
    />,
  );
}
