import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { SignUpForm } from '../../src/auth/sign-up-form.tsx';
import { keepInvite, OPEN_CODE_PATH } from '../../src/referrals/invite-code.ts';
import { ReferSeller } from '../../src/referrals/refer-seller.tsx';
import {
  OWN_REFERRAL_PATH,
  type OwnMembership,
  type OwnReferrals,
  type ReferralTerms,
} from '../../src/referrals/types.ts';
import { BusinessForm } from '../../src/setup/business-form.tsx';
import type { FormDescriptors, MyFile } from '../../src/setup/types.ts';

const scenario = new URLSearchParams(window.location.search).get('s') ?? 'full';
const ZONE = 'Australia/Brisbane';
const terms: ReferralTerms = {
  version: 1,
  currency: 'AUD',
  goalMinor: '100000',
  goalDays: 90,
  yearlyLimit: 10,
  referrer: { rate: null, amount: { amountMinor: '7500', months: 6 } },
  shop: { rate: { rateBps: 1000, months: 3, capMinor: '5000' }, amount: null },
  shopRateStart: 'GOAL',
};
const none = { joinedAt: null, goalEndsAt: null, rewarded: false, rewards: [] } as const;
const full: OwnReferrals = {
  terms,
  code: 'K7QM4XPD2RWA',
  total: 5,
  referrals: [
    { ...none, number: 5, progress: 'waiting' },
    {
      ...none,
      number: 4,
      progress: 'on-the-way',
      joinedAt: '2026-12-02T03:00:00Z',
      goalEndsAt: '2027-03-02T14:00:00Z',
    },
    {
      number: 3,
      progress: 'reached',
      joinedAt: '2026-08-12T03:00:00Z',
      goalEndsAt: null,
      rewarded: true,
      rewards: [
        {
          kind: 'AMOUNT',
          rateBps: null,
          capMinor: '7500',
          usedMinor: '3140',
          currency: 'AUD',
          startsAt: '2026-11-01T00:00:00Z',
          endsAt: '2027-05-01T14:00:00Z',
        },
      ],
    },
    { ...none, number: 2, progress: 'reached', joinedAt: '2026-07-20T03:00:00Z' },
    { ...none, number: 1, progress: 'ended', joinedAt: '2026-07-01T03:00:00Z' },
  ],
};
const member: OwnMembership = {
  progress: 'on-the-way',
  joinedAt: '2026-11-02T03:00:00Z',
  goalEndsAt: '2027-02-01T14:00:00Z',
  countedMinor: '61250',
  countedAt: '2026-12-25T01:00:00Z',
  rewards: [],
  terms,
};
const LISTS: Readonly<Record<string, OwnReferrals>> = {
  full,
  first: { terms, code: null, referrals: [], total: 0 },
  closed: { ...full, terms: null, code: null },
};
const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
globalThis.fetch = (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const path = new URL(url, 'http://x').pathname.replace(/^\/api\//, '');
  if (path === OPEN_CODE_PATH) {
    return scenario.endsWith('bad')
      ? json({ code: 'marketing.referral-code-not-found' }, 404)
      : json({ store: { slug: 'nundah-greens', name: 'Nundah Greens' }, terms });
  }
  if (path === OWN_REFERRAL_PATH) return json({ referral: scenario === 'full' ? member : null });
  const list = LISTS[scenario];
  return list === undefined ? json({ code: 'marketing.unavailable' }, 503) : json(list);
};

// The sign-up page opened by an invite link, and step 1 of the setup (seller sign-up PR 4.3).
const invited = scenario.startsWith('sign-up') || scenario.startsWith('step-1');
if (invited) keepInvite('K7QM4XPD2RWA');
const file = {
  version: 6,
  status: 'details-incomplete',
  submission: null,
  general: {
    storeName: null,
    businessName: 'Noor Pty Ltd',
    phone: '0400 000 000',
    contactEmail: null,
  },
  identifier: { value: '51824753556', display: '51 824 753 556' },
  taxRegistration: { registered: false, effectiveFrom: null },
  registerResult: 'matched',
} as unknown as MyFile;
const descriptors = {
  identifier: {
    scheme: 'abn',
    labelKey: 'sellers.business-identifier.abn',
    required: true,
    maxLength: 20,
  },
  phone: { maxLength: 20 },
} as unknown as FormDescriptors;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone={ZONE}>
    <main className="mx-auto max-w-7xl p-4">
      {scenario.startsWith('sign-up') ? (
        <div className="mx-auto max-w-md">
          <SignUpForm open />
        </div>
      ) : invited ? (
        <div className="max-w-(--mp-size-form-max)">
          <BusinessForm
            file={file}
            descriptors={descriptors}
            csrfToken="tok"
            signInEmail="noor@example.com"
            invite={{ joined: scenario === 'step-1-joined' ? terms : null }}
          />
        </div>
      ) : (
        <>
          <PageHeader title="Refer a seller" className="mb-4" />
          <ReferSeller timeZone={ZONE} csrfToken="tok" />
        </>
      )}
    </main>
  </NextIntlClientProvider>,
);
