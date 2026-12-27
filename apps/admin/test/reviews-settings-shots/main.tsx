import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ReviewsSettingsPanel } from '../../src/reviews-settings/reviews-settings-panel.tsx';
import { HISTORY_CODES } from '../../src/reviews-settings/types.ts';

// Scenarios: `manage` (all values in force, internal status), `stop` (emergency stop on),
// `read` (view key only).
const scenario = new URLSearchParams(window.location.search).get('s') ?? 'manage';
const VALUES: Readonly<Record<string, string>> = {
  'reviews-status': 'internal',
  'reviews-emergency-stop': scenario === 'stop' ? 'on' : 'off',
  'reviews-review-window-days': '60',
  'reviews-edit-window-days': '30',
  'reviews-title-max-length': '120',
  'reviews-body-max-length': '2000',
  'reviews-publish-mode': 'publish-clean',
  'reviews-repeated-char-run': '8',
  'reviews-repeated-word-share': '60',
  'reviews-daily-cap': '20',
  'reviews-reply-edit-window-days': '7',
  'reviews-reply-max-length': '2000',
  'reviews-check-markup': 'off',
  'reviews-title-mode': 'optional',
  'reviews-text-mode': 'required-low-stars',
  'reviews-title-min-length': '0',
  'reviews-body-min-length': '20',
  'reviews-team-group': '0190a000-0000-7000-8000-0000000000b1',
  'reviews-pickup-orders': 'off',
  'reviews-arrived-reason-temperature': 'off',
  'reviews-buyer-report-threshold': '2',
  'reviews-disputed-illness-check-hours': '48',
  'reviews-quick-tags-max': '3',
  'reviews-quick-tag-short-dated': 'off',
  'reviews-photos': 'on',
  'reviews-photos-max': '3',
};
const GROUPS = {
  items: [
    { groupId: '0190a000-0000-7000-8000-0000000000b1', name: 'Team', archived: false },
    { groupId: '0190a000-0000-7000-8000-0000000000b2', name: 'Wholesale buyers', archived: false },
  ],
};
const WORDS = {
  words: [
    ['en', 'rubbish'],
    ['en', 'scam'],
    ['en', 'total junk'],
    ['ar', 'كذاب'],
    ['fa', 'کلاهبردار'],
  ].map(([language, word], index) => ({
    id: `0190a000-0000-7000-8000-0000000000c${index}`,
    language,
    word,
    addedAt: '2026-12-05T21:00:00.000Z',
  })),
};
const ANSWER = {
  settings: HISTORY_CODES.map((code) => ({
    code,
    value: VALUES[code] ?? 'on',
    version: code === 'reviews-status' ? 2 : 0,
    updatedAt: null,
    review: { reviewed: true, risk: 'high' },
  })),
};
const HISTORY = {
  history: [
    {
      code: 'reviews-emergency-stop',
      version: 2,
      previousValue: 'on',
      value: 'off',
      changedAt: '2026-12-05T21:00:00.000Z',
      changedBy: 'Sara K.',
      note: 'Wave over, all fake reviews removed',
      current: true,
    },
    {
      code: 'reviews-emergency-stop',
      version: 1,
      previousValue: null,
      value: 'on',
      changedAt: '2026-12-05T18:30:00.000Z',
      changedBy: 'Sara K.',
      note: 'Fake review wave on one store',
      current: false,
    },
  ],
};
globalThis.fetch = (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return Promise.resolve(
    new Response(
      JSON.stringify(
        url.includes('history')
          ? HISTORY
          : url.includes('customers/admin/groups')
            ? GROUPS
            : url.includes('blocked-words')
              ? WORDS
              : ANSWER,
      ),
      {
        headers: { 'content-type': 'application/json' },
      },
    ),
  );
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <div className="mx-auto max-w-6xl p-4">
      <ReviewsSettingsPanel initial={ANSWER} canManage={scenario !== 'read'} csrfToken="tok" />
    </div>
  </NextIntlClientProvider>,
);
