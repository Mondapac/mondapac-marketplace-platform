import { LoadError, NoAccess, PageHeader } from '@mondapac/ui';
import { headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import { EmailsView } from '../../../../src/mail-texts/emails-view.tsx';
import { EMAIL_TEXTS_VIEW } from '../../../../src/mail-texts/types.ts';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';
import { localZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('emails');
  return { title: t('title') };
}

/** Settings › Messages › Emails: every email the platform sends (email texts plan PR 1.6). */
export default async function EmailsRoute() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('emails.title');
  const { permissionKeys, csrfToken, accountId, email, timezone, marketTimezone } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="emails" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(EMAIL_TEXTS_VIEW)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('emails.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  // List paging (settings): page numbers only when the Market says so.
  const mode = await serverGet<{ readonly listPaging: string }>('settings/admin/list-paging');
  return shell(
    <>
      <PageHeader title={title} className="mb-4" />
      <EmailsView
        permissionKeys={permissionKeys}
        csrfToken={csrfToken}
        address={email}
        paging={mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next'}
        accountId={accountId}
        marketId={panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? ''}
        zone={localZone(timezone, marketTimezone)}
      />
    </>,
  );
}
