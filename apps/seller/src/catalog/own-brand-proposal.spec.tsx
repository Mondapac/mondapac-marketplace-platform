// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { OwnBrandProposal, type OwnProposals } from './own-brand-proposal.tsx';

// Under the seller's Brand field (brands v2 phase 4): the own-brand switch that saves at once,
// Propose this brand…, and where the seller's proposals stand.

const PRODUCT = '0190a000-0000-7000-8000-0000000000a1';
const ok = <T,>(body: T) => ({ ok: true as const, status: 200, body });
const LIST: OwnProposals = {
  items: [
    {
      id: '0190a000-0000-7000-8000-0000000000c1',
      name: 'Old Label',
      status: 'turned-down',
      reason: 'Not a brand name',
      proposedAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-02T00:00:00Z',
    },
  ],
  openCount: 0,
  maxOpen: 5,
  hasOwnBrandProduct: true,
};

beforeAll(() => {
  // jsdom has no <dialog> methods.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  cleanup();
  vi.mocked(callApi).mockReset();
});

const view = (ownBrand: boolean | null, brandText: string) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <OwnBrandProposal
        productId={PRODUCT}
        csrfToken="csrf-1"
        ownBrand={ownBrand}
        brandText={brandText}
      />
    </NextIntlClientProvider>,
  );

describe('own brand under the seller Brand field', () => {
  it('shows nothing when the product read has no flag', () => {
    const { container } = view(null, 'Acme');
    expect(container.textContent).toBe('');
  });

  it('saves the switch at once and then lists the proposals', async () => {
    vi.mocked(callApi).mockImplementation((method) =>
      Promise.resolve(method === 'PUT' ? ok({ productId: PRODUCT, ownBrand: true }) : ok(LIST)),
    );
    view(false, 'My Label');
    expect(screen.queryByRole('button', { name: 'Propose this brand…' })).toBeNull();
    fireEvent.click(screen.getByRole('switch', { name: /This is my own brand/ }));
    await act(() => Promise.resolve());
    expect(vi.mocked(callApi)).toHaveBeenCalledWith(
      'PUT',
      `catalog/seller/products/${PRODUCT}/own-brand`,
      { ownBrand: true },
      'csrf-1',
    );
    expect(vi.mocked(callApi)).toHaveBeenCalledWith('GET', 'catalog/seller/brands');
    expect(screen.getByRole('button', { name: 'Propose this brand…' })).toBeTruthy();
    expect(
      screen.getByText('Your proposal Old Label was turned down. Reason: Not a brand name'),
    ).toBeTruthy();
  });

  it('says so when the proposals cannot be read', async () => {
    vi.mocked(callApi).mockResolvedValue({
      ok: false,
      status: 503,
      failure: { code: 'access.unavailable', message: 'down' },
    } as never);
    view(true, 'My Label');
    await act(() => Promise.resolve());
    expect(
      screen.getByText('Your brand proposals could not be loaded. Reload the page to see them.'),
    ).toBeTruthy();
  });

  it('proposes the typed name and then shows it waiting', async () => {
    let listed = LIST;
    vi.mocked(callApi).mockImplementation((method, path, body) => {
      if (method === 'POST') {
        expect(path).toBe('catalog/seller/brands');
        expect(body).toEqual({ name: 'My Label' });
        listed = {
          ...LIST,
          openCount: 1,
          items: [
            {
              id: '0190a000-0000-7000-8000-0000000000c2',
              name: 'My Label',
              status: 'waiting',
              reason: null,
              proposedAt: '2026-12-19T00:00:00Z',
              updatedAt: '2026-12-19T00:00:00Z',
            },
            ...LIST.items,
          ],
        };
        return Promise.resolve(ok({ brandId: 'x', slug: 'my-label', status: 'draft' }));
      }
      return Promise.resolve(ok(listed));
    });
    view(true, '  My   Label ');
    await act(() => Promise.resolve());
    fireEvent.click(screen.getByRole('button', { name: 'Propose this brand…' }));
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Brand name' }).value).toBe(
      'My Label',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Send proposal' }));
    await act(() => Promise.resolve());
    expect(
      screen.getByText('Proposal sent. Your proposal My Label is waiting for review.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Propose this brand…' })).toBeNull();
  });

  it('names the look-alike brand when the proposal is refused', async () => {
    vi.mocked(callApi).mockImplementation((method) =>
      Promise.resolve(
        method === 'POST'
          ? {
              ok: false as const,
              failure: {
                status: 409,
                code: 'brand.near-duplicate',
                details: { brands: [{ id: 'b', slug: 'acme-tea', name: 'Acme Tea' }] },
              },
            }
          : ok(LIST),
      ),
    );
    view(true, 'ACME tea');
    await act(() => Promise.resolve());
    fireEvent.click(screen.getByRole('button', { name: 'Propose this brand…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send proposal' }));
    await act(() => Promise.resolve());
    expect(screen.getByRole('alert').textContent).toContain('Acme Tea');
  });

  it('says that the look-alike waits for review when the API names no listed brand', async () => {
    vi.mocked(callApi).mockImplementation((method) =>
      Promise.resolve(
        method === 'POST'
          ? {
              ok: false as const,
              failure: { status: 409, code: 'brand.near-duplicate', details: { brands: [] } },
            }
          : ok(LIST),
      ),
    );
    view(true, 'ACME tea');
    await act(() => Promise.resolve());
    fireEvent.click(screen.getByRole('button', { name: 'Propose this brand…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send proposal' }));
    await act(() => Promise.resolve());
    expect(screen.getByRole('alert').textContent).toContain('is already waiting for review');
  });

  it('stops proposing at the limit', async () => {
    vi.mocked(callApi).mockResolvedValue(ok({ ...LIST, openCount: 5 }));
    view(true, 'New Label');
    await act(() => Promise.resolve());
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Propose this brand…' }).disabled,
    ).toBe(true);
    expect(screen.getByText(/You have 5 proposals waiting/)).toBeTruthy();
  });
});
