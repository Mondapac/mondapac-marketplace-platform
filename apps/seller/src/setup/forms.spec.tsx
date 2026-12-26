// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { BusinessForm } from './business-form.tsx';
import { AddressForm } from './address-form.tsx';
import { SetupHub } from './setup-hub.tsx';
import type { FormDescriptors, MyFile } from './types.ts';

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);

const emptyFile: MyFile = {
  version: 1,
  status: 'details-incomplete',
  submission: null,
  latestWithdrawal: null,
  draftComplete: false,
  missing: ['storeName', 'businessName', 'phone', 'address', 'timezone', 'identifier', 'slug'],
  general: { storeName: null, businessName: null, phone: null, contactEmail: null },
  address: null,
  registeredAddress: null,
  serviceArea: null,
  outsideServiceArea: null,
  timezone: null,
  slug: null,
  identifier: null,
  taxRegistration: null,
  registerResult: null,
  zoneOptions: [],
};

const descriptors = {
  identifier: {
    scheme: 'abn',
    labelKey: 'sellers.business-identifier.abn',
    required: false,
    maxLength: 20,
  },
  phone: { maxLength: 20 },
} as unknown as FormDescriptors;

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

const NUMBER = 'ABN';
const DATE = 'Date your GST registration started';
const typed = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = () => fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
const sent = () => call.mock.calls.map(([, path, body]) => [path, body]);
const saved = (version: number, more: object = {}) =>
  ({ ok: true, status: 200, body: { version, ...more } }) as never;
const refused = (status: number, code: string, details?: object) =>
  ({ ok: false, failure: { status, code, ...(details ? { details } : {}) } }) as never;

