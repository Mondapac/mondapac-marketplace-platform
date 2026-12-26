// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import {
  parseRevisionPage,
  ProductRevisions,
  type ProductRevisionEntry,
} from './product-revisions.tsx';

const call = vi.mocked(callApi);
const assign = vi.fn();
const PRODUCT = '01990000-0000-7000-8000-000000000100';
const R = (n: number) => `01990000-0000-7000-8000-${(0x1000 + n).toString(16).padStart(12, '0')}`;

function entry(no: number, over: Partial<ProductRevisionEntry> = {}): ProductRevisionEntry {
  return {
    revisionId: R(no),
    no,
    kind: 'submission',
    at: '2026-12-18T10:45:00Z',
    by: { kind: 'seller', displayName: null },
    actingAs: false,
    reasons: [],
    current: null,
    decision: null,
    ...over,
  };
}

const page = (items: ProductRevisionEntry[], next: number | null, total: number) =>
  ({ ok: true, status: 200, body: { items, next, total } }) as const;

function mount(thisRevision = R(3), storeName: string | null = 'Cedar Lane', hasPublished = true) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <ProductRevisions
        productId={PRODUCT}
        thisRevisionId={thisRevision}
        storeName={storeName}
        hasPublished={hasPublished}
      />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, 'location', { value: { assign }, writable: true });
});
afterEach(cleanup);

