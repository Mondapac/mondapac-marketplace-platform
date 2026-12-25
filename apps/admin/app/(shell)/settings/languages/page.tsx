import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { LanguagesPanel } from '../../../../src/languages/languages-panel.tsx';
import { readTranslatorPeople } from '../../../../src/languages/read-translators.ts';
import {
  LANGUAGE_SURFACES_PATH,
  LANGUAGES_MANAGE_PERMISSION,
  LANGUAGES_PATH,
  LANGUAGES_VIEW_PERMISSION,
  TRANSLATOR_SCOPES_PATH,
  type LanguageSurfaces,
  type MarketLanguages,
  type TranslatorScopes,
} from '../../../../src/languages/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';

/** Lists the admin accounts, to name the translators (`GET identity/admin/team`). */
const PEOPLE_PERMISSION = 'identity.admin-account.view';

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
  const { accountId, permissionKeys, csrfToken } = gate.session;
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
  const canManage = permissionKeys.includes(LANGUAGES_MANAGE_PERMISSION);
  // Only the list itself has to load: without the states the table shows dashes and Try again, and
  // the Translators card says what is missing.
  const [read, surfaces, scopes, people] = await Promise.all([
    serverGet<MarketLanguages>(LANGUAGES_PATH),
    serverGet<LanguageSurfaces>(LANGUAGE_SURFACES_PATH),
    canManage ? serverGet<TranslatorScopes>(TRANSLATOR_SCOPES_PATH) : null,
    canManage && permissionKeys.includes(PEOPLE_PERMISSION) ? readTranslatorPeople(t) : null,
  ]);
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
  return shell(
    <LanguagesPanel
      initial={read.body}
      initialSurfaces={surfaces.kind === 'ok' ? surfaces.body : null}
      translators={
        scopes === null
          ? null
          : {
              scopes: scopes.kind === 'ok' ? scopes.body : null,
              people,
              ownAccountId: accountId,
            }
      }
      csrfToken={csrfToken}
      canManage={canManage}
    />,
  );
}