describe('Your business', () => {
  const show = (file: MyFile = emptyFile, of: FormDescriptors = descriptors) =>
    render(wrap(<BusinessForm file={file} descriptors={of} csrfToken="t" signInEmail="a@b.co" />));
  const fill = () => {
    typed(/ABN/, '51 824 753 556');
    fireEvent.click(screen.getByRole('radio', { name: 'No' }));
    typed('Business name', 'Noor Pty Ltd');
    typed('Phone', '0400 000 000');
  };
  const full: MyFile = {
    ...emptyFile,
    version: 6,
    missing: ['storeName', 'slug', 'activity', 'address', 'timezone'],
    general: { ...emptyFile.general, businessName: 'Noor Pty Ltd', phone: '0400 000 000' },
    identifier: { value: '51824753556', display: '51 824 753 556' },
    taxRegistration: { registered: true, effectiveFrom: '2024-07-01' },
    registerResult: 'matched',
  };

  it('saves everything with one press, the number last, each over the version before it', async () => {
    call.mockResolvedValueOnce(saved(2));
    call.mockResolvedValueOnce(saved(3));
    call.mockResolvedValueOnce(saved(4, { registerResult: 'matched' }));
    show({ ...emptyFile, general: { ...emptyFile.general, storeName: 'Noor Grocers' } });
    fill();
    press();
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/account-setup/store'));
    expect(sent()).toEqual([
      [
        'sellers/my-file/tax-registration',
        { registered: false, effectiveFrom: null, expectedVersion: 1 },
      ],
      [
        'sellers/my-file/general',
        // The store name of the next step goes back as it is.
        {
          storeName: 'Noor Grocers',
          businessName: 'Noor Pty Ltd',
          phone: '0400 000 000',
          contactEmail: '',
          expectedVersion: 2,
        },
      ],
      ['sellers/my-file/identifier', { identifier: '51 824 753 556', expectedVersion: 3 }],
    ]);
  });

  it('says what is missing on each field, saves what it can and stays', async () => {
    call.mockResolvedValue(saved(2));
    show(emptyFile, {
      ...descriptors,
      identifier: { ...descriptors.identifier, required: true },
    });
    fireEvent.click(screen.getByRole('radio', { name: 'No' }));
    typed('Business name', 'Noor Pty Ltd');
    press();
    expect(await screen.findByText('Enter a phone number.')).toBeTruthy();
    expect(screen.getByText('Enter this detail.')).toBeTruthy();
    // The focus moves in an effect after the render that shows the message.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(NUMBER)));
    expect(sent().map(([path]) => path)).toEqual(['sellers/my-file/tax-registration']);
    expect(screen.getByLabelText<HTMLInputElement>('Business name').value).toBe('Noor Pty Ltd');
    expect(router.push).not.toHaveBeenCalled();
  });

  it('asks for the GST answer on its first option', async () => {
    show({ ...full, taxRegistration: null });
    press();
    expect(await screen.findByText('Choose Yes or No.')).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Yes' })),
    );
    expect(call).not.toHaveBeenCalled();
  });

  it('does not ask for a number the Market does not need', async () => {
    show({ ...full, identifier: null, registerResult: null });
    press();
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(call).not.toHaveBeenCalled();
  });

  it('sends the date with a yes only', async () => {
    call.mockResolvedValue(saved(7, { registerResult: 'matched' }));
    show(full);
    expect(screen.getByLabelText<HTMLInputElement>(DATE).value).toBe('2024-07-01');
    fireEvent.click(screen.getByRole('radio', { name: 'No' }));
    expect(screen.queryByLabelText(DATE)).toBeNull();
    press();
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(sent()[0]).toEqual([
      'sellers/my-file/tax-registration',
      { registered: false, effectiveFrom: null, expectedVersion: 6 },
    ]);
  });

  it('shows a date in the future on its field, saves the rest and sends only the date again', async () => {
    call.mockResolvedValueOnce(
      refused(422, 'validation.failed', { fields: [{ path: 'effectiveFrom', code: 'future' }] }),
    );
    call.mockResolvedValueOnce(saved(7));
    show(full);
    typed(DATE, '2099-07-01');
    typed('Phone', '0411 111 111');
    press();
    expect(await screen.findByText("This date can't be in the future.")).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();

    call.mockClear();
    call.mockResolvedValue(saved(9, { registerResult: 'matched' }));
    typed(DATE, '2025-07-01');
    press();
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(sent().map(([path]) => path)).toEqual(['sellers/my-file/tax-registration']);
  });

  it('goes on after a lost answer to the number, however it was typed', async () => {
    call.mockResolvedValueOnce(refused(503, 'access.unavailable'));
    show(full);
    typed(/ABN/, '53.004.085.616');
    press();
    await screen.findByRole('alert');
    call.mockClear();
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { ...full, version: 7, identifier: { value: '53004085616', display: '' } },
    });
    call.mockResolvedValueOnce(saved(7, { registerResult: 'matched' }));
    press();
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/account-setup/store'));
    expect(sent()[1]).toEqual([
      'sellers/my-file/identifier',
      { identifier: '53.004.085.616', expectedVersion: 7 },
    ]);
  });

  it('stays to say that the register does not know the number, and goes on at the next press', async () => {
    call.mockResolvedValue(saved(7, { registerResult: 'not-matched' }));
    show(full);
    typed(/ABN/, '53 004 085 616');
    press();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'You can go on with the other steps',
    );
    expect(router.push).not.toHaveBeenCalled();
    press();
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/account-setup/store'));
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('names the number in the words of the Market when its format is wrong', async () => {
    call.mockResolvedValue(refused(422, 'identifier.checksum'));
    show(full);
    typed(/ABN/, '11 111 111 111');
    press();
    expect(await screen.findByText(/doesn't look like a valid ABN/)).toBeTruthy();
  });

  it('stops at a file that changed elsewhere and keeps every typed value', async () => {
    call.mockResolvedValue(refused(409, 'conflict.stale'));
    show();
    fill();
    press();
    expect(await screen.findByText(/changed somewhere else/)).toBeTruthy();
    expect(call).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText<HTMLInputElement>('Phone').value).toBe('0400 000 000');
    expect(router.push).not.toHaveBeenCalled();
  });

  it('shows the contact email only to a seller who saved one', () => {
    show();
    expect(screen.queryByLabelText(/Contact email/)).toBeNull();
    cleanup();
    show({ ...full, general: { ...full.general, contactEmail: 'shop@b.co' } });
    expect(screen.getByLabelText<HTMLInputElement>(/Contact email/).value).toBe('shop@b.co');
  });
});

