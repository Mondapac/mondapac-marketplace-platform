import { AccountMenu, AppShell, NavBadgeProvider, Sidebar, Topbar } from '@mondapac/ui';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { sellerNav, sellerNavItems } from '../../src/nav.ts';
import { AddressForm } from '../../src/setup/address-form.tsx';
import { fixOf } from '../../src/setup/asked-changes.ts';
import { BusinessForm } from '../../src/setup/business-form.tsx';
import { ReviewSubmit } from '../../src/setup/review-submit.tsx';
import { SetupHub } from '../../src/setup/setup-hub.tsx';
import { SetupLayout } from '../../src/setup/setup-layout.tsx';
import { StepHeader } from '../../src/setup/step-header.tsx';
import type { SetupStepKey } from '../../src/setup/steps.ts';
import { StoreForm } from '../../src/setup/store-form.tsx';
import type { FormDescriptors, MyFile } from '../../src/setup/types.ts';

const query = new URLSearchParams(window.location.search);
const scenario = query.get('s') ?? 'hub';
const done = query.has('done');
const fix = fixOf(query.get('fix') ?? undefined);
document.documentElement.dir = query.get('dir') ?? 'ltr';

const asked: MyFile = {
  version: 5,
  status: 'changes-needed',
  mayApplyAgain: null,
  changesRequested: {
    requestedAt: '2026-12-20T01:00:00Z',
    changes: [
      { part: 'phone', reason: 'incorrect', note: null, changed: true },
      {
        part: 'address',
        reason: 'incomplete',
        note: 'We could not find this street number. Please check it, and add the shop number if you are inside a shopping centre.',
        changed: done,
      },
      { part: 'timezone', reason: 'unclear', note: null, changed: done },
      { part: 'identifier', reason: 'not-confirmed', note: null, changed: done },
    ],
  },
  submission: null,
  latestWithdrawal: null,
  draftComplete: true,
  missing: [],
  general: {
    storeName: 'Persian Garden Grocery',
    businessName: 'Persian Garden Pty Ltd',
    phone: '0400 000 000',
    contactEmail: null,
  },
  address: { line1: 'Queen St', suburb: 'Brisbane', state: 'QLD', postcode: '4000' },
  registeredAddress: null,
  serviceArea: { code: 'greater-brisbane', sellerOnboardingEnabled: true },
  outsideServiceArea: false,
  timezone: {
    operatingTimezone: 'Australia/Brisbane',
    timezoneSource: 'address',
    addressTimezone: 'Australia/Brisbane',
  },
  slug: 'persian-garden',
  identifier: { value: '51824753556', display: '51 824 753 556' },
  taxRegistration: { registered: false, effectiveFrom: null },
  registerResult: null,
  zoneOptions: ['Australia/Brisbane', 'Australia/Lindeman'],
};
/** The same shop at other moments: `f` names one. */
const files: Record<string, MyFile> = {
  asked,
  fresh: {
    ...asked,
    status: 'details-incomplete',
    changesRequested: null,
    missing: [
      ...(['identifier', 'taxRegistration', 'businessName', 'phone'] as const),
      ...(['storeName', 'slug', 'activity', 'address', 'timezone'] as const),
    ],
    general: { storeName: null, businessName: null, phone: null, contactEmail: null },
    address: null,
    timezone: null,
    slug: null,
    identifier: null,
    taxRegistration: null,
  },
  ready: {
    ...asked,
    status: 'ready-to-submit',
    changesRequested: null,
    registerResult: 'matched',
    taxRegistration: { registered: true, effectiveFrom: '2024-07-01' },
  },
};
files['half'] = {
  ...files['ready']!,
  status: 'details-incomplete',
  missing: ['address', 'timezone'],
  address: null,
  timezone: null,
  registerResult: 'not-matched',
};
files['waiting'] = {
  ...files['ready']!,
  status: 'awaiting-review',
  submission: { revisionNo: 1, submittedAt: '2026-12-20T01:00:00Z' },
};
const file = files[query.get('f') ?? 'asked'] ?? asked;
const field = (key: string, maxLength = 100) => ({
  key,
  labelKey: `sellers.address.${key}`,
  required: true,
  maxLength,
});
const descriptors: FormDescriptors = {
  address: {
    fields: [
      field('line1'),
      { ...field('line2'), required: false },
      field('suburb'),
      field('state'),
      field('postcode', 4),
    ],
    postcodeField: 'postcode',
    regionField: 'state',
    postcodePattern: '^[0-9]{4}$',
    regions: ['QLD', 'NSW'],
  },
  timezones: { QLD: ['Australia/Brisbane', 'Australia/Lindeman'] },
  phone: { maxLength: 20 },
  identifier: {
    scheme: 'abn',
    labelKey: 'sellers.business-identifier.abn',
    required: true,
    maxLength: 20,
    // `names`: the Market shows the registered name (sign-up 2.2).
    showsRegisteredName: query.has('names'),
  },
};
const documents = {
  sellerTerms: { versionNo: 1, publishedAt: '2026-12-01T00:00:00Z', blocks: [] },
  licenceStatement: { versionNo: 1, text: 'I have the licences my business needs.' },
  detailsStatement: { versionNo: 1, text: 'These details are true.' },
};

