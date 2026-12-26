import { platformLanguage } from '@mondapac/ui/languages';
import { Badge, Card, DataList, EmailText, LoadError, PageHeader } from '@mondapac/ui';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatInstant } from '../../../../src/catalog/format.ts';
import { offeredLanguages } from '../../../../src/i18n/panel-language.ts';
import { PasswordCard } from '../../../../src/profile/password-card.tsx';
import { ProfileEditor } from '../../../../src/profile/profile-editor.tsx';
import { SellerShell } from '../../../../src/server/seller-shell.tsx';
import { panelConfig } from '../../../../src/server/config.ts';
import { readSellerZone } from '../../../../src/server/seller-zone.ts';
import { requireSession } from '../../../../src/server/session.ts';

/** The IANA zone ids of this runtime, UTC first; read once on the server. */
const ZONES = ['UTC', ...Intl.supportedValuesOf('timeZone').filter((id) => id !== 'UTC')];

export async function generateMetadata() {
  const t = await getTranslations('profile');
  return { title: t('title') };
}

/** My profile: the signed-in user's own details, opened from the account menu. */
export default async function ProfilePage() {
  const gate = await requireSession();
  const t = await getTranslations();
  const locale = await getLocale();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('profile.unavailable')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const title = t('profile.title');
  const config = panelConfig();
  const [zone, languages] = await Promise.all([readSellerZone(), offeredLanguages()]);
  const status = session.secondFactorActive ? (
    <Badge tone="success">{t('profile.two-step-on')}</Badge>
  ) : (
    <Badge tone="attention">{t('profile.two-step-off')}</Badge>
  );
  return (
    <SellerShell session={session} activeId="account" title={title}>
      <PageHeader title={title} className="mb-4" />
      <Card title={t('profile.details')}>
        <DataList
          missing={t('profile.missing')}
          rows={[
            { label: t('profile.name'), value: session.displayName },
            { label: t('profile.email'), value: <EmailText address={session.email} /> },
            {
              label: t('profile.two-step'),
              value:
                session.sellerAccessState !== 'rejected' ? (
                  <span className="flex flex-wrap items-center gap-3">
                    {status}
                    <a className="font-medium text-link underline" href="/account/security">
                      {t('profile.manage-security')}
                    </a>
                  </span>
                ) : (
                  status
                ),
            },
            {
              label: t('profile.timezone'),
              value: session.timezone ?? t('profile.timezone-default-seller'),
            },
            {
              label: t('profile.language'),
              value:
                session.locale !== null && languages.includes(session.locale)
                  ? (platformLanguage(session.locale)?.nativeName ?? session.locale)
                  : t('profile.language-default'),
            },
            {
              label: t('profile.last-sign-in'),
              value:
                session.lastSignInAt === null ? (
                  <span className="text-fg-muted">{t('profile.last-sign-in-none')}</span>
                ) : (
                  <time dateTime={session.lastSignInAt}>
                    {formatInstant(session.lastSignInAt, locale, session.timezone ?? zone)}
                  </time>
                ),
            },
          ]}
        />
      </Card>
      <div className="mt-6 flex flex-col gap-6">
        <ProfileEditor
          name={session.displayName}
          timezone={session.timezone}
          locale={session.locale}
          zones={ZONES}
          languages={languages}
          csrfToken={session.csrfToken}
        />
        <PasswordCard
          codeRequired={session.secondFactorActive}
          csrfToken={session.csrfToken}
          passwordMin={config.passwordMinLength}
          passwordMax={config.passwordMaxLength}
        />
      </div>
    </SellerShell>
  );
}
