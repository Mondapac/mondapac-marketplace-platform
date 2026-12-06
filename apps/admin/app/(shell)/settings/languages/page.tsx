import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { LanguagesPanel } from '../../../../src/languages/languages-panel.tsx';
import {
  COVERAGE_PATH,
  LANGUAGES_MANAGE_PERMISSION,
  LANGUAGES_PATH,
  LANGUAGES_VIEW_PERMISSION,
  type MarketLanguages,
  type TranslationCoverage,
} from '../../../../src/languages/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('languages.title') };
}

export default async function LanguagesPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('languages.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="languages" title={title}>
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
  // A failed coverage read only leaves dashes in the Coverage column.
  const coverage = await serverGet<TranslationCoverage>(COVERAGE_PATH);
  return shell(
    <LanguagesPanel
      initial={read.body}
      initialCoverage={coverage.kind === 'ok' ? coverage.body : null}
      csrfToken={csrfToken}
      canManage={permissionKeys.includes(LANGUAGES_MANAGE_PERMISSION)}
    />,
  );
}
