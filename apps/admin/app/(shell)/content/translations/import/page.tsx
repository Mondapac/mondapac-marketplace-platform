import { LoadError, PageHeader } from '@mondapac/ui';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ContentNoAccess } from '../../../../../src/content/content-no-access.tsx';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { UploadTranslatorFile } from '../../../../../src/translations/file/upload-file.tsx';
import {
  LANGUAGE_COOKIE,
  languageToOpen,
  TRANSLATION_EDIT_PERMISSION,
  TRANSLATION_LANGUAGES_PATH,
  TRANSLATIONS_HREF,
  type TranslationLanguage,
} from '../../../../../src/translations/types.ts';

export async function generateMetadata() {
  const t = await getTranslations('translations.file');
  return { title: t('title') };
}

/** Content › Translations › Upload a translator file, for the language of the address. */
export default async function TranslatorFilePage({
  searchParams,
}: {
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken } = gate.session;
  if (!permissionKeys.includes(TRANSLATION_EDIT_PERMISSION)) {
    return <ContentNoAccess session={gate.session} activeId="translations" />;
  }
  const read = await serverGet<{ readonly languages: readonly TranslationLanguage[] }>(
    TRANSLATION_LANGUAGES_PATH,
  );
  if (read.kind === 'signed-out') redirect('/session-ended');
  // No language to upload for: the Translations page says so and shows the way.
  if (read.kind === 'ok' && read.body.languages.length === 0) redirect(TRANSLATIONS_HREF);
  const title = t('translations.file.title');
  const [first, ...others] = read.kind === 'ok' ? read.body.languages : [];
  return (
    <AdminShell session={gate.session} activeId="translations" title={title}>
      <PageHeader title={title} className="mb-4" />
      {first === undefined ? (
        <LoadError message={t('translations.unavailable')} retryLabel={t('load.retry')} />
      ) : (
        <UploadTranslatorFile
          language={languageToOpen(
            [first, ...others],
            (await searchParams)['language'],
            (await cookies()).get(LANGUAGE_COOKIE)?.value,
          )}
          csrfToken={csrfToken}
        />
      )}
    </AdminShell>
  );
}
