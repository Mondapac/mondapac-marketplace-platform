// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { BusinessForm } from './business-form.tsx';
import { AddressForm } from './address-form.tsx';
import { StoreForm } from './store-form.tsx';
import type { FormDescriptors, MyFile } from './types.ts';

const call = vi.mocked(callApi);

const file: MyFile = {
  version: 3,
  status: 'awaiting-review',
  submission: { revisionNo: 1, submittedAt: '2026-10-08T23:30:00Z' },
  latestWithdrawal: null,
  draftComplete: true,
  missing: [],
  general: {
    storeName: 'Noor Grocers',
    businessName: 'Noor Pty Ltd',
    phone: '0400 000 000',
    contactEmail: null,
  },
  address: null,
  registeredAddress: null,
  serviceArea: null,
  outsideServiceArea: false,
  timezone: null,
  slug: 'noor-grocers',
  identifier: { value: '51824753556', display: '51 824 753 556' },
  taxRegistration: { registered: true, effectiveFrom: '2024-07-01' },
  registerResult: 'matched',
  zoneOptions: [],
};

const details = {
  identifier: {
    scheme: 'abn',
    labelKey: 'sellers.business-identifier.abn',
    required: false,
    maxLength: 20,
  },
  phone: { maxLength: 20 },
} as unknown as FormDescriptors;

const business = (f: MyFile) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <BusinessForm file={f} descriptors={details} csrfToken="csrf-1" signInEmail="a@b.co" />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  call.mockResolvedValue({
    ok: true,
    status: 200,
    body: { version: 4, registerResult: 'matched' },
  });
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('editing while the submission waits (D3)', () => {
  it('warns on the page and goes on from an unchanged page without asking or saving', async () => {
    business(file);
    expect(screen.getByText(/If you change anything, it is withdrawn/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(call).not.toHaveBeenCalled();
    expect(screen.queryByText('Save and withdraw your application?')).toBeNull();
  });

  it('asks before saving a change, and keeps editing without sending', async () => {
    business(file);
    fireEvent.change(screen.getByLabelText(/Phone/), { target: { value: '0411 111 111' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByText('Save and withdraw your application?')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(call).not.toHaveBeenCalled();
    expect(screen.getByLabelText<HTMLInputElement>(/Phone/).value).toBe('0411 111 111');
  });

  it('saves after the owner confirms', async () => {
    business(file);
    fireEvent.change(screen.getByLabelText(/Phone/), { target: { value: '0411 111 111' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save and withdraw' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    // The number did not change, so the register is not asked again.
    expect(call.mock.calls.map(([, path]) => path)).toEqual(['sellers/my-file/general']);
  });

  it('shows no warning and no dialog when nothing waits', async () => {
    business({ ...file, status: 'details-incomplete', submission: null });
    expect(screen.queryByText(/If you change anything/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/Phone/), { target: { value: '0411 111 111' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
  });

  it('guards the business number too', async () => {
    business(file);
    fireEvent.change(screen.getByLabelText(/ABN/), { target: { value: '12 345 678 901' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save/ }));
    expect(await screen.findByText('Save and withdraw your application?')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('guards the store step, but not a change of the activities alone', async () => {
    const store = (main: string) => (
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <StoreForm
          file={main === 'a1' ? { ...file, missing: ['activity'] } : file}
          csrfToken="csrf-1"
          storefrontAddress={null}
          claimWords={[]}
          choices={{
            items: [{ id: 'a1', code: 'grocery', names: { 'en-AU': 'Grocery' } }],
            defaultLocale: 'en-AU',
          }}
          initialActivities={{ main, extras: [] }}
        />
      </NextIntlClientProvider>
    );
    // Sent (it was not asked for yet), without a question: it never withdraws an application.
    render(store('a1'));
    fireEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Save and withdraw your application?')).toBeNull();
    call.mockClear();
    fireEvent.change(screen.getByLabelText('Your store address'), {
      target: { value: 'noor-grocers-2' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Save/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save and withdraw' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
  });

  it('guards the address step: untouched goes on, an edit asks', async () => {
    const descriptors = {
      address: {
        fields: [
          { key: 'line1', labelKey: 'sellers.address.line1', required: true, maxLength: 100 },
        ],
        postcodeField: 'postcode',
        regionField: null,
        postcodePattern: '^\\d{4}$',
        regions: [],
      },
      timezones: {},
    } as unknown as FormDescriptors;
    const withAddress = { ...file, address: { line1: '1 Queen St' } };
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <AddressForm file={withAddress} descriptors={descriptors} csrfToken="csrf-1" />
      </NextIntlClientProvider>,
    );
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { version: 4, outsideServiceArea: false, timezone: null, zoneOptions: [] },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Street address/), { target: { value: '2 King St' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save/ }));
    expect(await screen.findByText('Save and withdraw your application?')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('sends once when Save and withdraw is pressed twice', async () => {
    business(file);
    fireEvent.change(screen.getByLabelText(/Phone/), { target: { value: '0411 111 111' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    const confirm = await screen.findByRole('button', { name: 'Save and withdraw' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(router.push).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledTimes(1);
  });
});
