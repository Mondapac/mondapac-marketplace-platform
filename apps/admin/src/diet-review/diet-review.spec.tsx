// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const { inner } = vi.hoisted(() => ({
  inner: vi.fn<(method: string, path: string, ...rest: unknown[]) => Promise<unknown>>(),
}));
vi.mock('../api/client.ts', () => ({
  callApi: (method: string, path: string, ...rest: unknown[]) => {
    if (method === 'GET' && path.startsWith('lists/admin/saved-filters')) {
      return Promise.resolve({ ok: true, status: 200, body: { items: [], canShare: true } });
    }
    return inner(method, path, ...rest);
  },
}));

import { DietReviewQueue } from './queue.tsx';
import type { DietReviewDetail, DietReviewRow } from './types.ts';

const call = inner;
const SELLER = '0190a000-0000-7000-8000-0000000000f1';
const rowId = (n: number) => `0190a000-0000-7000-8000-00000000040${n}`;
const row = (n: number, over: Partial<DietReviewRow> = {}): DietReviewRow => ({
  id: rowId(n),
  version: 1,
  status: 'open',
  reasons: ['legal-claim', 'high-risk-allergen'],
  productId: `0190a000-0000-7000-8000-00000000020${n}`,
  productCode: `P0000000${n}`,
  productName: `Rice crackers ${n}`,
  scope: 'seller',
  sellerId: SELLER,
  storeName: 'Rice Co',
  openedAt: '2026-12-19T10:00:00.000Z',
  decidedAt: null,
  rejectReason: null,
  ...over,
});
const detail = (base: DietReviewRow, over: Partial<DietReviewDetail> = {}): DietReviewDetail => ({
  ...base,
  facts: {
    diet: ['gluten-free'],
    contains: ['soy'],
    mayContain: ['sesame'],
    statementComplete: true,
    basis: 'per-100g',
    nutrition: { energy: 1650, protein: 8.2, sodium: 120 },
    ingredients: 'Rice, soy sauce (soy), salt',
    energyMismatch: true,
  },
  note: null,
  ...over,
});
const page = (items: DietReviewRow[]) =>
  ({
    ok: true,
    status: 200,
    body: {
      items,
      total: items.length,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      hasNext: false,
      totalOpen: 4,
      searchCapped: false,
      sellers: [{ sellerId: SELLER, storeName: 'Rice Co' }],
      sellersCapped: false,
    },
  }) as never;

const NAMES = {
  allergens: { soy: 'Soy', sesame: 'Sesame' },
  diets: { 'gluten-free': 'Gluten free' },
};

function mount(canApprove = true) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <DietReviewQueue
        paging="pages"
        accountId="0190a000-0000-7000-8000-000000000099"
        marketId="AU"
        csrfToken="csrf"
        zone="Australia/Brisbane"
        canApprove={canApprove}
        names={NAMES}
      />
    </NextIntlClientProvider>,
  );
}
const reads = () =>
  call.mock.calls.filter(
    ([m, path]) => m === 'GET' && path.startsWith('catalog/admin/diet-reviews?'),
  );
const writes = () => call.mock.calls.filter(([m]) => m === 'POST');

