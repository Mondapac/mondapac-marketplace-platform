import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { LanguagePanel } from '../../../../../src/languages/language-panel.tsx';
import {
  LANGUAGES_MANAGE_PERMISSION,
  LANGUAGES_PATH,
  LANGUAGES_VIEW_PERMISSION,
  languagePath,
  type LanguageHistory,
  type MarketLanguages,
} from '../../../../../src/languages/types.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { SettingsShell } from '../../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('languages.title') };
}

export default async function LanguagePage({
  params,
}: {
  readonly params: Promise<{ readonly language: string }>;
}) {
  const { language } = await params;
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('languages.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="languages" title={title} nested>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(LANGUAGES_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('languages.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const read = await serverGet<MarketLanguages>(LANGUAGES_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind !== 'ok') {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('languages.unavailable')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  // A language the Market has not added (or a code the registry does not know) is not found.
  const found = read.body.languages.find((candidate) => candidate.code === language);
  if (found === undefined) notFound();
  // The default language has no history rows: nothing to read for it.
  let entries: LanguageHistory['entries'] = [];
  if (!found.isDefault) {
    const history = await serverGet<LanguageHistory>(`${languagePath(language)}/history`);
    if (history.kind === 'signed-out') redirect('/session-ended');
    if (history.kind === 'ok') entries = history.body.entries;
  }
  return shell(
    <LanguagePanel
      key={found.version}
      initial={found}
      history={entries}
      csrfToken={csrfToken}
      canManage={permissionKeys.includes(LANGUAGES_MANAGE_PERMISSION)}
    />,
  );
}