describe('AddressForm', () => {
  const addressDescriptors = {
    address: {
      fields: [
        { key: 'line1', labelKey: 'sellers.address.line1', required: true, maxLength: 100 },
        { key: 'state', labelKey: 'sellers.address.state', required: true, maxLength: 20 },
      ],
      postcodeField: 'postcode',
      regionField: 'state',
      postcodePattern: '^\\d{4}$',
      regions: ['QLD', 'NSW'],
    },
    timezones: {
      QLD: ['Australia/Brisbane'],
      NSW: ['Australia/Sydney', 'Australia/Broken_Hill'],
    },
  } as unknown as FormDescriptors;

  it('says "optional" once on the second address line', () => {
    const [line1] = addressDescriptors.address.fields;
    const line2 = { ...line1!, key: 'line2', labelKey: 'sellers.address.line2', required: false };
    const withLine2 = {
      ...addressDescriptors,
      address: { ...addressDescriptors.address, fields: [line1!, line2] },
    };
    render(wrap(<AddressForm file={emptyFile} descriptors={withLine2} csrfToken="t" />));
    expect(screen.getByLabelText('Apartment, suite or unit (optional)')).toBeTruthy();
  });

  const inNsw: MyFile = {
    ...emptyFile,
    version: 9,
    address: { line1: '1 George St', state: 'NSW' },
    outsideServiceArea: false,
    timezone: {
      operatingTimezone: 'Australia/Sydney',
      timezoneSource: 'default',
      addressTimezone: 'Australia/Sydney',
    },
    zoneOptions: ['Australia/Sydney', 'Australia/Broken_Hill'],
  };
  const answer = (more: object) =>
    saved(10, {
      outsideServiceArea: false,
      timezone: inNsw.timezone,
      zoneOptions: inNsw.zoneOptions,
      ...more,
    });
  const show = (file: MyFile) =>
    render(wrap(<AddressForm file={file} descriptors={addressDescriptors} csrfToken="t" />));

  it('saves over the version on show and goes on in an area that is open', async () => {
    call.mockResolvedValue(answer({}));
    show(emptyFile);
    typed('Street address', '1 George St');
    typed('State or territory', 'NSW');
    press();
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/account-setup/review'));
    expect(call.mock.calls[0]![2]).toMatchObject({
      address: { line1: '1 George St', state: 'NSW' },
      expectedVersion: 1,
    });
    // Nobody chose a zone: the address gives it.
    expect(call.mock.calls[0]![2]).not.toHaveProperty('timezone');
  });

  it('names the store time by its place, and offers a choice only where there is one', async () => {
    show(inNsw);
    expect(await screen.findByText('Your store time is Sydney time.')).toBeTruthy();
    expect(document.body.textContent).not.toContain('Australia/');
    expect(screen.queryByLabelText('Store time')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Change ?Store time$/ }));
    const picker = screen.getByLabelText<HTMLSelectElement>('Store time');
    expect(document.activeElement).toBe(picker);
    expect([...picker.options].map((option) => option.textContent)).toEqual([
      'Sydney',
      'Broken Hill',
    ]);
    call.mockResolvedValue(answer({}));
    fireEvent.change(picker, { target: { value: 'Australia/Broken_Hill' } });
    press();
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(call.mock.calls[0]![2]).toMatchObject({ timezone: 'Australia/Broken_Hill' });
    cleanup();
    show({ ...emptyFile, address: { line1: '1 Queen St', state: 'QLD' } });
    expect(await screen.findByText('Your store time is Brisbane time.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Change ?Store time$/ })).toBeNull();
  });

  it('stays to say that we are not in the area yet, and goes on at the next press', async () => {
    call.mockResolvedValue(answer({ outsideServiceArea: true }));
    show(emptyFile);
    typed('State or territory', 'NSW');
    press();
    expect(await screen.findByText("We're not in your area yet.")).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    // The answer is about the saved address: it goes while another one is typed.
    typed('State or territory', 'QLD');
    expect(screen.queryByText("We're not in your area yet.")).toBeNull();
    typed('State or territory', 'NSW');
    expect(screen.getByText("We're not in your area yet.")).toBeTruthy();
    press();
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/account-setup/review'));
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('says so when a save gives no time zone', async () => {
    call.mockResolvedValue(answer({ timezone: null, zoneOptions: [] }));
    show(emptyFile);
    press();
    expect(await screen.findByText(/work out your time zone/)).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('shows a message when the problem is on the address as a whole', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'address', code: 'format' }] },
      },
    });
    render(wrap(<AddressForm file={emptyFile} descriptors={addressDescriptors} csrfToken="t" />));
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByText('Check the details below and try again.')).toBeTruthy();
  });
});

