// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { ScanDialog } from './scan-dialog.tsx';
import { scanHitHref } from './types.ts';

const call = vi.mocked(callApi);
const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, body } as never);

const SELLER = '0190a000-0000-7000-8000-0000000000a1';
const OFFER = '0190a000-0000-7000-8000-0000000000b1';
const BUYER = '0190a000-0000-7000-8000-0000000000c1';
const SOURCES = [
  { kind: 'store-name', label: 'Store names' },
  { kind: 'customer-name', label: 'Buyer names' },
];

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

function mount() {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ScanDialog csrfToken="csrf-1" onClose={vi.fn()} />
    </NextIntlClientProvider>,
  );
}

describe('scan existing content', () => {
  it('reads every source page by page and lists the records with a link, never a text', async () => {
    call.mockImplementation((_method, _path, body) => {
      const sent = body as { source?: string; after?: string };
      if (sent.source === undefined) return ok({ sources: SOURCES, page: null });
      if (sent.source === 'store-name' && sent.after === undefined) {
        return ok({
          sources: SOURCES,
          page: {
            source: 'store-name',
            scanned: 200,
            hits: [
              {
                kind: 'store-name',
                recordId: SELLER,
                sellerId: SELLER,
                field: 'storeName',
                categories: [{ id: 'c1', name: 'Profanity' }],
              },
            ],
            next: 'cursor-1',
          },
        });
      }
      if (sent.source === 'store-name') {
        return ok({
          sources: SOURCES,
          page: { source: 'store-name', scanned: 50, hits: [], next: null },
        });
      }
      return ok({
        sources: SOURCES,
        page: {
          source: 'customer-name',
          scanned: 30,
          hits: [
            {
              kind: 'customer-name',
              recordId: BUYER,
              sellerId: null,
              field: 'displayName',
              categories: [],
            },
          ],
          next: null,
        },
      });
    });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Start scan' }));
    expect(
      await screen.findByText(/Scan finished: 280 records read, 2 records hold a listed word/),
    ).toBeTruthy();
    expect(screen.getByText('Profanity')).toBeTruthy();
    expect(screen.getByText('No category')).toBeTruthy();
    const links = screen.getAllByRole('link', { name: 'Open' });
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      `/sellers/${SELLER}`,
      `/customers/${BUYER}`,
    ]);
    // The second page of a source is asked for with the cursor of the first.
    expect(call).toHaveBeenCalledWith(
      'POST',
      'settings/admin/content/blocked-words/scan',
      { source: 'store-name', after: 'cursor-1' },
      'csrf-1',
    );
    expect(screen.getByRole('button', { name: 'Scan again' })).toBeTruthy();
  });

  it('says so when no record holds a word', async () => {
    call.mockImplementation((_m, _p, body) =>
      (body as { source?: string }).source === undefined
        ? ok({ sources: [SOURCES[0]], page: null })
        : ok({ sources: [], page: { source: 'store-name', scanned: 3, hits: [], next: null } }),
    );
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Start scan' }));
    expect(await screen.findByText('No record holds a word of the live list.')).toBeTruthy();
  });

  it('shows a failure and lets the admin try again', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 500 } } as never);
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Start scan' }));
    await waitFor(() =>
      expect(screen.getByText('The scan could not finish. Try again.')).toBeTruthy(),
    );
    expect(screen.getByRole('button', { name: 'Scan again' })).toBeTruthy();
  });
});

describe('scanHitHref', () => {
  it('links a store name and an Offer to the seller page and a buyer name to the customer page', () => {
    const base = { sellerId: null, field: 'x', categories: [] };
    expect(scanHitHref({ ...base, kind: 'store-name', recordId: SELLER })).toBe(
      `/sellers/${SELLER}`,
    );
    expect(
      scanHitHref({ ...base, kind: 'offer-description', recordId: OFFER, sellerId: SELLER }),
    ).toBe(`/sellers/${SELLER}`);
    expect(scanHitHref({ ...base, kind: 'customer-name', recordId: BUYER })).toBe(
      `/customers/${BUYER}`,
    );
    expect(scanHitHref({ ...base, kind: 'offer-description', recordId: OFFER })).toBeNull();
  });
});