function Panel({ children }: { readonly children: ReactNode }) {
  const t = useTranslations();
  const items = sellerNavItems('pending', []);
  return (
    <NavBadgeProvider>
      <AppShell
        labels={{
          menu: t('nav.menu'),
          close: t('nav.close'),
          more: t('nav.more'),
          main: t('nav.main'),
          collapse: t('nav.collapse'),
          expand: t('nav.expand'),
          toasts: { region: t('toast.region'), close: t('toast.close') },
        }}
        sidebar={
          <Sidebar
            panelName={t('panel.name')}
            items={items}
            groups={sellerNav.groups}
            activeId="s_setup"
            label={(key) => t(key)}
          />
        }
        topbar={<Topbar pageTitle="Your seller account" hidePhoneTitle />}
      >
        {children}
      </AppShell>
    </NavBadgeProvider>
  );
}

/** The top bar's buttons, as the server frame gives them. */
function Actions() {
  return (
    <AccountMenu
      name="Jafar"
      email="owner@example.com"
      links={[]}
      theme="system"
      labels={{
        trigger: 'Account',
        pages: 'Pages',
        theme: 'Theme',
        signOut: 'Sign out',
        signingOut: 'Signing out',
        system: 'System',
        light: 'Light',
        dark: 'Dark',
      }}
      onSignOut={() => Promise.resolve(true)}
    />
  );
}

const step = (key: SetupStepKey, body: ReactNode) => (
  <SetupLayout steps={{ file, current: key }} actions={<Actions />}>
    <StepHeader step={key} />
    {body}
  </SetupLayout>
);
const activities = {
  defaultLocale: 'en',
  items: ['Grocery', 'Bakery', 'Ready meals'].map((name) => ({
    id: name,
    code: name,
    names: { en: name },
  })),
};
const sendable = file.status !== 'awaiting-review';

const pages: Readonly<Record<string, () => ReactNode>> = {
  hub: () => (
    <Panel>
      <SetupHub
        file={file}
        csrfToken="t"
        identifierLabelKey={descriptors.identifier.labelKey}
        certificates
      />
    </Panel>
  ),
  business: () =>
    step(
      'business',
      <BusinessForm
        file={file}
        descriptors={descriptors}
        csrfToken="t"
        signInEmail="owner@example.com"
        fix={fix}
        invite={query.has('invite') ? { joined: null } : null}
      />,
    ),
  store: () =>
    step(
      'store',
      <StoreForm
        file={file}
        csrfToken="t"
        storefrontAddress="mondapac.com.au/s/"
        claimWords={[]}
        choices={activities}
        initialActivities={
          file.slug === null
            ? { main: null, extras: [] }
            : { main: 'Grocery', extras: ['Bakery', 'Ready meals'] }
        }
        fix={fix}
      />,
    ),
  address: () =>
    step(
      'address',
      <AddressForm file={file} descriptors={descriptors} csrfToken="t" searchOn fix={fix} />,
    ),
  review: () => (
    <SetupLayout steps={sendable ? { file, current: 'review' } : undefined} actions={<Actions />}>
      <ReviewSubmit
        file={file}
        descriptors={descriptors}
        csrfToken="t"
        activities={{ main: 'Grocery', extras: ['Bakery', 'Ready meals'] }}
        documents={query.has('noterms') ? null : documents}
      />
    </SetupLayout>
  ),
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    {pages[scenario]?.()}
  </NextIntlClientProvider>,
);
