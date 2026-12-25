import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import palettes from '../appearance-shots/palettes.json';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { AccountDeletionSettingsPanel } from '../../src/account-deletion/settings-panel.tsx';
import { AppearancePanel } from '../../src/appearance/appearance-panel.tsx';
import type { LogoAnswer } from '../../src/appearance/types.ts';
import type { LookAnswer, PaletteColors, PaletteRow } from '../../src/appearance/look-types.ts';
import { DeliverySettingsPanel } from '../../src/delivery-settings/delivery-settings-panel.tsx';
import { OrderAcceptancePanel } from '../../src/order-acceptance/order-acceptance-panel.tsx';
import { PromotionsSettingsPanel } from '../../src/promotions-settings/promotions-settings-panel.tsx';
import { ReviewsSettingsPanel } from '../../src/reviews-settings/reviews-settings-panel.tsx';
import { HISTORY_CODES } from '../../src/reviews-settings/types.ts';
import { AssistantSettingsPanel } from '../../src/settings/assistant-settings-panel.tsx';
import { SellerAssistantSettingsPanel } from '../../src/settings/seller-assistant-settings-panel.tsx';
import { SocialMediaPanel } from '../../src/social-media/social-media-panel.tsx';
import { CODES as SOCIAL_CODES } from '../../src/social-media/types.ts';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';

const page = new URLSearchParams(window.location.search).get('p') ?? 'reviews';
const row = (code: string, value: string, version = 0) => ({
  code,
  value,
  version,
  updatedAt: null,
  review: { reviewed: false, risk: 'low' },
});
const A = '0190a000-0000-7000-8000-00000000000a';
const B = '0190b000-0000-7000-8000-00000000000b';

const ANSWERS: Readonly<Record<string, unknown>> = {
  'promotions/admin/first-order': {
    source: 'stored',
    currency: 'AUD',
    settings: {
      enabled: true,
      kind: 'FIXED',
      percentBps: null,
      amountMinor: '800',
      capMinor: null,
      minSpendMinor: '3000',
      monthlyBudgetMinor: '100000',
    },
  },
  'promotions/admin/free-shipping': {
    currency: 'AUD',
    defaultThresholdMinor: '6000',
    zones: [],
  },
  'promotions/admin/free-shipping-mode': {
    currency: 'AUD',
    mode: 'WHOLE_CART',
    sellerDefaultMinor: '4000',
    source: 'config',
    sellers: [],
  },
  'sellers/admin/list': {
    items: [
      { sellerId: A, storeName: 'Paddington Bakehouse' },
      { sellerId: B, storeName: 'Mt Gravatt Fresh Produce' },
    ],
    next: null,
  },
};
const VALUES: Readonly<Record<string, string>> = {
  'reviews-status': 'internal',
  'reviews-emergency-stop': 'off',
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
const REVIEWS = {
  settings: HISTORY_CODES.map((code) => ({
    code,
    value: VALUES[code] ?? 'on',
    version: code === 'reviews-status' ? 2 : 0,
    updatedAt: null,
    review: { reviewed: true, risk: 'high' },
  })),
};
const LOGO: LogoAnswer = {
  version: 3,
  main: null,
  mark: null,
  footer: null,
  footerEnabled: true,
  altText: 'Mondapac halal marketplace',
};
const BUILT_IN: PaletteRow[] = (
  palettes as { code: string; name: string; colors: PaletteColors }[]
).map((p) => ({ ...p, builtIn: true, archived: false, buyerChoosable: p.code !== 'D' }));
const LOOK: LookAnswer = {
  version: 2,
  defaultPalette: 'B',
  buyerChoice: true,
  palettes: BUILT_IN,
  corners: 'round',
  textSize: 'standard',
  radii: { card: 10, tile: 20, hero: 24 },
  fonts: { enHeading: 'default', enBody: 'default', fa: 'default', ar: 'default' },
  fontChoices: {
    enHeading: ['default', 'figtree', 'inter', 'dm-sans', 'lora'],
    enBody: ['default', 'inter', 'dm-sans', 'source-sans-3'],
    fa: ['default', 'noto-sans-arabic', 'plex-arabic'],
    ar: ['default', 'vazirmatn', 'plex-arabic', 'cairo', 'noto-naskh'],
  },
  languagePicker: true,
  pickerLanguages: ['fa'],
  siteLanguages: ['en', 'fa', 'ar'],
};
globalThis.fetch = (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const path = new URL(url, 'http://x').pathname.replace(/^\/api\//, '');
  const body = path.includes('history')
    ? { history: [] }
    : path.includes('customers/admin/groups')
      ? GROUPS
      : path.includes('blocked-words')
        ? { words: [] }
        : (ANSWERS[path] ?? {});
  return Promise.resolve(
    new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }),
  );
};

