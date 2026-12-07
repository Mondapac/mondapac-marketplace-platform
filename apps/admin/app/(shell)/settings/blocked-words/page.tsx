import { LoadError, NoAccess, PageHeader } from '@mondapac/ui';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import {
  BLOCKED_WORDS_CATEGORIES_PATH,
  CONTENT_VIEW_PERMISSION,
  LANGUAGE_COOKIE,
  languageOf,
  type BlockedWordCategory,
  type BlockedWordLanguage,
} from '../../../../src/blocked-words/types.ts';
import { BlockedWordsView } from '../../../../src/blocked-words/blocked-words-view.tsx';
import type { MarketLanguages } from '../../../../src/languages/types.ts';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';
import { localZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('blocked-words');
  return { title: t('title') };
}

/**
 * Settings › Catalogue › Blocked words: the one list of words the platform refuses or holds, by
 * language and category (unified blocked words, build phase 3).
 */
export default async function BlockedWordsRoute({
  searchParams,
}: {
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('blocked-words.title');
  const { permissionKeys, csrfToken, accountId, timezone, marketTimezone } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="blocked-words" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(CONTENT_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('blocked-words.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const categories = await serverGet<{ readonly categories: readonly BlockedWordCategory[] }>(
    BLOCKED_WORDS_CATEGORIES_PATH,
  );
  if (categories.kind === 'signed-out') redirect('/session-ended');
  if (categories.kind !== 'ok') {
    return shell(
      <>
        <PageHeader title={title} className="mb-4" />
        <LoadError message={t('blocked-words.load-failed')} retryLabel={t('load.retry')} />
      </>,
    );
  }
  // The Market's languages when this admin may read them; English always (the base list).
  const market = await serverGet<MarketLanguages>('languages/admin/languages');
  const found: BlockedWordLanguage[] = [];
  if (market.kind === 'ok') {
    for (const each of market.body.languages) {
      found.push(languageOf(each.code, each.englishName ?? undefined));
    }
  }
  if (!found.some((each) => each.code === 'en')) found.unshift(languageOf('en', 'English'));
  // The language of the address, else the one this admin used last (a cookie), else English.
  const asked = (await searchParams)['language'];
  const remembered = (await cookies()).get(LANGUAGE_COOKIE)?.value;
  const known = (code: unknown) => found.find((language) => language.code === code)?.code;
  const initial = known(Array.isArray(asked) ? asked[0] : asked) ?? known(remembered) ?? 'en';
  // List paging (settings): page numbers only when the Market says so.
  const mode = await serverGet<{ readonly listPaging: string }>('settings/admin/list-paging');
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  return shell(
    <>
      <PageHeader title={title} className="mb-4" />
      <BlockedWordsView
        languages={found}
        initialLanguage={initial}
        initialCategories={categories.body.categories}
        permissionKeys={permissionKeys}
        csrfToken={csrfToken}
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        zone={localZone(timezone, marketTimezone)}
      />
    </>,
  );
}
