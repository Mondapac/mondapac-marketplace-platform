import { LinkButton, LoadError, PageHeader } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import {
  AUTOMATIC_EMAILS_MANAGE,
  AUTOMATIC_EMAILS_PATH,
  AUTOMATIC_EMAILS_VIEW,
  type AutomaticEmails,
} from '../../../src/marketing/automatic-emails-types.ts';
import { EMAIL_TEXTS_VIEW, EMAILS_HREF } from '../../../src/mail-texts/types.ts';
import { AutomaticEmailsView } from '../../../src/marketing/automatic-emails.tsx';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations('automatic-emails');
  return { title: t('title') };
}

/** Marketing › Automatic emails: the emails that go to customers by themselves. */
export default async function AutomaticEmailsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken } = gate.session;
  const title = t('automatic-emails.title');
  const shell = (content: React.ReactNode) => (
    <AdminShell session={gate.session} activeId="automatic-emails" title={title}>
      <PageHeader
        title={title}
        className="mb-4"
        actions={
          permissionKeys.includes(EMAIL_TEXTS_VIEW) ? (
            <LinkButton variant="secondary" href={EMAILS_HREF}>
              {t('automatic-emails.texts')}
            </LinkButton>
          ) : undefined
        }
      />
      {content}
    </AdminShell>
  );
  const denied = <p className="text-fg-muted">{t('automatic-emails.no-access')}</p>;
  if (!permissionKeys.includes(AUTOMATIC_EMAILS_VIEW)) return shell(denied);
  const read = await serverGet<AutomaticEmails>(AUTOMATIC_EMAILS_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind === 'forbidden') return shell(denied);
  if (read.kind !== 'ok') {
    return shell(
      <LoadError message={t('automatic-emails.unavailable')} retryLabel={t('load.retry')} />,
    );
  }
  return shell(
    <AutomaticEmailsView
      initial={read.body}
      manager={permissionKeys.includes(AUTOMATIC_EMAILS_MANAGE)}
      csrfToken={csrfToken}
    />,
  );
}
