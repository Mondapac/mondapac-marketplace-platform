import { LoadError, PageHeader } from '@mondapac/ui';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ContentNoAccess } from '../../../../src/content/content-no-access.tsx';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { localZone } from '../../../../src/shared/format.ts';
import {
  LANGUAGE_COOKIE,
  TRANSLATION_EDIT_PERMISSION,
  TRANSLATION_LANGUAGES_PATH,
  type TranslationLanguage,
} from '../../../../src/translations/types.ts';
import { TranslationsView } from '../../../../src/translations/translations-view.tsx';

export async function generateMetadata() {
  const t = await getTranslations('translations');
  return { title: t('title') };
}

export default async function TranslationsPage({
  searchParams,
}: {
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken, accountId, timezone, marketTimezone } = gate.session;
  if (!permissionKeys.includes(TRANSLATION_EDIT_PERMISSION)) {
    return <ContentNoAccess session={gate.session} activeId="translations" />;
  }
  const title = t('translations.title');
  // The languages a translator can work on: the Market's added languages except its default.
  const read = await serverGet<{ readonly languages: readonly TranslationLanguage[] }>(
    TRANSLATION_LANGUAGES_PATH,
  );
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind !== 'ok') {
    return (
      <AdminShell session={gate.session} activeId="translations" title={title}>
        <PageHeader title={title} className="mb-4" />
        <LoadError message={t('translations.unavailable')} retryLabel={t('load.retry')} />
      </AdminShell>
    );
  }
  const [first, ...others] = read.body.languages;
  if (first === undefined) {
    return (
      <AdminShell session={gate.session} activeId="translations" title={title}>
        <PageHeader title={title} className="mb-4" />
        <p className="text-fg-muted">{t('translations.none')}</p>
        <p className="mt-4">
          <a className="font-medium text-link underline" href="/settings/languages">
            {t('translations.none-action')}
          </a>
        </p>
      </AdminShell>
    );
  }
  const languages: readonly [TranslationLanguage, ...TranslationLanguage[]] = [first, ...others];
  // The language of the address, else the one this admin used last (a cookie), else the first.
  const asked = (await searchParams)['language'];
  const remembered = (await cookies()).get(LANGUAGE_COOKIE)?.value;
  const known = (code: unknown) => languages.find((language) => language.code === code)?.code;
  const initial = known(Array.isArray(asked) ? asked[0] : asked) ?? known(remembered) ?? first.code;
  // List paging (settings): page numbers only when the Market says so; unreadable means Previous and next.
  const mode = await serverGet<{ readonly listPaging: string }>('settings/admin/list-paging');
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  return (
    <AdminShell session={gate.session} activeId="translations" title={title}>
      <PageHeader title={title} className="mb-4" />
      <TranslationsView
        languages={languages}
        initialLanguage={initial}
        permissionKeys={permissionKeys}
        csrfToken={csrfToken}
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        zone={localZone(timezone, marketTimezone)}
      />
    </AdminShell>
  );
}