function serve(
  rows: DietReviewRow[],
  posts: Record<string, unknown> = {},
  over: Partial<DietReviewDetail> = {},
) {
  call.mockImplementation((method: string, path: string) => {
    if (method === 'POST') {
      const suffix = Object.keys(posts).find((key) => path.endsWith(key));
      return Promise.resolve(
        suffix === undefined ? { ok: true, status: 200, body: {} } : posts[suffix],
      );
    }
    if (path.startsWith('catalog/admin/diet-reviews?')) return Promise.resolve(page(rows));
    if (path.startsWith('catalog/admin/diet-reviews/')) {
      const found = rows.find((each) => each.id === path.split('/').pop());
      return Promise.resolve(
        found === undefined
          ? { ok: false, failure: { status: 404, code: 'diet-review.not-found' } }
          : { ok: true, status: 200, body: detail(found, over) },
      );
    }
    return Promise.resolve({ ok: false, failure: { status: 404, code: 'x' } });
  });
}
async function openDrawer(): Promise<HTMLElement> {
  return waitFor(() => {
    const open = [...document.querySelectorAll<HTMLElement>('dialog[open]')];
    if (open.length === 0) throw new Error('no open dialog');
    return open[open.length - 1]!;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

describe('Diet review page', () => {
  it('reads the open view with its reasons, store and views, and no food value', async () => {
    serve([row(1), row(2, { sellerId: null, storeName: null, scope: 'platform' })]);
    mount();
    expect(await screen.findByText('Rice crackers 1')).toBeTruthy();
    expect(screen.getAllByText('Legal claim').length).toBeGreaterThan(0);
    expect(screen.getAllByText('High-risk allergen').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Rice Co').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Platform product').length).toBeGreaterThan(0);
    for (const tab of ['Open', 'Approved', 'Rejected', 'Replaced', 'All']) {
      expect(screen.getAllByText(tab).length).toBeGreaterThan(0);
    }
    const asked = new URLSearchParams(String(reads()[0]?.[1]).split('?')[1]);
    expect(asked.get('status')).toBe('open');
    expect(asked.get('sort')).toBe('opened');
    expect(document.body.textContent).not.toContain('Soy');
  });

  it('opens a row with its facts and approves it with a note', async () => {
    serve([row(1), row(2)]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Review Rice crackers 1' }));
    const drawer = await openDrawer();
    expect(await within(drawer).findByText('Gluten free')).toBeTruthy();
    expect(within(drawer).getByText('Soy')).toBeTruthy();
    expect(within(drawer).getByText('Sesame')).toBeTruthy();
    expect(within(drawer).getByText('Complete: every other allergen is absent')).toBeTruthy();
    expect(within(drawer).getByText('1,650 kJ')).toBeTruthy();
    expect(within(drawer).getByText('120 mg')).toBeTruthy();
    expect(within(drawer).getByText(/energy does not add up/)).toBeTruthy();
    fireEvent.change(within(drawer).getByLabelText('Note (optional)'), {
      target: { value: '  Matches the label photo. ' },
    });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      'POST',
      `catalog/admin/diet-reviews/${rowId(1)}/approve`,
      { version: 1, note: 'Matches the label photo.' },
      'csrf',
    ]);
    // The next row of the page opens.
    expect(
      await within(await openDrawer()).findByText('Rice crackers 2', { selector: 'h3 *, h3' }),
    ).toBeTruthy();
  });

  it("shows the buyers' reports per reason and the abuse signal, never a buyer", async () => {
    serve(
      [row(1, { reasons: ['buyer-report'] })],
      {},
      {
        buyerReports: {
          count: 12,
          reasons: { 'allergen-not-listed': 11, other: 1 },
          reopenedApproval: true,
          frequentReporters: 10,
        },
      },
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Review Rice crackers 1' }));
    const drawer = await openDrawer();
    expect(await within(drawer).findByRole('heading', { name: '12 buyer reports' })).toBeTruthy();
    expect(within(drawer).getByText('An allergen is not listed').nextSibling?.textContent).toBe(
      '11',
    );
    expect(within(drawer).getByText('Something else')).toBeTruthy();
    expect(within(drawer).queryByText('A diet label is wrong')).toBeNull();
    expect(
      within(drawer).getByText(/put these facts back in review after an admin approved/),
    ).toBeTruthy();
    expect(
      within(drawer).getByText(/10 reports come from accounts that report a lot/),
    ).toBeTruthy();
  });

  it('names one frequent report in the singular, and reads an older answer as no reports', async () => {
    serve(
      [row(1, { reasons: ['buyer-report'] })],
      {},
      {
        buyerReports: {
          count: 2,
          reasons: { other: 2 },
          reopenedApproval: false,
          frequentReporters: 1,
        },
      },
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Review Rice crackers 1' }));
    const drawer = await openDrawer();
    expect(
      await within(drawer).findByText(
        '1 report comes from an account that reports a lot (10 or more in 7 days).',
      ),
    ).toBeTruthy();
    expect(within(drawer).queryByText(/put these facts back in review/)).toBeNull();
    cleanup();
    serve([row(1)]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Review Rice crackers 1' }));
    const second = await openDrawer();
    expect(await within(second).findByText('Gluten free')).toBeTruthy();
    expect(within(second).queryByText(/buyer report/)).toBeNull();
  });

  it('shows no buyer reports section when no buyer reported', async () => {
    serve(
      [row(1)],
      {},
      {
        buyerReports: { count: 0, reasons: {}, reopenedApproval: false, frequentReporters: 0 },
      },
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Review Rice crackers 1' }));
    const drawer = await openDrawer();
    expect(await within(drawer).findByText('Gluten free')).toBeTruthy();
    expect(within(drawer).queryByText(/buyer report/)).toBeNull();
  });

  it('rejects with a reason code chosen in its own dialog', async () => {
    serve([row(1)]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Review Rice crackers 1' }));
    const drawer = await openDrawer();
    fireEvent.click(await within(drawer).findByRole('button', { name: 'Reject…' }));
    const dialog = await waitFor(() => {
      const found = screen.getByRole('heading', { name: 'Reject these food facts?' });
      return found.closest('dialog') as HTMLElement;
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject' }));
    expect(await within(dialog).findByText('Choose a reason.')).toBeTruthy();
    expect(writes()).toHaveLength(0);
    fireEvent.change(within(dialog).getByLabelText(/Reason/), {
      target: { value: 'differs-from-label' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      'POST',
      `catalog/admin/diet-reviews/${rowId(1)}/reject`,
      { version: 1, reason: 'differs-from-label' },
      'csrf',
    ]);
  });

  it('tells the own-submission refusal and offers no decision without the approve key', async () => {
    serve([row(1)], {
      '/approve': { ok: false, failure: { status: 403, code: 'diet-review.own-submission' } },
    });
    const first = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Review Rice crackers 1' }));
    let drawer = await openDrawer();
    fireEvent.click(await within(drawer).findByRole('button', { name: 'Approve' }));
    expect(
      await within(drawer).findByText(
        'Your own account entered these facts. Another admin must decide them.',
      ),
    ).toBeTruthy();
    first.unmount();
    serve([row(1)]);
    mount(false);
    fireEvent.click(await screen.findByRole('button', { name: 'Review Rice crackers 1' }));
    drawer = await openDrawer();
    expect(
      await within(drawer).findByText('Your role can read this review but not decide it.'),
    ).toBeTruthy();
    expect(within(drawer).queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('refuses a note over the limit counted like the API (UTF-16), with no request', async () => {
    serve([row(1)]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Review Rice crackers 1' }));
    const drawer = await openDrawer();
    const note = await within(drawer).findByLabelText('Note (optional)');
    // 1,001 astral characters are 2,002 UTF-16 units: over the API's 2,000.
    fireEvent.change(note, { target: { value: '😀'.repeat(1001) } });
    expect(await within(drawer).findByText('Use 2000 characters or fewer.')).toBeTruthy();
    const approve = within(drawer).getByRole('button', { name: 'Approve' });
    const reject = within(drawer).getByRole('button', { name: 'Reject…' });
    expect((approve as HTMLButtonElement).disabled).toBe(true);
    expect((reject as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(approve);
    fireEvent.click(reject);
    expect(writes()).toHaveLength(0);
    fireEvent.change(note, { target: { value: 'x'.repeat(2000) } });
    expect(
      within(drawer).getByRole<HTMLButtonElement>('button', { name: 'Approve' }).disabled,
    ).toBe(false);
  });

  it('keeps the typed note when a stale decision reloads the same row', async () => {
    serve([row(1)], {
      '/approve': { ok: false, failure: { status: 409, code: 'conflict.stale' } },
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Review Rice crackers 1' }));
    let drawer = await openDrawer();
    fireEvent.change(await within(drawer).findByLabelText('Note (optional)'), {
      target: { value: 'Checked the label' },
    });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Approve' }));
    fireEvent.click(await within(drawer).findByRole('button', { name: 'Reload the review' }));
    drawer = await openDrawer();
    const note = await within(drawer).findByLabelText<HTMLTextAreaElement>('Note (optional)');
    await waitFor(() => expect(note.value).toBe('Checked the label'));
  });

  it('closes the drawer and reads the list again when the row is gone', async () => {
    serve([row(1)], {
      '/approve': { ok: false, failure: { status: 404, code: 'diet-review.not-found' } },
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Review Rice crackers 1' }));
    const drawer = await openDrawer();
    fireEvent.click(await within(drawer).findByRole('button', { name: 'Approve' }));
    const before = reads().length;
    serve([]);
    fireEvent.click(await within(drawer).findByRole('button', { name: 'Reload the review' }));
    await waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull());
    await waitFor(() => expect(reads().length).toBeGreaterThan(before));
    expect(screen.queryByText('Try again')).toBeNull();
  });

  it('asks before a typed note is discarded on close', async () => {
    serve([row(1)]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Review Rice crackers 1' }));
    const drawer = await openDrawer();
    fireEvent.change(await within(drawer).findByLabelText('Note (optional)'), {
      target: { value: 'half typed' },
    });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }));
    const ask = await screen.findByRole('heading', { name: 'Discard your note?' });
    const dialog = ask.closest('dialog') as HTMLElement;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    expect(within(drawer).getByLabelText<HTMLTextAreaElement>('Note (optional)').value).toBe(
      'half typed',
    );
    fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }));
    fireEvent.click(
      within(
        (await screen.findByRole('heading', { name: 'Discard your note?' })).closest(
          'dialog',
        ) as HTMLElement,
      ).getByRole('button', { name: 'Discard' }),
    );
    await waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull());
  });
});
