// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { AddressForm } from './address-form.tsx';
import { fixHref, fixOf, type AskedPart } from './asked-changes.ts';
import { BusinessForm } from './business-form.tsx';
import { ReviewSubmit } from './review-submit.tsx';
import { SetupHub } from './setup-hub.tsx';
import { StoreForm } from './store-form.tsx';
import type { FormDescriptors, MyFile, RequestedChange } from './types.ts';

// What a reviewer asked to change, from the list to the field and back (sign-up 2.5).

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);

const PARTS: readonly AskedPart[] = [
  'store-name',
  'business-name',
  'phone',
  'contact-email',
  'tax-registration',
  'activity',
  'address',
  'registered-address',
  'timezone',
  'identifier',
  'slug',
];
const ask = (part: string, more: Partial<RequestedChange> = {}): RequestedChange => ({
  part,
  reason: 'incorrect',
  note: null,
  changed: false,
  ...more,
});
const fileWith = (changes: readonly RequestedChange[], more: Partial<MyFile> = {}): MyFile => ({
  version: 5,
  status: 'changes-needed',
  mayApplyAgain: null,
  changesRequested: { requestedAt: '2026-12-20T01:00:00Z', changes },
  submission: null,
  latestWithdrawal: null,
  draftComplete: true,
  missing: [],
  general: {
    storeName: 'Noor Grocers',
    businessName: 'Noor Pty Ltd',
    phone: '0400 000 000',
    contactEmail: null,
  },
  address: { line1: '1 Queen St', state: 'QLD', postcode: '4000' },
  registeredAddress: null,
  serviceArea: { code: 'greater-brisbane', sellerOnboardingEnabled: true },
  outsideServiceArea: false,
  timezone: {
    operatingTimezone: 'Australia/Brisbane',
    timezoneSource: 'address',
    addressTimezone: 'Australia/Brisbane',
  },
  slug: 'noor-grocers',
  identifier: { value: '51824753556', display: '51 824 753 556' },
  taxRegistration: { registered: false, effectiveFrom: null },
  registerResult: null,
  zoneOptions: ['Australia/Brisbane', 'Australia/Lindeman'],
  ...more,
});
const descriptors: FormDescriptors = {
  address: {
    fields: [
      { key: 'line1', labelKey: 'sellers.address.line1', required: true, maxLength: 100 },
      { key: 'state', labelKey: 'sellers.address.state', required: true, maxLength: 10 },
      { key: 'postcode', labelKey: 'sellers.address.postcode', required: true, maxLength: 4 },
    ],
    postcodeField: 'postcode',
    regionField: 'state',
    postcodePattern: '^[0-9]{4}$',
    regions: ['QLD'],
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

const hub = (file: MyFile) =>
  render(
    wrap(
      <SetupHub file={file} csrfToken="t" identifierLabelKey="sellers.business-identifier.abn" />,
    ),
  );
const step = (file: MyFile, fix: AskedPart) => {
  const path = fixHref(fix).split('?')[0];
  if (path === '/account-setup/store') {
    return wrap(
      <StoreForm
        file={file}
        csrfToken="t"
        storefrontAddress={null}
        claimWords={[]}
        choices={{
          items: [{ id: 'a1', code: 'grocery', names: { en: 'Grocery' } }],
          defaultLocale: 'en',
        }}
        initialActivities={{ main: 'a1', extras: [] }}
        fix={fix}
      />,
    );
  }
  if (path === '/account-setup/address') {
    return wrap(<AddressForm file={file} descriptors={descriptors} csrfToken="t" fix={fix} />);
  }
  return wrap(
    <BusinessForm
      file={file}
      descriptors={descriptors}
      csrfToken="t"
      signInEmail="a@b.co"
      fix={fix}
    />,
  );
};
const focused = () => document.activeElement as HTMLInputElement;
const scrolled = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  Element.prototype.scrollIntoView = scrolled;
});
afterEach(cleanup);

