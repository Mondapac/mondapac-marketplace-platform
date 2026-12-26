import { LoadError, NoAccess, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { PointsMembersList } from '../../../../src/points-program/members/members-list.tsx';
import { POINTS_MEMBER_VIEW } from '../../../../src/points-program/members/types.ts';
import { PointsSections } from '../../../../src/points-program/points-sections.tsx';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { localZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('points-program.members');
  return { title: t('title') };
}

/** Marketing › Points program › Members. */
export default async function PointsMembersPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const title = t('points-program.members.title');
  const shell = (body: React.ReactNode) => (
    <AdminShell session={session} activeId="points-program" title={title}>
      {body}
    </AdminShell>
  );
  if (!session.permissionKeys.includes(POINTS_MEMBER_VIEW)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('points-program.members.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  // Page numbers only when the Market says so; Previous and next works for any number of rows.
  const mode = await serverGet<{ readonly listPaging: string }>('settings/admin/list-paging');
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  return shell(
    <div className="flex flex-col gap-4">
      <PageHeader title={t('points-program.title')} />
      <PointsSections active="members" permissionKeys={session.permissionKeys} />
      <PointsMembersList
        paging={paging}
        accountId={session.accountId}
        marketId={marketId}
        zone={localZone(session.timezone, session.marketTimezone)}
        permissionKeys={session.permissionKeys}
        csrfToken={session.csrfToken}
      />
    </div>,
  );
}
