// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { callApi } from '../api/client.ts';
import { CulturesCard } from './cultures-card.tsx';
import type { SellerCulture } from './cultures-types.ts';

const call = vi.mocked(callApi);
const SELLER = '0190a000-0000-7000-8000-000000000009';
const CULTURE = '0190a000-0000-7000-8000-0000000000c1';
const base: SellerCulture = {
  cultureId: CULTURE,
  cultureCode: 'halal',
  names: { 'en-AU': 'Halal' },
  cultureStatus: 'active',
  requiredCertificationType: 'halal',
  status: 'requested',
  reason: null,
  requestedAt: '2026-12-01T01:00:00Z',
  decidedAt: null,
  needsCertificate: true,
  certificate: 'held',
  version: 1,
};
const view = (cultures: SellerCulture[] | null, canDecide = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <CulturesCard sellerId={SELLER} cultures={cultures} canDecide={canDecide} csrfToken="tok" />
    </NextIntlClientProvider>,
  );

beforeEach(() => call.mockReset());
afterEach(cleanup);

describe('Cultures card', () => {
  it('lists a waiting request with its certificate state', () => {
    view([base]);
    expect(screen.getByText('Halal')).toBeTruthy();
    expect(screen.getByText('Waiting')).toBeTruthy();
    expect(screen.getByText('Holds a valid halal certificate.')).toBeTruthy();
  });

  it('approves with the decision body', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    view([base]);
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await vi.waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `sellers/admin/${SELLER}/cultures/${CULTURE}/decision`,
        { decision: 'approve' },
        'tok',
      ),
    );
  });

  it('blocks approval while the seller holds no certificate', () => {
    view([{ ...base, certificate: 'missing' }]);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Approve' }).disabled).toBe(true);
    expect(screen.getByText(/seller holds none/)).toBeTruthy();
  });

  it('rejects only with a reason', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    view([base]);
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Reject culture' });
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'No evidence' } });
    fireEvent.click(submit);
    await vi.waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `sellers/admin/${SELLER}/cultures/${CULTURE}/decision`,
        { decision: 'reject', reason: 'No evidence' },
        'tok',
      ),
    );
  });

  it('shows a refusal from the API', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'culture.certificate-required' },
    });
    view([base]);
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText(/needs a valid certificate of the required type/)).toBeTruthy();
  });

  it('offers no buttons without the decide key, and says when unreadable', () => {
    view([base], false);
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    cleanup();
    view(null);
    expect(screen.getByText('The cultures could not be read.')).toBeTruthy();
  });
});
