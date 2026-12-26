// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import {
  parseVersionPage,
  ProductRevisions,
  type ProductVersionEntry,
} from './product-revisions.tsx';

const call = vi.mocked(callApi);
const assign = vi.fn();
const PRODUCT = '01990000-0000-7000-8000-000000000100';
const R = (n: number) => `01990000-0000-7000-8000-${(0x1000 + n).toString(16).padStart(12, '0')}`;

function entry(no: number, over: Partial<ProductVersionEntry> = {}): ProductVersionEntry {
  return {
    revisionId: R(no),
    no,
    kind: 'submission',
    at: '2026-12-18T10:45:00Z',
    by: { kind: 'member', displayName: 'Ali R.' },
    reasons: [],
    current: null,
    decision: null,
    ...over,
  };
}
const page = (items: ProductVersionEntry[], next: number | null, total: number) =>
  ({ ok: true, status: 200, body: { items, next, total } }) as const;

const mount = () =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <ProductRevisions productId={PRODUCT} />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, 'location', { value: { assign }, writable: true });
});
afterEach(cleanup);

describe('ProductRevisions (seller)', () => {
  it('lists the versions newest first, naming the team and never an admin', async () => {
    call.mockResolvedValueOnce(
      page(
        [
          entry(3, { current: 'pending', reasons: ['name', 'image-added-or-replaced'] }),
          entry(2, {
            kind: 'tax-override',
            by: { kind: 'platform', displayName: null },
            current: 'published',
          }),
          entry(1, {
            reasons: ['never-published'],
            by: { kind: 'member', displayName: null },
            decision: {
              outcome: 'changes-requested',
              reasonCode: 'photos',
              at: '2026-12-16T09:00:00Z',
              by: { kind: 'platform', displayName: null },
            },
          }),
        ],
        null,
        3,
      ),
    );
    mount();
    const newest = await screen.findByRole('button', { name: /Version 3/ });
    expect(call).toHaveBeenCalledWith(
      'GET',
      `catalog/seller/products/${PRODUCT}/revision-history?limit=20`,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'History' })).toBeTruthy();
    expect(newest.getAttribute('aria-expanded')).toBe('true');
    expect(newest.textContent).toContain('Changed: name, new photos');
    expect(newest.textContent).toContain('Ali R.');
    expect(newest.textContent).toContain('Waiting for review');
    // The open card never shows an empty body: the waiting state is its decision.
    expect(screen.getByText('Not decided yet', { selector: 'dd' })).toBeTruthy();

    const override = screen.getByRole('button', { name: /Version 2/ });
    expect(override.getAttribute('aria-expanded')).toBe('false');
    expect(override.textContent).toContain('Tax category set');
    expect(override.textContent).toContain('Mondapac team');
    expect(override.textContent).toContain('Live');

    const first = screen.getByRole('button', { name: /Version 1/ });
    expect(first.textContent).toContain('Created');
    expect(first.textContent).toContain('Former team member');
    fireEvent.click(first);
    const sentBack = screen.getByText('Sent back by the Mondapac team', { selector: 'dd' });
    expect(sentBack.querySelector('time')?.className).toContain('whitespace-nowrap');
    expect(screen.getByText('The photos need changes')).toBeTruthy();
    expect(screen.getByText('Showing 3 of 3 versions')).toBeTruthy();
  });

  it('words a team not yet named, a withdrawal and an unknown reason', async () => {
    call.mockResolvedValueOnce(
      page(
        [
          entry(2, {
            by: { kind: 'team', displayName: null },
            decision: {
              outcome: 'superseded',
              publishKind: null,
              supersededCause: 'withdrawn',
              reasonCode: null,
              at: '2026-12-18T11:00:00Z',
              by: { kind: 'team', displayName: null },
            },
          }),
          entry(1, {
            decision: {
              outcome: 'changes-requested',
              publishKind: null,
              supersededCause: null,
              reasonCode: 'something-new',
              at: '2026-12-17T11:00:00Z',
              by: { kind: 'platform', displayName: null },
            },
          }),
        ],
        null,
        2,
      ),
    );
    mount();
    const newest = await screen.findByRole('button', { name: /Version 2/ });
    expect(newest.textContent).toContain('Your team');
    expect(screen.getByText('Withdrawn by your team', { selector: 'dd' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Version 1/ }));
    expect(screen.getByText('A problem we explained in the email we sent you')).toBeTruthy();
  });

  it('pages with Show older and says when an older page fails', async () => {
    call.mockResolvedValueOnce(page([entry(30)], 30, 40));
    mount();
    await screen.findByText('Version 30');
    call.mockResolvedValueOnce({ ok: false, failure: { status: 0, code: 'network' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show older' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    call.mockResolvedValueOnce(page([entry(29)], null, 40));
    fireEvent.click(screen.getByRole('button', { name: 'Show older' }));
    await screen.findByText('Version 29');
    expect(call).toHaveBeenLastCalledWith(
      'GET',
      `catalog/seller/products/${PRODUCT}/revision-history?limit=20&before=30`,
    );
    expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull();
  });

  it('shows an error with Try again, and the empty state', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { items: 'nope' } });
    mount();
    await screen.findByText('The history could not be loaded.');
    call.mockResolvedValueOnce(page([], null, 0));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText(/^No versions yet/);
  });

  it('sends a signed-out seller to the session-ended page', async () => {
    call.mockResolvedValueOnce({ ok: false, failure: { status: 401, code: 'session.invalid' } });
    mount();
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
  });

  it('refuses a malformed answer', () => {
    expect(parseVersionPage({ items: [entry(1)], next: null, total: 1 })).not.toBeNull();
    expect(
      parseVersionPage({ items: [entry(1, { current: 'x' as never })], next: null, total: 1 }),
    ).toBeNull();
    expect(parseVersionPage({ items: [], next: null })).toBeNull();
  });

  it('says what a tax correction changed and why, and refuses one it cannot read', async () => {
    const taxCorrection = {
      fromTaxCode: 'gst_free',
      toTaxCode: 'zz_standard',
      reason: 'Sold as a drink.',
    };
    call.mockResolvedValueOnce(page([entry(2, { kind: 'tax-override', taxCorrection })], null, 1));
    mount();
    await screen.findByRole('button', { name: /Version 2/ });
    expect(screen.getByText('GST-free to Zz standard', { selector: 'dd' })).toBeTruthy();
    expect(screen.getByText('Why', { selector: 'dt' })).toBeTruthy();
    expect(screen.getByText('Sold as a drink.', { selector: 'dd' })).toBeTruthy();

    const broken = { ...entry(2), taxCorrection: { ...taxCorrection, reason: null } };
    expect(parseVersionPage({ items: [broken], next: null, total: 1 })).toBeNull();
    const none = { ...entry(2), taxCorrection: null };
    expect(parseVersionPage({ items: [none], next: null, total: 1 })).not.toBeNull();
  });
});
