import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { BusinessDetailsPanel } from '../../../../src/business-details/business-details-panel.tsx';
import {
  BUSINESS_DETAILS_MANAGE_PERMISSION,
  BUSINESS_DETAILS_PATH,
  BUSINESS_DETAILS_VIEW_PERMISSION,
  businessDetailsAnswerOf,
} from '../../../../src/business-details/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('business-details.title') };
}

/** Settings › General › Business details: the company's legal name, trading name, ABN and address. */
export default async function BusinessDetailsSettingsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('business-details.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="business-details" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(BUSINESS_DETAILS_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('business-details.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const read = await serverGet<unknown>(BUSINESS_DETAILS_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  const answer = read.kind === 'ok' ? businessDetailsAnswerOf(read.body) : null;
  if (answer === null) {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('business-details.load-failed')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <BusinessDetailsPanel
      initial={answer}
      canManage={permissionKeys.includes(BUSINESS_DETAILS_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
