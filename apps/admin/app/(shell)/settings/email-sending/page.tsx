import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import {
  CONNECTIONS_MANAGE_PERMISSION,
  CONNECTIONS_VIEW_PERMISSION,
} from '../../../../src/connections/types.ts';
import { EmailSendingPanel } from '../../../../src/email-sending/email-sending-panel.tsx';
import {
  EMAIL_SENDING_PATH,
  emailSendingOf,
  MAIL_BLOCK_PERMISSION,
} from '../../../../src/email-sending/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations('email-sending');
  return { title: t('title') };
}

/** Settings › Integrations › Email sending: whether email goes out through Amazon SES. */
export default async function EmailSendingPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('email-sending.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="email-sending" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(CONNECTIONS_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('email-sending.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const read = await serverGet<unknown>(EMAIL_SENDING_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  const answer = read.kind === 'ok' ? emailSendingOf(read.body) : null;
  if (answer === null) {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('email-sending.load-failed')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <EmailSendingPanel
      initial={answer}
      canManage={permissionKeys.includes(CONNECTIONS_MANAGE_PERMISSION)}
      canRelease={permissionKeys.includes(MAIL_BLOCK_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