describe('the list on the account page', () => {
  it('shows each point with its reason, the text of the reviewer and a link to its field', () => {
    hub(
      fileWith([
        ask('address', { reason: 'incomplete', note: 'Add the street number.\n<b>Please</b>' }),
        ask('identifier', { reason: 'not-confirmed' }),
        ask('phone', { reason: 'other', note: 'Nobody answers here.', changed: true }),
      ]),
    );
    expect(screen.getByRole('heading', { name: '3 things to fix' })).toBeTruthy();
    expect(screen.getByText(/Everything else stays as you sent it/)).toBeTruthy();
    expect(screen.getByText('Something is missing.')).toBeTruthy();
    // Plain text, never markup.
    expect(screen.getByText(/<b>Please<\/b>/)).toBeTruthy();
    expect(screen.getByText(/couldn't confirm that this number belongs/)).toBeTruthy();
    expect(screen.getByText('Nobody answers here.')).toBeTruthy();
    expect(screen.getByText('1 of 3 changed.', { exact: false })).toBeTruthy();
    const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
    expect(href('Fix Pickup address')).toBe('/account-setup/address?fix=address');
    expect(href('Fix ABN')).toBe('/account-setup/business-details?fix=identifier');
    expect(href('Edit Phone')).toBe('/account-setup/business-details?fix=phone');
    expect(href('Check and send again')).toBe('/account-setup/review');
    // One way to send, and the steps say where something is left.
    expect(screen.queryByRole('link', { name: /^Continue/ })).toBeNull();
    expect(screen.getAllByText('1 thing to fix')).toHaveLength(2);
  });

  it('stops asking once everything is changed', () => {
    hub(fileWith([ask('phone', { changed: true }), ask('slug', { changed: true })]));
    expect(screen.getByRole('heading', { name: 'What we asked you to change' })).toBeTruthy();
    expect(screen.getByText('Ready to send again')).toBeTruthy();
    expect(screen.getByText(/You changed everything we asked about/)).toBeTruthy();
    expect(screen.getByText('2 of 2 changed.')).toBeTruthy();
    expect(screen.queryByText(/thing to fix|things to fix/)).toBeNull();
  });

  it('names every part it knows, and opens nothing for one it does not', () => {
    hub(fileWith([...PARTS.map((part) => ask(part)), ask('new-part', { reason: 'new-reason' })]));
    expect(screen.getAllByRole('link', { name: /^Fix / })).toHaveLength(PARTS.length);
    expect(screen.getByRole('heading', { name: 'Another detail' })).toBeTruthy();
    expect(screen.getByText('Check this detail.')).toBeTruthy();
    expect(document.body.textContent).not.toContain('sellers.');
  });

  it('counts nothing when an older API does not say what changed', () => {
    hub(fileWith([{ part: 'phone', reason: ask('phone').reason, note: null }]));
    expect(screen.getByRole('link', { name: 'Fix Phone' })).toBeTruthy();
    expect(screen.queryByText(/changed\./)).toBeNull();
  });

  it('asks for a missing detail before it offers to send', () => {
    hub(fileWith([ask('identifier')], { missing: ['identifier'], identifier: null }));
    expect(screen.queryByRole('link', { name: 'Check and send again' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Continue: step 1 of 4' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Some details are missing' })).toBeTruthy();
    expect(screen.getByText('1 thing to fix · 1 field left')).toBeTruthy();
  });

  it('shows no list while the application waits', () => {
    hub(fileWith([ask('phone')], { status: 'awaiting-review' }));
    expect(screen.queryByRole('link', { name: 'Fix Phone' })).toBeNull();
  });
});

describe('a step opened from the list', () => {
  it.each(PARTS)('puts the focus on %s, under its reason', async (part) => {
    render(step(fileWith(PARTS.map((one) => ask(one, { note: `Text about ${one}` }))), part));
    const box = screen
      .getByText(`Text about ${part}`)
      .closest<HTMLElement>(`[data-asked="${part}"]`)!;
    await waitFor(() => expect(box.contains(document.activeElement)).toBe(true));
    expect(within(box).getByText(/^We asked you to change: /)).toBeTruthy();
    expect(
      screen.getByRole('group', {
        name: new RegExp(`We asked you to change.*Text about ${part}$`),
      }),
    ).toBe(box);
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it('opens the list of time zones, and the chosen answer of the GST question', async () => {
    const view = render(step(fileWith([ask('timezone')]), 'timezone'));
    await waitFor(() => expect(focused().name).toBe('timezone'));
    view.unmount();
    render(step(fileWith([ask('tax-registration')]), 'tax-registration'));
    await waitFor(() => expect(focused()).toBe(screen.getByRole('radio', { name: 'No' })));
  });

  it('says why there is nothing to choose where the region has one time', async () => {
    const one = { ...descriptors, timezones: { QLD: ['Australia/Brisbane'] } };
    const file = fileWith([ask('timezone')], { zoneOptions: ['Australia/Brisbane'] });
    render(wrap(<AddressForm file={file} descriptors={one} csrfToken="t" fix="timezone" />));
    await waitFor(() => expect(focused().dataset['asked']).toBe('timezone'));
    expect(screen.getByText(/Your store time follows your pickup address/)).toBeTruthy();
  });

  it('saves only what changed, then goes back to the list', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { version: 6 } } as never);
    render(step(fileWith([ask('phone')]), 'phone'));
    await waitFor(() => expect(focused().name).toBe('phone'));
    fireEvent.change(focused(), { target: { value: '0400 111 111' } });
    expect(screen.getByRole('link', { name: 'Back' }).getAttribute('href')).toBe('/account-setup');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/account-setup'));
    expect(call.mock.calls.map(([, path]) => path)).toEqual(['sellers/my-file/general']);
  });

  it('leaves the focus alone without a part to open, and takes only a known one', () => {
    render(
      wrap(
        <BusinessForm
          file={fileWith([ask('phone')])}
          descriptors={descriptors}
          csrfToken="t"
          signInEmail="a@b.co"
        />,
      ),
    );
    expect(document.activeElement).toBe(document.body);
    // Not opened from the list: the step goes on as always.
    expect(screen.getByRole('button', { name: 'Save and continue' })).toBeTruthy();
    expect(fixOf('phone')).toBe('phone');
    for (const other of [undefined, 'toString', '"]', ['phone']]) expect(fixOf(other)).toBeNull();
  });
});

describe('Check and send, after changes were asked', () => {
  const review = (file: MyFile) =>
    render(wrap(<ReviewSubmit file={file} descriptors={descriptors} csrfToken="t" />));

  it('names what is not changed yet, without stopping the seller', () => {
    review(fileWith([ask('phone'), ask('slug', { changed: true })]));
    const warning = screen
      .getByText("You haven't changed everything we asked about")
      .closest<HTMLElement>('[role="status"]')!;
    expect(
      within(warning)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Phone']);
    expect(within(warning).getByRole('link', { name: 'Phone' }).getAttribute('href')).toBe(
      fixHref('phone'),
    );
    expect(screen.getByRole('link', { name: 'Back' }).getAttribute('href')).toBe('/account-setup');
  });

  it('says nothing once everything is changed', () => {
    review(fileWith([ask('phone', { changed: true })]));
    expect(screen.queryByText("You haven't changed everything we asked about")).toBeNull();
  });
});
