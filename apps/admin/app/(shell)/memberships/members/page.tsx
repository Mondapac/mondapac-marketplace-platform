import { LoadError, NoAccess, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { MembersList } from '../../../../src/memberships/members/members-list.tsx';
import { MEMBER_VIEW_PERMISSION } from '../../../../src/memberships/members/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { localZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('memberships.members');
  return { title: t('title') };
}

/** Memberships › Members: the buyers and sellers on a plan. */
export default async function MembersPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const title = t('memberships.members.title');
  const shell = (body: React.ReactNode) => (
    <AdminShell session={session} activeId="membership-members" title={t('nav.membership-members')}>
      {body}
    </AdminShell>
  );
  if (!session.permissionKeys.includes(MEMBER_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('memberships.members.permission-view'),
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
    <>
      <PageHeader title={title} className="mb-4" />
      <MembersList
        paging={paging}
        accountId={session.accountId}
        marketId={marketId}
        zone={localZone(session.timezone, session.marketTimezone)}
        permissionKeys={session.permissionKeys}
        csrfToken={session.csrfToken}
      />
    </>,
  );
}