const panel = () => {
  switch (page) {
    case 'assistant':
      return (
        <AssistantSettingsPanel
          canManage
          csrfToken="tok"
          initial={{
            version: 0,
            settings: {
              enabled: false,
              audience: 'internal',
              audiencePercent: null,
              scope: 'read-only',
              users: 'guests-and-customers',
              guestMessageLimit: 20,
              customerMessageLimit: 40,
              retention: '30-days',
              replyLanguage: 'buyer',
              supportHandoff: 'email-link',
              basketProposals: false,
              dietBasket: false,
              economicBasket: false,
              listPhotos: false,
              guestPhotoLimit: 2,
              customerPhotoLimit: 5,
              deliveryAreaCheck: false,
              reviewSummaries: false,
              offersList: false,
              orderStatus: false,
              welcomeText: null,
            },
            apiKey: 'not-set',
            spend: { todayMicroUsd: 0, monthMicroUsd: 0, conversationsToday: 0, lastAutoOff: null },
            unavailableOptions: { scope: [], supportHandoff: ['in-panel-form'] },
          }}
        />
      );
    case 'seller-assistant':
      return (
        <SellerAssistantSettingsPanel
          canManage
          csrfToken="tok"
          initial={{
            version: 3,
            settings: {
              enabled: true,
              userMessagesPer10Minutes: 10,
              sellerFilesPerHour: 10,
              liveChangeSetsPerSeller: 20,
              maxRowsPerFile: 2000,
              features: ['price-list', 'bulk-edit', 'today'],
              retention: '30-days',
            },
            lastChanged: {
              at: '2026-12-07T09:00:00.000Z',
              byDisplayName: 'Sara K.',
              byKind: 'member',
            },
          }}
        />
      );
    case 'promotions':
      return (
        <PromotionsSettingsPanel
          initial={{ status: 'active', updatedAt: '2026-12-01T02:00:00.000Z' }}
          canManageSwitch
          canManagePromotions
          canFindSellers
          csrfToken="tok"
        />
      );
    case 'promotions-off':
      return (
        <PromotionsSettingsPanel
          initial={{ status: 'off', updatedAt: null }}
          canManageSwitch
          canManagePromotions
          canFindSellers
          csrfToken="tok"
        />
      );
    case 'delivery':
      return (
        <DeliverySettingsPanel
          canManage
          csrfToken="tok"
          initial={{
            enabled: { pickup: true, instant: true, same_day: true, scheduled: true },
            sameDayCutoff: '12:00',
            scheduledDaysAhead: 7,
            scheduledWindowMinutes: 120,
            margin: { kind: 'none' },
            roundingStepMinor: 1,
            version: 0,
            currency: 'AUD',
            marketZone: 'Australia/Brisbane',
            roundingSteps: [1, 5, 10, 50, 100],
          }}
        />
      );
    case 'social':
      return (
        <SocialMediaPanel
          canManage
          csrfToken="tok"
          initial={{
            settings: SOCIAL_CODES.map((code) =>
              row(code, code.endsWith('-enabled') ? 'off' : 'none'),
            ),
          }}
        />
      );
    case 'reviews':
      return <ReviewsSettingsPanel initial={REVIEWS} canManage csrfToken="tok" />;
    case 'account-deletion':
      return (
        <AccountDeletionSettingsPanel
          initial={{ version: 3, settings: { enabled: false, waitingPeriodDays: 30 } }}
          canManage
          pending={{ state: 'ok', count: 3, more: false }}
          csrfToken="tok"
        />
      );
    case 'order-acceptance':
      return (
        <OrderAcceptancePanel
          canManage
          csrfToken="tok"
          initial={{
            settings: [
              row('order-acceptance-mode', 'manual'),
              row('order-acceptance-fast-minutes', '30'),
              row('order-acceptance-business-minutes', '120'),
              row('order-acceptance-fast-target-minutes', '10'),
              row('order-acceptance-business-target-minutes', '60'),
              row('order-acceptance-business-days', '1,2,3,4,5,6'),
              row('order-acceptance-opens', '09:00'),
              row('order-acceptance-closes', '18:00'),
              row('order-ready-grace-hours', '24'),
              row('order-acceptance-reminder-minutes', '10'),
            ],
          }}
        />
      );
    default:
      return <AppearancePanel initial={LOGO} initialLook={LOOK} canManage csrfToken="tok" />;
  }
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <StepUpProvider>
      <div className="mx-auto max-w-6xl p-4">{panel()}</div>
    </StepUpProvider>
  </NextIntlClientProvider>,
);