describe('SetupHub states', () => {
  const allSaved = { ...emptyFile, missing: [] as MyFile['missing'] };
  it('leads to the certificates for a member who may see them, and says none is needed', () => {
    render(wrap(<SetupHub file={emptyFile} csrfToken="t" certificates />));
    expect(screen.getByRole('link', { name: 'Add a certificate' }).getAttribute('href')).toBe(
      '/settings/certificates',
    );
    expect(screen.getByText(/aren't needed to send your application/)).toBeTruthy();
    cleanup();
    render(wrap(<SetupHub file={emptyFile} csrfToken="t" />));
    expect(screen.queryByRole('link', { name: 'Add a certificate' })).toBeNull();
  });

  it('shows the details-needed badge and banner while steps are open', () => {
    render(wrap(<SetupHub file={emptyFile} csrfToken="t" />));
    expect(screen.getByText('Details needed')).toBeTruthy();
    expect(screen.getByText('Finish your details')).toBeTruthy();
    // Business name, phone and number; store name and address; address and zone.
    expect(screen.getByText('3 fields left')).toBeTruthy();
    expect(screen.getAllByText('2 fields left')).toHaveLength(2);
    // What is left stands in place of "To do" and "Waiting"; Mondapac's review has only that.
    expect(screen.getByText('This opens when the other steps are done.')).toBeTruthy();
    expect(screen.getAllByText('To do')).toHaveLength(1);
  });

  it('shows the ready badge and banner when every step is saved', () => {
    render(wrap(<SetupHub file={allSaved} csrfToken="t" />));
    expect(screen.getByText('Ready to send')).toBeTruthy();
    expect(screen.getByText('Your details are ready')).toBeTruthy();
    expect(screen.queryByText('This opens when the other steps are done.')).toBeNull();
  });

  it('leads to the first unfinished step, then to sending', () => {
    const next = () => screen.getByRole('link', { name: /^Continue/ });
    render(wrap(<SetupHub file={{ ...emptyFile, missing: ['slug', 'address'] }} csrfToken="t" />));
    expect(next().textContent).toBe('Continue: step 2 of 4');
    expect(next().getAttribute('href')).toBe('/account-setup/store');
    cleanup();
    render(wrap(<SetupHub file={allSaved} csrfToken="t" />));
    expect(next().textContent).toBe('Continue: step 4 of 4');
    expect(next().getAttribute('href')).toBe('/account-setup/review');
    cleanup();
    render(wrap(<SetupHub file={{ ...allSaved, status: 'awaiting-review' }} csrfToken="t" />));
    expect(screen.queryByRole('link', { name: /^Continue/ })).toBeNull();
    cleanup();
    render(wrap(<SetupHub file={{ ...allSaved, status: 'not-approved' }} csrfToken="t" />));
    expect(screen.queryByRole('link', { name: /^Continue/ })).toBeNull();
  });

  it('marks the business step when the register does not know the number', () => {
    const file = { ...allSaved, status: 'ready-to-submit', registerResult: 'not-matched' } as const;
    render(wrap(<SetupHub file={file} csrfToken="t" />));
    expect(screen.getByText('Needs attention')).toBeTruthy();
    expect(screen.getByText(/did not match the official register/)).toBeTruthy();
    // Nothing can be sent yet, so the page does not say that it is ready.
    expect(screen.getByText('Details needed')).toBeTruthy();
    expect(screen.getByRole('link', { name: /^Continue/ }).getAttribute('href')).toBe(
      '/account-setup/business-details',
    );
  });
});

describe('Back', () => {
  it('goes to the step before, and to the account page from the first step', () => {
    render(
      wrap(
        <BusinessForm
          file={emptyFile}
          descriptors={descriptors}
          csrfToken="t"
          signInEmail="a@b.co"
        />,
      ),
    );
    expect(screen.getByRole('link', { name: 'Back' }).getAttribute('href')).toBe('/account-setup');
    cleanup();
    render(
      wrap(
        <AddressForm
          file={emptyFile}
          descriptors={{ address: { fields: [], regionField: null } } as unknown as FormDescriptors}
          csrfToken="t"
        />,
      ),
    );
    expect(screen.getByRole('link', { name: 'Back' }).getAttribute('href')).toBe(
      '/account-setup/store',
    );
  });
});

describe('SetupHub', () => {
  it('asks nothing of a seller whose application waits, though it was sent without an activity', () => {
    render(
      wrap(
        <SetupHub
          file={{ ...emptyFile, status: 'awaiting-review', missing: ['activity'] }}
          csrfToken="t"
        />,
      ),
    );
    // The steps give way to what was sent and what can be prepared (sign-up 3.2).
    expect(screen.getByText('What you sent us')).toBeTruthy();
    expect(screen.queryByText(/field left|To do|Needs attention/)).toBeNull();
  });

  it('says the seller is outside the service area and marks the address step', () => {
    render(
      wrap(
        <SetupHub file={{ ...emptyFile, missing: [], outsideServiceArea: true }} csrfToken="t" />,
      ),
    );
    expect(screen.getAllByText("We're not in your area yet").length).toBeGreaterThan(0);
    expect(screen.getByText('Needs attention')).toBeTruthy();
  });

  it('marks a step done when none of its parts is missing', () => {
    render(wrap(<SetupHub file={{ ...emptyFile, missing: ['activity', 'slug'] }} csrfToken="t" />));
    // Account created, Email confirmed, Your business and Where you work.
    expect(screen.getAllByText('Done')).toHaveLength(4);
    // Only "Mondapac reviews": Your store says what is left.
    expect(screen.getAllByText('To do')).toHaveLength(1);
    expect(screen.getByText('2 fields left')).toBeTruthy();
  });
});
