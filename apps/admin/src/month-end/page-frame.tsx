import { BackLink, LoadError, PageHeader } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { AdminShell } from '../server/admin-shell.tsx';
import { serverGet } from '../server/server-fetch.ts';
import { requireSession } from '../server/session.ts';
import { localZone } from '../shared/format.ts';
import {
  MONTH_END_CREATE_PERMISSION,
  MONTH_END_DOWNLOAD_PERMISSION,
  MONTH_END_HREF,
  MONTH_END_VIEW_PERMISSION,
  type MonthEndKeys,
} from './types.ts';

/** What both pages of Month end share: the session, the key, the read and what to say without it. */
export async function renderMonthEnd<T>(
  path: string,
  page: 'list' | 'month',
  view: (
    answer: T,
    props: { readonly zone: string; readonly keys: MonthEndKeys; readonly csrfToken: string },
  ) => ReactNode,
) {
  const gate = await requireSession();
  const t = await getTranslations();
  const title = t('month-end.title');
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
  const shell = (body: ReactNode) => (
    <AdminShell session={session} activeId="month-end" title={title}>
      {body}
    </AdminShell>
  );
  const message = (heading: string, body: ReactNode) =>
    shell(
      <div className="flex flex-col gap-4">
        {page === 'month' ? <BackLink href={MONTH_END_HREF} label={title} /> : null}
        <PageHeader title={heading} />
        {body}
      </div>,
    );
  const said = (key: 'no-access' | 'not-found') =>
    message(t(`month-end.${key}-title`), <p className="text-fg-muted">{t(`month-end.${key}`)}</p>);
  const holds = (key: string) => session.permissionKeys.includes(key);
  if (!holds(MONTH_END_VIEW_PERMISSION)) return said('no-access');
  const result = await serverGet<T>(path);
  if (result.kind === 'signed-out') redirect('/session-ended');
  if (result.kind === 'forbidden') return said('no-access');
  if (result.kind === 'not-found') return said('not-found');
  if (result.kind !== 'ok') {
    return message(
      title,
      <LoadError message={t('month-end.unavailable')} retryLabel={t('load.retry')} />,
    );
  }
  return shell(
    view(result.body, {
      zone: localZone(session.timezone, session.marketTimezone),
      keys: {
        create: holds(MONTH_END_CREATE_PERMISSION),
        download: holds(MONTH_END_DOWNLOAD_PERMISSION),
      },
      csrfToken: session.csrfToken,
    }),
  );
}
