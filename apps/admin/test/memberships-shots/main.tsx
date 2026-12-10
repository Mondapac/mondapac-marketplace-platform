import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { MembershipPlansPanel } from '../../src/memberships/plans-panel.tsx';
import { MembershipCard } from '../../src/memberships/seller-card.tsx';
import type {
  AssistantValue,
  Override,
  PhotoStudioValue,
  Plans,
  SellerMembership,
} from '../../src/memberships/types.ts';

// Scenarios: `manage` and `read` (the settings page), `card` and `card-override` (the seller page).
const scenario = new URLSearchParams(window.location.search).get('s') ?? 'manage';
const SELLER = '0190a000-0000-7000-8000-000000000001';
const ADMIN = '0190a000-0000-7000-8000-0000000000aa';
const value = (patch: Partial<AssistantValue> = {}): AssistantValue => ({
  enabled: true,
  messagesPerMonth: 300,
  filesPerMonth: 20,
  rowsPerFile: 500,
  features: ['price-list', 'bulk-edit', 'today'],
  dailySpendCapMicroUsd: 500_000,
  ...patch,
});
const photo = (
  cutoutMode: PhotoStudioValue['cutoutMode'],
  cutoutsPerMonth: number,
): PhotoStudioValue => ({ cutoutMode, cutoutsPerMonth, whenLimitReached: 'no-cutout' });
const entitlement = (
  v: AssistantValue | null,
  version: number,
  p: PhotoStudioValue,
  photoVersion = 0,
) => [
  {
    entitlementKey: 'assistant.seller',
    value: v,
    version,
    updatedAt: version === 0 ? null : '2026-12-07T01:00:00.000Z',
    updatedByAccountId: version === 0 ? null : ADMIN,
  },
  {
    entitlementKey: 'catalog.photo-studio',
    value: p,
    version: photoVersion,
    isDefault: photoVersion === 0,
    updatedAt: photoVersion === 0 ? null : '2026-12-10T01:00:00.000Z',
    updatedByAccountId: photoVersion === 0 ? null : ADMIN,
  },
];
const PLANS: Plans = {
  plans: [
    {
      code: 'starter',
      name: 'Starter',
      isDefault: true,
      entitlements: entitlement(null, 0, photo('manual', 30)),
    },
    {
      code: 'pro',
      name: 'Pro',
      isDefault: false,
      entitlements: entitlement(value(), 2, photo('automatic', 500), 1),
    },
    {
      code: 'business',
      name: 'Business',
      isDefault: false,
      entitlements: entitlement(
        value({
          messagesPerMonth: 2000,
          filesPerMonth: 100,
          rowsPerFile: 2000,
          features: ['price-list', 'bulk-edit', 'today', 'photo-pdf'],
          dailySpendCapMicroUsd: 3_000_000,
        }),
        1,
        photo('automatic', 1500),
      ),
    },
  ],
  entitlementKeys: ['assistant.seller', 'catalog.photo-studio'],
  assistantFeatures: ['price-list', 'bulk-edit', 'today', 'photo-pdf'],
  assistantLimits: {
    messagesPerMonth: 100_000,
    filesPerMonth: 10_000,
    rowsPerFile: 2_000,
    dailySpendCapMicroUsd: 100_000_000,
  },
  photoStudioLimits: { cutoutsPerMonth: 100_000 },
};
const override = (id: string, store: string, reason: string, endsAt: string): Override => ({
  id,
  sellerId: SELLER,
  storeName: store,
  entitlementKey: 'assistant.seller',
  value: value({ messagesPerMonth: 900, features: ['price-list', 'bulk-edit'] }),
  reason,
  grantedAt: '2026-12-07T01:00:00.000Z',
  grantedByAccountId: ADMIN,
  endsAt,
  endedAt: null,
  version: 1,
});
const OVERRIDES = {
  overrides: [
    override(
      '0190a000-0000-7000-8000-0000000000e1',
      'Halal Corner Butchery',
      'Pilot seller of the assistant, first wave',
      '2027-01-07T13:59:00.000Z',
    ),
    override(
      '0190a000-0000-7000-8000-0000000000e2',
      'Sunnybank Fresh Grocers',
      'Assisted onboarding with the Mondapac team',
      '2026-12-21T13:59:00.000Z',
    ),
    {
      ...override(
        '0190a000-0000-7000-8000-0000000000e3',
        'Halal Corner Butchery',
        'Background removal paused while photos are checked',
        '2026-12-31T13:59:00.000Z',
      ),
      entitlementKey: 'catalog.photo-studio',
      value: photo('off', 0),
    },
  ],
};
const MEMBERSHIP: SellerMembership = {
  sellerId: SELLER,
  storeName: 'Halal Corner Butchery',
  plan: 'pro',
  planVersion: 1,
  planReason: 'Moved up after the pilot call',
  planChangedAt: '2026-12-06T23:00:00.000Z',
  planChangedByAccountId: ADMIN,
  entitlements: {
    plan: 'pro',
    assistantSeller:
      scenario === 'card-override'
        ? {
            value: OVERRIDES.overrides[0]!.value as AssistantValue,
            source: 'override',
            endsAt: OVERRIDES.overrides[0]!.endsAt,
          }
        : { value: value(), source: 'plan', endsAt: null },
    photoStudio:
      scenario === 'card-override'
        ? {
            value: photo('off', 0),
            source: 'override',
            endsAt: OVERRIDES.overrides[2]!.endsAt,
          }
        : { value: photo('automatic', 500), source: 'plan', endsAt: null },
  },
  openOverrides:
    scenario === 'card-override' ? [OVERRIDES.overrides[0]!, OVERRIDES.overrides[2]!] : [],
};
globalThis.fetch = () =>
  Promise.resolve(
    new Response(JSON.stringify(PLANS), { headers: { 'content-type': 'application/json' } }),
  );

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <div className="mx-auto max-w-6xl p-4">
      {scenario.startsWith('card') ? (
        <MembershipCard
          sellerId={SELLER}
          initial={MEMBERSHIP}
          limits={PLANS.assistantLimits}
          photoStudioLimits={PLANS.photoStudioLimits}
          canManage
          csrfToken="tok"
          zone="Australia/Brisbane"
        />
      ) : (
        <MembershipPlansPanel
          initialPlans={PLANS}
          initialOverrides={OVERRIDES}
          canManage={scenario !== 'read'}
          csrfToken="tok"
          zone="Australia/Brisbane"
        />
      )}
    </div>
  </NextIntlClientProvider>,
);
