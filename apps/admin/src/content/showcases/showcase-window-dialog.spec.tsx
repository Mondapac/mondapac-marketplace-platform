// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { ShowcaseWindowDialog } from './showcase-window-dialog.tsx';
import type { ShowcaseDetail } from './showcase-types.ts';

const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-0000000000a1';

const live: ShowcaseDetail = {
  id: ID,
  content: 'product',
  internalName: 'Deals',
  status: 'live',
  hasDraft: false,
  startsAt: '2026-12-20T00:00:00Z',
  endsAt: null,
  draft: null,
  live: null,
  checks: [],
  usedOn: [],
};

const mount = (onDone = vi.fn(), onClose = vi.fn()) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ShowcaseWindowDialog
        showcase={live}
        zone="Australia/Brisbane"
        csrfToken="t"
        onClose={onClose}
        onDone={onDone}
      />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('change the window of a published showcase', () => {
  it('sends the window as instants on the zone clock', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: live });
    const onDone = vi.fn();
    mount(onDone);
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '2026-12-31T10:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save window' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(call.mock.calls[0]).toEqual([
      'PUT',
      `storefront/admin/showcases/${ID}/window`,
      {
        startsAt: '2026-12-20T00:00:00.000Z',
        endsAt: '2026-12-31T00:00:00.000Z',
        recurrence: null,
      },
      't',
    ]);
  });

  it('refuses an end that is not after the start without asking the API', () => {
    mount();
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '2026-12-19T10:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save window' }));
    expect(screen.getByText('The end must be after the start.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('says so when the showcase changed meanwhile (409) and when the key is missing (403)', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'storefront.showcase-ended' },
    });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Save window' }));
    expect(await screen.findByText(/changed|ended|no longer/iu)).toBeTruthy();
    cleanup();
    call.mockResolvedValueOnce({ ok: false, failure: { status: 403, code: 'access.denied' } });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Save window' }));
    expect(await screen.findByText(/not allowed|permission|denied/iu)).toBeTruthy();
  });

  it('sends a weekly repeat with the window and asks for an end date first', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: live });
    mount();
    fireEvent.click(screen.getByRole('switch', { name: 'Repeat weekly' }));
    fireEvent.click(screen.getByLabelText('Saturday'));
    fireEvent.click(screen.getByRole('button', { name: 'Save window' }));
    expect(screen.getByText('A weekly repeat needs an end date.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '2027-01-31T00:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save window' }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(call.mock.calls[0]?.[2]).toMatchObject({
      recurrence: { preset: 'custom', days: [6], from: '09:00', to: '17:00' },
    });
  });
});
