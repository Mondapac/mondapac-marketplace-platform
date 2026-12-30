import { LoadError, SettingsPage } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import './shots.css';
import { LanguagePanel } from '../../src/languages/language-panel.tsx';
import { LanguagesPanel } from '../../src/languages/languages-panel.tsx';
import { PanelLanguagePanel } from '../../src/languages/panel-language-panel.tsx';
import {
  LANGUAGE_SURFACES,
  type FixedTextFlags,
  type LanguageGate,
  type LanguageSurfaces,
  type MarketLanguage,
  type PanelLanguageGate,
  type SurfaceState,
} from '../../src/languages/types.ts';

const english: MarketLanguage = {
  code: 'en',
  nativeName: 'English',
  englishName: 'English',
  direction: 'ltr',
  state: 'published',
  isDefault: true,
  version: 0,
  everPublished: true,
  addedAt: null,
  updatedAt: null,
};
const persian: MarketLanguage = {
  ...english,
  code: 'fa',
  nativeName: 'فارسی',
  englishName: 'Persian',
  direction: 'rtl',
  state: 'draft',
  isDefault: false,
  version: 2,
  everPublished: false,
  addedAt: '2026-12-06T01:00:00Z',
  updatedAt: '2026-12-06T01:00:00Z',
};
const arabic: MarketLanguage = {
  ...persian,
  code: 'ar',
  nativeName: 'العربية',
  englishName: 'Arabic',
  state: 'turned-off',
  everPublished: true,
};
const addable = [
  { code: 'ar', nativeName: 'العربية', englishName: 'Arabic', direction: 'rtl' as const },
];
const gate: LanguageGate = {
  language: 'fa',
  state: 'draft',
  version: 2,
  ready: false,
  checksLeft: 4,
  checks: [
    { id: 'site-text', done: false, required: true, progress: { done: 1512, total: 1728 } },
    { id: 'buyer-emails', done: true, required: true, progress: { done: 139, total: 139 } },
    { id: 'fixed-lists', done: false, required: true, progress: { done: 32, total: 50 } },
    { id: 'claim-words', done: true, required: true, progress: null },
    { id: 'legal-pages', done: false, required: true, progress: { done: 3, total: 4 } },
    { id: 'native-review', done: false, required: false, progress: null },
  ],
  fixedLists: [{ list: 'categories', total: 50, translated: 32 }],
  legalPages: [
    { page: 'terms', status: 'signed', versionNo: 3, publishedAt: '2026-11-20T01:00:00Z' },
    {
      page: 'privacy',
      status: 'english-changed',
      versionNo: 3,
      publishedAt: '2026-11-20T01:00:00Z',
    },
    { page: 'cookies', status: 'signed', versionNo: 3, publishedAt: '2026-11-20T01:00:00Z' },
    { page: 'seller-terms', status: 'signed', versionNo: 3, publishedAt: '2026-11-20T01:00:00Z' },
  ],
  legalSignOff: {
    id: '01990000-0000-7000-8000-000000000001',
    lawyerName: 'Sara Ahmadi',
    signedOn: '2026-12-01',
    createdAt: '2026-12-02T01:00:00Z',
    fileSize: 2048,
  },
  legalVersion: '0123456789ab',
  nativeReview: null,
};
const readyGate: LanguageGate = {
  ...gate,
  ready: true,
  checksLeft: 0,
  checks: gate.checks.map((check) => ({ ...check, done: check.required })),
};
const flags: FixedTextFlags = {
  lists: [
    { list: 'categories', translated: 206, flagged: 14, digest: 'aaaaaaaaaaaa' },
    { list: 'attributes', translated: 42, flagged: 0, digest: null },
    { list: 'attribute-values', translated: 1366, flagged: 1366, digest: 'bbbbbbbbbbbb' },
    { list: 'tags', translated: 0, flagged: 0, digest: null },
    { list: 'certificates', translated: 4, flagged: 4, digest: 'cccccccccccc' },
  ],
  texts: Array.from({ length: 14 }, (_, n) => ({
    list: 'categories' as const,
    ref: `category:fish-${n}`,
    name: n % 2 === 0 ? 'ماهی و غذاهای دریایی' : 'شیر تازه و لبنیات',
    original: n % 2 === 0 ? 'Fish and seafood' : 'Fresh milk and dairy',
  })),
};
const place = (over: Partial<SurfaceState>): Partial<SurfaceState> => over;
const row = (code: string, over: readonly Partial<SurfaceState>[]) => ({
  code,
  surfaces: LANGUAGE_SURFACES.map((surface, index) => ({
    surface,
    state: 'draft' as const,
    version: 1,
    everPublished: false,
    updatedAt: null,
    ready: false,
    checksLeft: 3,
    ...over[index],
  })),
});
const surfaces: LanguageSurfaces = {
  defaults: { site: 'en', panels: 'en' },
  languages: [
    row('fa', [
      place({ checksLeft: 4 }),
      place({ state: 'published', ready: true, checksLeft: 0 }),
      place({ ready: true, checksLeft: 0 }),
    ]),
    row('ar', [place({ state: 'turned-off', checksLeft: 1 }), place({}), place({ checksLeft: 2 })]),
  ],
};
const ME = '01990000-0000-7000-8000-0000000000a1';
const SARA = '01990000-0000-7000-8000-0000000000a2';
const OMID = '01990000-0000-7000-8000-0000000000a3';
const person = (accountId: string, name: string, email: string, role: string) => ({
  accountId,
  name,
  email,
  role,
  active: true,
});
const translators = {
  scopes: {
    scopes: [
      { accountId: SARA, languages: ['fa'], surfaces: ['site'] as const, version: 1 },
      { accountId: ME, languages: ['fa', 'ar'], surfaces: LANGUAGE_SURFACES, version: 2 },
    ],
  },
  people: [
    person(ME, 'Ada Admin', 'ada@example.test', 'Platform Administrator'),
    person(SARA, 'سارا احمدی', 'sara.ahmadi.translations@example.test', 'Translator'),
    person(OMID, 'omid@example.test', 'omid@example.test', 'Translator'),
  ],
  ownAccountId: ME,
};
const panelGate: PanelLanguageGate = {
  language: 'fa',
  surface: 'seller-panel',
  state: 'draft',
  version: 1,
  everPublished: false,
  pagesSeen: null,
  ready: false,
  checksLeft: 2,
  checks: [
    { id: 'panel-texts', done: false, progress: { done: 11_000, total: 12_345 } },
    { id: 'sensitive-texts', done: true, progress: { done: 420, total: 420 } },
    { id: 'pages-seen', done: false, progress: null },
  ],
};
const seenGate: PanelLanguageGate = {
  ...panelGate,
  ready: true,
  checksLeft: 0,
  pagesSeen: { at: '2026-12-25T01:00:00Z', byAccountId: ME },
  checks: panelGate.checks.map((check) => ({
    ...check,
    done: true,
    progress: check.progress && { done: check.progress.total, total: check.progress.total },
  })),
};
const q = new URLSearchParams(location.search);
const state = q.get('state') ?? 'list';
const buyers = q.get('buyers');
window.fetch = (input) =>
  (input instanceof Request ? input.url : input.toString()).includes('turn-off-impact')
    ? buyers === 'fail'
      ? Promise.resolve(new Response('{}', { status: 503 }))
      : Promise.resolve(new Response(JSON.stringify({ buyers: Number(buyers) }), { status: 200 }))
    : Promise.resolve(new Response('{}', { status: 200 }));
