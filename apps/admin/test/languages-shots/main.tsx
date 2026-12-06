import { LoadError, SettingsPage } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import './shots.css';
import { LanguagePanel } from '../../src/languages/language-panel.tsx';
import { LanguagesPanel } from '../../src/languages/languages-panel.tsx';
import type { MarketLanguage } from '../../src/languages/types.ts';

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
const q = new URLSearchParams(location.search);
const state = q.get('state') ?? 'list';
window.fetch = () => Promise.resolve(new Response('{}', { status: 200 }));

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
        <LanguagePanel initial={persian} history={entries} csrfToken="tok" canManage />
      ) : (
        <LanguagesPanel
          initial={{
            defaultLanguage: 'en',
            languages: state === 'empty' ? [english] : [english, persian, arabic],
            addable,
          }}
          csrfToken="tok"
          canManage
        />
      )}
    </main>
  </NextIntlClientProvider>,
);
