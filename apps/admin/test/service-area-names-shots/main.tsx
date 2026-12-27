import { LoadError, SettingsPage } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import './shots.css';
import { ServiceAreaNamesPanel } from '../../src/service-area-names/service-area-names-panel.tsx';

const name = (n: string, edited = false, configuredName: string | null = n) => ({
  name: n,
  configuredName,
  edited,
});
const area = (
  code: string,
  region: string | null,
  names: Record<string, ReturnType<typeof name>>,
  actions = ['edit-names'],
) => ({
  code,
  region,
  sellerOnboardingEnabled: true,
  deliveryEnabled: true,
  actions,
  names,
});
const q = new URLSearchParams(location.search);
const state = q.get('state') ?? 'list';
const areas =
  state === 'empty'
    ? []
    : [
        area('brisbane', 'QLD', {
          en: name('Greater Brisbane'),
          fa: name('برزبین بزرگ', true, null),
          ar: name('بريزبين الكبرى'),
        }),
        area('gold-coast', 'QLD', {
          en: name('Gold Coast'),
          fa: name('گلد کوست'),
          ar: name('غولد كوست'),
        }),
        area(
          'sunshine-coast',
          'QLD',
          {
            en: name('Sunshine Coast', true, 'Sunshine Coast Region'),
            fa: name('ساحل آفتابی'),
            ar: name('ساحل الشمس'),
          },
          [],
        ),
      ];
const switchRow = (
  code: string,
  postcodes: string[],
  postcodeCount: number,
  sellerCount: number,
  deliveryEnabled = true,
  waitingCount = 0,
) => ({
  code,
  region: 'QLD',
  sellerOnboardingEnabled: true,
  deliveryEnabled,
  version: 1,
  postcodes,
  postcodeCount,
  sellerCount,
  waitingCount,
});
const switches =
  state === 'no-switches'
    ? null
    : {
        canManage: state !== 'viewer',
        areas: [
          switchRow('brisbane', ['4000-4179', '4205-4207', '4300-4306', '4500-4521'], 214, 12),
          switchRow('gold-coast', ['4207-4230'], 24, 3),
          {
            ...switchRow('sunshine-coast', ['4550-4575'], 26, 0, false, 14),
            sellerOnboardingEnabled: false,
          },
        ],
        waitingOutside: {
          count: 23,
          postcodes: [
            { postcode: '4350', count: 11 },
            { postcode: '2000', count: 8 },
            { postcode: '3000', count: 4 },
          ],
        },
      };
const history = {
  entries: [
    {
      code: 'sunshine-coast',
      version: 2,
      change: 'switched',
      before: { switch: 'delivery', on: true },
      after: { switch: 'delivery', on: false },
      changedAt: '2026-12-19T01:00:00Z',
      changedBy: 'Sara Admin',
      bySystem: false,
      note: null,
    },
    ...['brisbane', 'gold-coast', 'sunshine-coast'].map((code) => ({
      code,
      version: 1,
      change: 'seeded',
      before: null,
      after: {},
      changedAt: '2026-12-19T00:10:00Z',
      changedBy: null,
      bySystem: true,
      note: null,
    })),
  ],
};
window.fetch = (input: string | URL | Request) =>
  Promise.resolve(
    new Response(
      JSON.stringify(
        (input instanceof Request ? input.url : input.toString()).includes('/history')
          ? history
          : {},
      ),
      {
        status: 200,
        headers: { 'content-type': 'application/json' },
      },
    ),
  );

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      {state === 'error' ? (
        <SettingsPage title={messages.serviceAreas.title}>
          <LoadError
            message={messages.serviceAreas.unavailable}
            retryLabel={messages.load.retry}
            className="flex flex-col items-start gap-3"
          />
        </SettingsPage>
      ) : (
        <ServiceAreaNamesPanel
          initial={{ defaultLanguage: 'en', languages: ['en', 'fa', 'ar'], areas }}
          switches={switches}
          csrfToken="tok"
        />
      )}
    </main>
  </NextIntlClientProvider>,
);