const published: MarketLanguage = { ...persian, state: 'published', everPublished: true };

const entries = [
  {
    id: 'h2',
    language: 'fa',
    version: 2,
    fromState: null,
    toState: 'draft' as const,
    reason: null,
    changedAt: '2026-12-06T01:00:00Z',
  },
];

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      {state === 'error' ? (
        <SettingsPage title={messages.languages.title}>
          <LoadError
            message={messages.languages.unavailable}
            retryLabel={messages.load.retry}
            className="flex flex-col items-start gap-3"
          />
        </SettingsPage>
      ) : state === 'page' ? (
        <LanguagePanel
          initial={persian}
          initialGate={gate}
          fixedTexts={flags}
          history={entries}
          csrfToken="tok"
          canManage
          canSignNative
        />
      ) : state === 'published' ? (
        <LanguagePanel
          initial={published}
          initialGate={{ ...readyGate, state: 'published' }}
          history={entries}
          csrfToken="tok"
          canManage
        />
      ) : state === 'panel' || state === 'panel-ready' ? (
        <PanelLanguagePanel
          language={persian}
          surface="seller-panel"
          initialGate={state === 'panel' ? panelGate : seenGate}
          history={[]}
          csrfToken="tok"
          canManage
          previewReady={state === 'panel-ready'}
        />
      ) : state === 'ready' ? (
        <LanguagePanel
          initial={persian}
          initialGate={readyGate}
          history={entries}
          csrfToken="tok"
          canManage
        />
      ) : (
        <LanguagesPanel
          initial={{
            defaultLanguage: 'en',
            languages: state === 'empty' ? [english] : [english, persian, arabic],
            addable,
          }}
          initialSurfaces={state === 'no-states' ? null : surfaces}
          translators={state === 'empty' ? null : translators}
          csrfToken="tok"
          canManage
        />
      )}
    </main>
  </NextIntlClientProvider>,
);
