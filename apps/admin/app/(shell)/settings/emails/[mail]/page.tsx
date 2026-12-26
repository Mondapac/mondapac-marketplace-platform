import { LoadError, NoAccess, PageHeader } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { EmailTextPage } from '../../../../../src/mail-texts/email-text-page.tsx';
import { emailTextPath, type EmailText } from '../../../../../src/mail-texts/text-types.ts';
import { EMAIL_TEXTS_VIEW } from '../../../../../src/mail-texts/types.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { SettingsShell } from '../../../../../src/server/settings-shell.tsx';
import { localZone } from '../../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('emails');
  return { title: t('title') };
}

/** Settings › Messages › Emails › one email: its text and its preview (email texts plan PR 1.7). */
export default async function EmailTextRoute({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly mail: string }>;
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}) {
  const { mail } = await params;
  const { state } = await searchParams;
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('emails.title');
  const { permissionKeys, csrfToken, email, timezone, marketTimezone } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="emails" title={title} nested>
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
  // The name of an email holds letters, digits, dots and hyphens; anything else names none.
  if (!/^[a-z0-9.-]{1,100}$/u.test(mail) || Array.isArray(state)) notFound();
  const read = await serverGet<EmailText>(emailTextPath(mail, state ?? null));
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind === 'not-found') notFound();
  if (read.kind !== 'ok') {
    return shell(
      <>
        <PageHeader title={title} className="mb-4" />
        <LoadError
          title={t('settings.load-error.title', { page: title })}
          message={t('settings.load-error.body')}
          retryLabel={t('load.retry')}
          className="w-full"
        />
      </>,
    );
  }
  return shell(
    <EmailTextPage
      initial={read.body}
      permissionKeys={permissionKeys}
      csrfToken={csrfToken}
      address={email}
      zone={localZone(timezone, marketTimezone)}
    />,
  );
}
