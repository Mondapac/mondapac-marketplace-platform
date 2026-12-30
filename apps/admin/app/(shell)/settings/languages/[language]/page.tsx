import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { LanguagePanel } from '../../../../../src/languages/language-panel.tsx';
import { PanelLanguagePanel } from '../../../../../src/languages/panel-language-panel.tsx';
import {
  fixedTextsPath,
  gatePath,
  type FixedTextFlags,
  hasPanels,
  historyPath,
  LANGUAGES_MANAGE_PERMISSION,
  LANGUAGES_PATH,
  LANGUAGES_VIEW_PERMISSION,
  PANEL_SURFACES,
  panelGatePath,
  TRANSLATION_APPROVE_PERMISSION,
  type LanguageGate,
  type LanguageHistory,
  type MarketLanguages,
  type PanelLanguageGate,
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
  searchParams,
}: {
  readonly params: Promise<{ readonly language: string }>;
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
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
  const canManage = permissionKeys.includes(LANGUAGES_MANAGE_PERMISSION);
  // `?surface=` opens the language on one panel; anything else is the site.
  const asked = (await searchParams)['surface'];
  const panel = PANEL_SURFACES.find((surface) => surface === asked);
  if (panel !== undefined && hasPanels(found)) {
    const [history, gateRead] = await Promise.all([
      serverGet<LanguageHistory>(historyPath(language, panel)),
      serverGet<PanelLanguageGate>(panelGatePath(language, panel)),
    ]);
    if (history.kind === 'signed-out' || gateRead.kind === 'signed-out') redirect('/session-ended');
    return shell(
      <PanelLanguagePanel
        key={panel}
        language={found}
        surface={panel}
        initialGate={gateRead.kind === 'ok' ? gateRead.body : null}
        history={history.kind === 'ok' ? history.body.entries : null}
        csrfToken={csrfToken}
        canManage={canManage}
      />,
    );
  }
  // The default language has no history rows: nothing to read for it.
  let entries: LanguageHistory['entries'] = [];
  // The publish gate (phase 10); a failed read leaves Publish off and says so on the page.
  let languageGate: LanguageGate | null = null;
  let fixedTexts: FixedTextFlags | null = null;
  if (!found.isDefault) {
    const [history, gateRead, textsRead] = await Promise.all([
      serverGet<LanguageHistory>(historyPath(language, 'site')),
      serverGet<LanguageGate>(gatePath(language)),
      serverGet<FixedTextFlags>(fixedTextsPath(language)),
    ]);
    if (history.kind === 'signed-out' || gateRead.kind === 'signed-out') redirect('/session-ended');
    if (history.kind === 'ok') entries = history.body.entries;
    if (gateRead.kind === 'ok') languageGate = gateRead.body;
    if (textsRead.kind === 'ok') fixedTexts = textsRead.body;
  }
  return shell(
    <LanguagePanel
      key={found.version}
      initial={found}
      initialGate={languageGate}
      fixedTexts={fixedTexts}
      history={entries}
      csrfToken={csrfToken}
      canManage={canManage}
      canSignNative={permissionKeys.includes(TRANSLATION_APPROVE_PERMISSION)}
    />,
  );
}
