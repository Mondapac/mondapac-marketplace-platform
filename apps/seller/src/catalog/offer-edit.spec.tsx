// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { descriptionWith, OfferEditForm } from './offer-edit-form.tsx';
import { offerEditProblemOf } from './offer-edit-errors.ts';
import type { OfferView, ProductOptions } from './types.ts';
import { expectToast } from '../../test/toast-spy.ts';

const call = vi.mocked(callApi);
const assign = vi.fn();
const offer: OfferView = {
  offerId: 'o1',
  productId: 'p1',
  product: {
    productCode: 'P1',
    typeCode: 'grocery',
    name: 'Olive oil',
    scope: 'PLATFORM',
    primaryImageId: null,
  },
  sellerSku: 'OIL-1',
  conditionCode: 'new',
  description: { 'en-AU': 'Cold pressed', fr: 'Pressée à froid' },
  status: 'draft',
  listed: false,
  offSaleCauses: [],
  handling: null,
  attestationRecorded: false,
  submittedAt: null,
  firstPublishedAt: null,
  createdAt: '2026-10-01T00:00:00Z',
  version: 1,
};
const options: ProductOptions = {
  productTypes: ['grocery'],
  conditions: ['new', 'used'],
  taxCategories: [],
  categories: [],
  locales: { default: 'en-AU', supported: ['en-AU', 'ar'] },
  sellerCanCreateProduct: true,
};
const mount = () =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <OfferEditForm offer={offer} options={options} csrfToken="csrf" />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, 'location', { value: { assign }, writable: true });
});
afterEach(cleanup);

describe('OfferEditForm', () => {
  it('sends the whole form and keeps texts of locales it does not show', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { changedFields: ['sellerSku'] } });
    mount();
    fireEvent.change(screen.getByLabelText(/Your SKU/), { target: { value: 'OIL-2' } });
    fireEvent.change(screen.getByLabelText(/Description \(ar\)/), { target: { value: ' زيت ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save offer' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'catalog/seller/offers/o1',
      {
        sellerSku: 'OIL-2',
        conditionCode: 'new',
        description: { fr: 'Pressée à froid', 'en-AU': 'Cold pressed', ar: 'زيت' },
      },
      'csrf',
    );
    await expectToast('Offer saved.');
  });

  it('records the handling on its own route, and only when it changed', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { changedFields: ['handling'] } });
    mount();
    const handling = screen.getByLabelText<HTMLSelectElement>('Handling');
    expect(handling.value).toBe('');
    fireEvent.change(handling, { target: { value: 'FRESH' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save offer' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'catalog/seller/offers/o1/handling',
      { handling: 'FRESH' },
      'csrf',
    );
    await expectToast('Offer saved.');
  });

  it('says when leaving Sealed original withdrew the sealed-pack statement', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { changedFields: ['handling', 'attestation'] },
    });
    mount();
    fireEvent.change(screen.getByLabelText('Handling'), { target: { value: 'REPACKED' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save offer' }));
    await expectToast(/sealed-pack statement was withdrawn/, 'info');
  });

  it('keeps a handling the server refused as an unsaved change', async () => {
    call
      .mockResolvedValueOnce({ ok: true, status: 200, body: { changedFields: ['sellerSku'] } })
      .mockResolvedValueOnce({ ok: false, failure: { status: 409, code: 'conflict.stale' } });
    mount();
    fireEvent.change(screen.getByLabelText(/Your SKU/), { target: { value: 'OIL-2' } });
    fireEvent.change(screen.getByLabelText('Handling'), { target: { value: 'REPACKED' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save offer' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByText('The offer changed somewhere else. Reload the page and try again.'),
    ).toBeTruthy();
    // The SKU was saved; the handling still waits for Save.
    expect(screen.getByRole('button', { name: 'Save offer' })).toBeTruthy();
    expect(screen.getByLabelText<HTMLSelectElement>('Handling').value).toBe('REPACKED');
  });

  it('shows a taken SKU on the field', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'offer.sku-taken' },
    });
    mount();
    fireEvent.change(screen.getByLabelText(/Your SKU/), { target: { value: 'OIL-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save offer' }));
    expect(await screen.findAllByText(/already have an open offer/)).not.toHaveLength(0);
  });

  it('sends a signed-out seller to the session-ended page', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 401, code: 'session.invalid' } });
    mount();
    fireEvent.change(screen.getByLabelText(/Your SKU/), { target: { value: 'OIL-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save offer' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
    // The redirect leaves quietly: the leave prompt is off.
    const quiet = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(quiet);
    expect(quiet.defaultPrevented).toBe(false);
  });
  it('shows the save bar only after a change, and Discard puts the saved values back', () => {
    mount();
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    const sku = screen.getByLabelText<HTMLInputElement>(/Your SKU/);
    const before = sku.value;
    fireEvent.change(sku, { target: { value: 'OIL-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(sku.value).toBe(before);
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });

  it('asks before unload with a change, and not after it is saved', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { changedFields: ['sellerSku'] } });
    mount();
    fireEvent.change(screen.getByLabelText(/Your SKU/), { target: { value: 'OIL-2' } });
    const asked = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(asked);
    expect(asked.defaultPrevented).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save offer' }));
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull(),
    );
    const quiet = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(quiet);
    expect(quiet.defaultPrevented).toBe(false);
  });
});

describe('offer edit helpers', () => {
  it('drops cleared locales and keeps unshown ones', () => {
    expect(descriptionWith({ fr: 'x', a: 'old' }, { a: ' ', b: 'new' }, ['a', 'b'])).toEqual({
      fr: 'x',
      b: 'new',
    });
  });
  it('names offer-specific codes and falls back to the create mapping', () => {
    expect(offerEditProblemOf({ status: 409, code: 'offer.not-editable' }).form).toBe(
      'catalog.offer-edit.error.not-editable',
    );
    expect(offerEditProblemOf({ status: 422, code: 'claim-text.refused' }).fields).toEqual({
      description: 'catalog.offer-edit.error.claim-text',
    });
    // A description with a word that is not allowed, by locale (unified blocked words phase 4).
    expect(
      offerEditProblemOf({
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'description.en', code: 'blocked-term' }] },
      }).fields,
    ).toEqual({ 'description.en': 'catalog.create.validation.blocked-term' });
    expect(offerEditProblemOf({ status: 429, code: 'request.throttled' }).form).toBe(
      'catalog.create.error.throttled',
    );
  });
});