describe('ProductRevisions', () => {
  it('shows each revision as a card: the newest open, who and when, what changed and the decision', async () => {
    call.mockResolvedValueOnce(
      page(
        [
          entry(3, { current: 'pending', reasons: ['name', 'primary-image', 'approval-required'] }),
          entry(2, {
            current: 'published',
            by: { kind: 'member', displayName: 'Sara K.' },
            actingAs: true,
            decision: {
              outcome: 'published',
              publishKind: 'reviewed',
              supersededCause: null,
              reasonCode: null,
              at: '2026-12-17T09:00:00Z',
              by: { kind: 'member', displayName: 'Dana P.' },
            },
          }),
          entry(1, {
            reasons: ['never-published'],
            decision: {
              outcome: 'changes-requested',
              publishKind: null,
              supersededCause: null,
              reasonCode: 'photos',
              at: '2026-12-16T09:00:00Z',
              by: { kind: 'member', displayName: null },
            },
          }),
        ],
        null,
        3,
      ),
    );
    mount();
    await screen.findByText('Revision 3');
    expect(call).toHaveBeenCalledWith(
      'GET',
      `catalog/admin/products/${PRODUCT}/revision-history?limit=20`,
    );
    const cards = screen.getAllByRole('button', { expanded: true });
    // Only the newest is open.
    expect(cards).toHaveLength(1);
    expect(cards[0]!.textContent).toContain('Revision 3');
    expect(cards[0]!.textContent).toContain('Changed: name, main photo');
    expect(cards[0]!.textContent).not.toContain('pproval');
    expect(cards[0]!.textContent).toContain('Cedar Lane');
    // One label beside the title: this page's revision; its waiting state moves into the card.
    expect(within(cards[0]!).getByText('This version')).toBeTruthy();
    expect(within(cards[0]!).queryByText('Waiting for review')).toBeNull();
    expect(screen.getByText('Not decided yet', { selector: 'dd' })).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Revisions of this product' }).tagName).toBe('OL');
    // The page's own version links nowhere.
    expect(screen.queryByRole('link', { name: 'Compare with published' })).toBeNull();

    const second = screen.getByRole('button', { name: /Revision 2/ });
    expect(second.textContent).toContain('Sara K. for the seller');
    expect(second.textContent).toContain('Live');
    fireEvent.click(second);
    const published = screen.getByText('Published by Dana P.', { selector: 'dd' });
    expect(published.querySelector('time')?.className).toContain('whitespace-nowrap');
    // The live one is what the others compare with: no link on it either.
    expect(screen.queryByRole('link', { name: 'Compare with published' })).toBeNull();

    const first = screen.getByRole('button', { name: /Revision 1/ });
    expect(first.textContent).toContain('Created');
    expect(first.textContent).toContain('Sent back');
    fireEvent.click(first);
    expect(screen.getByText('Sent back by a former admin', { selector: 'dd' })).toBeTruthy();
    expect(screen.getByText('Photos')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Compare with published' }).getAttribute('href')).toBe(
      `/review/products/${PRODUCT}/revisions/${R(1)}`,
    );
    expect(screen.getByText('Showing 3 of 3 revisions')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull();
  });

  it('pages twenty at a time with Show older, keeping the rows when an older page fails', async () => {
    const newest = Array.from({ length: 20 }, (_, index) => entry(45 - index));
    call.mockResolvedValueOnce(page(newest, 26, 45));
    mount();
    await screen.findByText('Revision 45');
    expect(screen.getByText('Showing 20 of 45 revisions')).toBeTruthy();
    call.mockResolvedValueOnce({ ok: false, failure: { status: 503, code: 'access.unavailable' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show older' }));
    await screen.findByRole('alert');
    expect(screen.getByText('Revision 45')).toBeTruthy();
    call.mockResolvedValueOnce(page([entry(25)], 25, 45));
    fireEvent.click(screen.getByRole('button', { name: 'Show older' }));
    await screen.findByText('Revision 25');
    expect(call).toHaveBeenLastCalledWith(
      'GET',
      `catalog/admin/products/${PRODUCT}/revision-history?limit=20&before=26`,
    );
  });

  it('shows the loading state, then an error with Try again', async () => {
    let answer: (value: unknown) => void = () => undefined;
    call.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)) as never);
    mount();
    expect(screen.getByRole('status', { name: 'Loading the history' })).toBeTruthy();
    answer({ ok: false, failure: { status: 503, code: 'access.unavailable' } });
    await screen.findByText('The history could not be loaded.');
    call.mockResolvedValueOnce(page([], null, 0));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('No history yet.');
  });

  it('sends a signed-out reader to the session-ended page', async () => {
    call.mockResolvedValueOnce({ ok: false, failure: { status: 401, code: 'session.invalid' } });
    mount();
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
  });

  it('words the shop without a store name, an override and a system decision', async () => {
    call.mockResolvedValueOnce(
      page(
        [
          entry(2, {
            kind: 'tax-override',
            by: { kind: 'member', displayName: 'Sara K.' },
            decision: {
              outcome: 'superseded',
              publishKind: null,
              supersededCause: 'resubmitted',
              reasonCode: null,
              at: '2026-12-18T11:00:00Z',
              by: { kind: 'system', displayName: null },
            },
          }),
          entry(1),
        ],
        null,
        2,
      ),
    );
    mount(R(9), null);
    const card = await screen.findByRole('button', { name: /Revision 2/ });
    expect(card.textContent).toContain('Tax category set');
    expect(screen.getByText('Replaced by a newer revision', { selector: 'dd' })).toBeTruthy();
    // No Kind fact: the summary already says it.
    expect(screen.queryByText('Kind')).toBeNull();
    const oldest = screen.getByRole('button', { name: /Revision 1/ });
    expect(within(oldest).getByText('The seller')).toBeTruthy();
  });

  it('words an automatic publication and a seller withdrawal, and hides Compare with nothing published', async () => {
    call.mockResolvedValueOnce(
      page(
        [
          entry(2, {
            reasons: ['axis-added'],
            decision: {
              outcome: 'superseded',
              publishKind: null,
              supersededCause: 'withdrawn',
              reasonCode: null,
              at: '2026-12-18T11:00:00Z',
              by: { kind: 'seller', displayName: null },
            },
          }),
          entry(1, {
            decision: {
              outcome: 'published',
              publishKind: 'auto',
              supersededCause: null,
              reasonCode: null,
              at: '2026-12-17T11:00:00Z',
              by: { kind: 'system', displayName: null },
            },
          }),
        ],
        null,
        2,
      ),
    );
    mount(R(9), 'Cedar Lane', false);
    const card = await screen.findByRole('button', { name: /Revision 2/ });
    expect(card.textContent).toContain('Changed: new variant options');
    expect(screen.getByText('Withdrawn by Cedar Lane', { selector: 'dd' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Revision 1/ }));
    expect(screen.getByText('Published automatically', { selector: 'dd' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Compare with published' })).toBeNull();
  });
});

describe('parseRevisionPage', () => {
  it('refuses a malformed answer', () => {
    expect(parseRevisionPage(null)).toBeNull();
    expect(parseRevisionPage({ items: [{}], next: null, total: 1 })).toBeNull();
    expect(
      parseRevisionPage({
        items: [entry(1, { by: { kind: 'admin' } as never })],
        next: null,
        total: 1,
      }),
    ).toBeNull();
    expect(parseRevisionPage({ items: [entry(1)], next: 'x', total: 1 })).toBeNull();
    expect(parseRevisionPage({ items: [entry(1)], next: null, total: 1 })).not.toBeNull();
  });

  it('says what a tax correction changed and why, and refuses one it cannot read', async () => {
    const taxCorrection = {
      fromTaxCode: 'gst_free',
      toTaxCode: 'zz_standard',
      reason: 'Sold as a drink.',
    };
    call.mockResolvedValueOnce(page([entry(2, { kind: 'tax-override', taxCorrection })], null, 1));
    mount();
    await screen.findByRole('button', { name: /Revision 2/ });
    expect(screen.getByText('GST-free to Zz standard', { selector: 'dd' })).toBeTruthy();
    expect(screen.getByText('Why', { selector: 'dt' })).toBeTruthy();
    expect(screen.getByText('Sold as a drink.', { selector: 'dd' })).toBeTruthy();

    const broken = { ...entry(2), taxCorrection: { ...taxCorrection, reason: null } };
    expect(parseRevisionPage({ items: [broken], next: null, total: 1 })).toBeNull();
    const none = { ...entry(2), taxCorrection: null };
    expect(parseRevisionPage({ items: [none], next: null, total: 1 })).not.toBeNull();
  });
});
