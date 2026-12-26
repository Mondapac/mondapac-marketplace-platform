import { LoadError, NoAccess } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { notFound, redirect } from 'next/navigation';
import { LIST_PERMISSION as CUSTOMERS_VIEW } from '../../../../../src/customers/list-types.ts';
import { ORDERS_VIEW } from '../../../../../src/customers/page-types.ts';
import { PointsMemberPage } from '../../../../../src/points-program/members/member-view.tsx';
import {
  POINTS_MEMBERS_HREF,
  POINTS_MEMBER_VIEW,
  pointsMemberPath,
  type PointsMemberView,
} from '../../../../../src/points-program/members/types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { localZone } from '../../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('points-program.members.member');
  return { title: t('title') };
}

/** One member of the points program with its ledger; `?correct=1` opens the correction. */
export default async function PointsMemberRoute({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly accountId: string }>;
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const title = t('points-program.members.member.title');
  const shell = (body: React.ReactNode) => (
    <AdminShell session={session} activeId="points-program" title={title}>
      {body}
    </AdminShell>
  );
  const denied = (
    <NoAccess
      title={t('settings.no-access-title')}
      body={t('settings.no-access-needs', {
        page: title,
        permission: t('points-program.members.permission-view'),
      })}
      backHref="/"
      backLabel={t('settings.back-home')}
    />
  );
  const keys = new Set(session.permissionKeys);
  if (!keys.has(POINTS_MEMBER_VIEW)) return shell(denied);
  const { accountId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(accountId)) notFound();
  const member = await serverGet<PointsMemberView>(pointsMemberPath(accountId));
  if (member.kind === 'signed-out') redirect('/session-ended');
  if (member.kind === 'forbidden') return shell(denied);
  if (member.kind === 'not-found') {
    return shell(
      <NoAccess
        title={t('points-program.members.member.missing')}
        body={t('points-program.members.member.missing-help')}
        backHref={POINTS_MEMBERS_HREF}
        backLabel={t('points-program.members.member.back')}
      />,
    );
  }
  if (member.kind !== 'ok') {
    return shell(
      <LoadError message={t('points-program.members.failed')} retryLabel={t('load.retry')} />,
    );
  }
  return shell(
    <PointsMemberPage
      initial={member.body}
      correcting={(await searchParams)['correct'] === '1'}
      mayOpen={{ customer: keys.has(CUSTOMERS_VIEW), order: keys.has(ORDERS_VIEW) }}
      zone={localZone(session.timezone, session.marketTimezone)}
      csrfToken={session.csrfToken}
    />,
  );
}
