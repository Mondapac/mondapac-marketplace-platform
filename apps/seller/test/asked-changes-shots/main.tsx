import { AppShell, NavBadgeProvider, Sidebar, Topbar } from '@mondapac/ui';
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
import { StepHeader } from '../../src/setup/step-header.tsx';
import type { FormDescriptors, MyFile } from '../../src/setup/types.ts';

const query = new URLSearchParams(window.location.search);
const scenario = query.get('s') ?? 'hub';
const done = query.has('done');
const fix = fixOf(query.get('fix') ?? undefined);

const file: MyFile = {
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
const field = (key: string, maxLength = 100) => ({
  key,
  labelKey: `sellers.address.${key}`,
  required: true,
  maxLength,
});
const descriptors: FormDescriptors = {
  address: {
    fields: [field('line1'), field('suburb'), field('state'), field('postcode', 4)],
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
  },
};
const documents = {
  sellerTerms: { versionNo: 1, publishedAt: '2026-12-01T00:00:00Z', blocks: [] },
  licenceStatement: { versionNo: 1, text: 'I have the licences my business needs.' },
  detailsStatement: { versionNo: 1, text: 'These details are true.' },
};

function Shell({ children }: { readonly children: ReactNode }) {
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

const pages: Readonly<Record<string, ReactNode>> = {
  hub: <SetupHub file={file} csrfToken="t" identifierLabelKey={descriptors.identifier.labelKey} />,
  business: (
    <>
      <StepHeader step="business" />
      <div className="max-w-(--mp-size-form-max)">
        <BusinessForm
          file={file}
          descriptors={descriptors}
          csrfToken="t"
          signInEmail="owner@example.com"
          fix={fix}
        />
      </div>
    </>
  ),
  address: (
    <>
      <StepHeader step="address" />
      <div className="max-w-(--mp-size-form-max)">
        <AddressForm file={file} descriptors={descriptors} csrfToken="t" fix={fix} />
      </div>
    </>
  ),
  review: (
    <ReviewSubmit file={file} descriptors={descriptors} csrfToken="t" documents={documents} />
  ),
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <Shell>{pages[scenario]}</Shell>
  </NextIntlClientProvider>,
);
