// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));
// The Performance card reads engagement on its own (showcase-stats.spec.tsx); here it is a marker.
vi.mock('./showcase-performance.tsx', () => ({
  ShowcasePerformance: ({ showcaseId }: { showcaseId: string }) => (
    <section aria-label="Performance">{showcaseId}</section>
  ),
}));
vi.mock('../../catalog/product-form/category-choices.ts', () => ({
  useCategoryChoices: () => ({ choices: { state: 'idle' }, load: vi.fn() }),
}));

// The campaigns are read on their own (campaign-dates.spec.tsx); here they are known at once.
vi.mock('../campaign-dates/content-campaigns.ts', async (original) => ({
  ...(await original<object>()),
  createContentCampaignsStore: () => ({
    get: () => campaigns,
    want: () => undefined,
    subscribe: () => () => undefined,
    version: () => 0,
  }),
}));

import { callApi } from '../../api/client.ts';
import type { CampaignsValue } from '../campaign-dates/content-campaigns.ts';
import { ShowcaseEditor } from './showcase-editor.tsx';
import type { ShowcaseConfig, ShowcaseDetail } from './showcase-types.ts';

const call = vi.mocked(callApi);
let campaigns: CampaignsValue = null;
const ID = '0190a000-0000-7000-8000-0000000000a1';

const config: ShowcaseConfig = {
  title: 'Deals',
  subtitle: null,
  icon: 'none',
  showAll: { kind: 'auto' },
  source: { kind: 'bestsellers', window: '30d' },
  filters: null,
  order: 'source',
  limit: 12,
  minimum: 4,
  perSellerLimit: null,
  fallback: null,
  layout: 'carousel',
  rows: null,
  colour: { preset: 'plain' },
  cardSize: 'regular',
  card: {
    discountBadge: true,
    wasPrice: true,
    timeLeft: true,
    rating: true,
    sellerName: true,
    addToCart: true,
    fewLeft: true,
  },
  devices: 'all',
};

const showcase = (over: Partial<ShowcaseDetail> = {}): ShowcaseDetail => ({
  id: ID,
  content: 'product',
  internalName: 'Deals',
  status: 'draft',
  hasDraft: true,
  startsAt: null,
  endsAt: null,
  draft: {
    id: 'v1',
    versionNo: 2,
    updatedAt: '2026-12-22T01:00:00Z',
    publishedAt: null,
    config,
    items: { chosen: [], pinned: [], excluded: [] },
  },
  live: null,
  checks: [],
  usedOn: [],
  ...over,
});

function mount(
  gates = { edit: true, pause: true, publish: true },
  detail: ShowcaseDetail = showcase(),
  canAddToPage = true,
) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ShowcaseEditor
        showcase={detail}
        gates={gates}
        canAddToPage={canAddToPage}
        csrfToken="t"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  campaigns = null;
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('showcase editor', () => {
  it('shows the five sections and the header controls', () => {
    mount();
    for (const name of ['Content', 'Products', 'Look', 'On each card', 'Where and when']) {
      expect(screen.getByRole('heading', { name })).toBeTruthy();
    }
    for (const name of ['Preview', 'Add to a page', 'Publish']) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }
    expect(screen.getByRole('region', { name: 'Performance' }).textContent).toBe(ID);
  });

  it('saves the whole draft with the changed title and shows the new version', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: showcase({
        draft: {
          id: 'v1',
          versionNo: 3,
          updatedAt: '2026-12-22T02:00:00Z',
          publishedAt: null,
          config: { ...config, title: 'Fresh deals' },
          items: { chosen: [], pinned: [], excluded: [] },
        },
      }),
    });
    mount();
    fireEvent.change(screen.getByLabelText(/^Title/u), { target: { value: 'Fresh deals' } });
    // Publish waits for the save.
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Publish' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save to draft' }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    const [method, path, body] = call.mock.calls[0] ?? [];
    expect(method).toBe('PUT');
    expect(path).toBe(`storefront/admin/showcases/${ID}`);
    expect((body as { config: ShowcaseConfig }).config.title).toBe('Fresh deals');
    expect((body as { config: ShowcaseConfig }).config.source).toEqual({
      kind: 'bestsellers',
      window: '30d',
    });
    expect(await screen.findByText(/draft v3/u)).toBeTruthy();
  });

  it('picks the icon from a grid of drawn shapes and sends its key', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: showcase() });
    mount();
    const group = screen.getByRole('group', { name: 'Icon' });
    // None plus every catalogue icon, each a labelled radio with a drawn shape (None has none).
    expect(group.querySelectorAll('input[type="radio"]')).toHaveLength(21);
    expect(group.querySelectorAll('svg')).toHaveLength(20);
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'None' }).checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Gift' }));
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Gift' }).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save to draft' }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    const [, , body] = call.mock.calls[0] ?? [];
    expect((body as { config: ShowcaseConfig }).config.icon).toBe('gift');
  });

  it('says a live showcase is hidden after its campaign, also to an admin who only reads', () => {
    campaigns = {
      id: ID,
      hidden: true,
      campaigns: [
        {
          id: 'c1',
          name: 'Ramadan 2026',
          state: 'ENDED',
          startsAt: '2026-02-17T14:00:00Z',
          endsAt: '2026-03-19T14:00:00Z',
        },
      ],
    };
    const draft = showcase().draft!;
    const live = { ...draft, publishedAt: draft.updatedAt };
    mount({ edit: false, pause: false, publish: false }, showcase({ status: 'live', live }));
    expect(screen.getByText('Hidden because its campaign has ended')).toBeTruthy();
    expect(screen.getByText(/“Ramadan 2026” ended on/)).toBeTruthy();
    expect(screen.getByText('Hidden by campaign')).toBeTruthy();
    // The right to open campaigns is its own.
    expect(screen.queryByRole('link', { name: /Open campaign/ })).toBeNull();
  });

  it('marks a field the panel refuses and sends nothing', async () => {
    mount();
    fireEvent.change(screen.getByLabelText('Most items'), { target: { value: '99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save to draft' }));
    expect(await screen.findByText(/Use a number from 4 to 24/u)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('marks the field the API refused', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'config.title', code: 'too-long' }] },
      },
    });
    mount();
    fireEvent.change(screen.getByLabelText(/^Title/u), { target: { value: 'Deals now' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save to draft' }));
    expect(await screen.findByText(/The title is longer than 80/u)).toBeTruthy();
  });

  it('sends the updatedAt it read, and on a 409 says to reload and keeps the form', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'storefront.showcase-draft-changed' },
    });
    mount();
    fireEvent.change(screen.getByLabelText(/^Title/u), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save to draft' }));
    expect(await screen.findByText(/Someone else saved this showcase/u)).toBeTruthy();
    expect((call.mock.calls[0]?.[2] as { updatedAt: string }).updatedAt).toBe(
      '2026-12-22T01:00:00Z',
    );
    // The admin's text is still in the form.
    expect(screen.getByLabelText<HTMLInputElement>(/^Title/u).value).toBe('Mine');
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(router.refresh).toHaveBeenCalled();
  });

  it('shows a read-only form without the edit key', () => {
    mount({ edit: false, pause: false, publish: false });
    expect(screen.queryByRole('button', { name: 'Save to draft' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    expect(screen.getByText(/can view showcases but not change them/u)).toBeTruthy();
  });

  it('hides Add to a page without the page edit key and lists the blocking checks', () => {
    mount(
      { edit: true, pause: true, publish: true },
      showcase({
        checks: [{ code: 'title-claims-percent', severity: 'block', path: 'config.title' }],
      }),
      false,
    );
    expect(screen.queryByRole('button', { name: 'Add to a page' })).toBeNull();
    expect(screen.getByText(/states a percentage/u)).toBeTruthy();
  });

  it('takes the window with the draft only before the first publish', () => {
    mount();
    expect(screen.getByLabelText('Starts')).toBeTruthy();
    cleanup();
    mount(
      { edit: true, pause: true, publish: true },
      showcase({
        status: 'live',
        live: {
          id: 'v0',
          versionNo: 1,
          updatedAt: '2026-12-21T01:00:00Z',
          publishedAt: '2026-12-21T01:00:00Z',
          config,
          items: { chosen: [], pinned: [], excluded: [] },
        },
      }),
    );
    expect(screen.queryByLabelText('Starts')).toBeNull();
    expect(screen.getByRole('button', { name: 'Change window' })).toBeTruthy();
  });

  it('offers a personal source with its note, and drops the settings it does not take', () => {
    mount();
    expect(screen.getByLabelText(/^Most per seller/u)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Where the products come from'), {
      target: { value: 'for-you' },
    });
    expect(screen.getByText(/Each buyer sees their own products/u)).toBeTruthy();
    expect(screen.queryByLabelText(/^Most per seller/u)).toBeNull();
    const deals = screen.getByRole('option', { name: /deal band/iu });
    expect((deals as HTMLOptionElement).disabled).toBe(true);
  });

  it('names what a personal source sets aside and brings it back with another source', () => {
    mount();
    const source = screen.getByLabelText('Where the products come from');
    fireEvent.change(screen.getByLabelText(/^Most per seller/u), { target: { value: '2' } });
    fireEvent.change(source, { target: { value: 'for-you' } });
    expect(screen.getByText(/Saving sets these aside: the most per seller/u)).toBeTruthy();
    fireEvent.change(source, { target: { value: 'specials' } });
    expect(screen.getByLabelText<HTMLInputElement>(/^Most per seller/u).value).toBe('2');
  });

  it('shows a weekly repeat before the first publish, and its summary once live', () => {
    mount();
    fireEvent.click(screen.getByRole('switch', { name: 'Repeat weekly' }));
    expect(screen.getByLabelText('Saturday')).toBeTruthy();
    cleanup();
    mount(
      { edit: true, pause: true, publish: true },
      showcase({
        status: 'live',
        endsAt: '2027-01-31T00:00:00Z',
        recurrence: { preset: 'weekend', days: [6, 7], from: '00:00', to: '24:00' },
        live: {
          id: 'v0',
          versionNo: 1,
          updatedAt: '2026-12-21T01:00:00Z',
          publishedAt: '2026-12-21T01:00:00Z',
          config,
          items: { chosen: [], pinned: [], excluded: [] },
        },
      }),
    );
    expect(screen.getByText('Repeats weekly (Weekend): Sat, Sun, all day')).toBeTruthy();
    cleanup();
    mount(
      { edit: true, pause: true, publish: true },
      showcase({
        status: 'live',
        endsAt: '2027-01-31T00:00:00Z',
        recurrence: { preset: 'ramadan', days: [1], from: '17:00', to: '02:00' },
        live: {
          id: 'v0',
          versionNo: 1,
          updatedAt: '2026-12-21T01:00:00Z',
          publishedAt: '2026-12-21T01:00:00Z',
          config,
          items: { chosen: [], pinned: [], excluded: [] },
        },
      }),
    );
    // Hours in the same style as the window's dates.
    expect(
      screen.getByText(
        /Repeats weekly \(Ramadan evenings\): Mon, 5:00\s?pm to 2:00\s?am the next day/iu,
      ),
    ).toBeTruthy();
  });

  it('shows a brand showcase with its own sources and none of the product settings', () => {
    mount(
      undefined,
      showcase({
        content: 'brand',
        draft: {
          ...showcase().draft!,
          config: {
            ...config,
            filters: null,
            card: null,
            layout: 'tile-row',
            source: { kind: 'chosen' },
          },
          items: { chosen: [], pinned: [], excluded: [] },
        },
      }),
    );
    const source = screen.getByLabelText<HTMLSelectElement>('Where the brands come from');
    expect([...source.options].map((option) => option.text)).toEqual([
      'Brands I choose',
      'Best selling brands',
    ]);
    expect(screen.getByText('Chosen brands')).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Add to Chosen brands' })).toBeTruthy();
    expect(screen.queryByText('On each card')).toBeNull();
    expect(screen.queryByLabelText('Order')).toBeNull();
    expect(screen.queryByText('Pinned first')).toBeNull();
  });

  it('shows a category showcase with subcategories of one category', () => {
    mount(
      undefined,
      showcase({
        content: 'category',
        draft: {
          ...showcase().draft!,
          config: {
            ...config,
            filters: null,
            card: null,
            layout: 'tile-row',
            source: { kind: 'subcategories', categoryId: 'c1' },
          },
          items: { chosen: [], pinned: [], excluded: [] },
        },
      }),
    );
    const source = screen.getByLabelText<HTMLSelectElement>('Where the categories come from');
    expect([...source.options].map((option) => option.text)).toEqual([
      'Categories I choose',
      'Subcategories of one category',
      'Best selling categories',
    ]);
    expect(screen.getByLabelText('Category')).toBeTruthy();
    expect(screen.queryByText('Include subcategories')).toBeNull();
  });

  it('names the chosen brands of a saved brand showcase', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: {
        items: [
          { id: 'b1', name: 'Al Barakah', status: 'active', logoImageId: null, productCount: 1 },
        ],
        total: 1,
      },
    });
    mount(
      undefined,
      showcase({
        content: 'brand',
        draft: {
          ...showcase().draft!,
          config: {
            ...config,
            filters: null,
            card: null,
            layout: 'tile-row',
            source: { kind: 'chosen' },
          },
          items: { chosen: ['b1'], pinned: [], excluded: [] },
        },
      }),
    );
    expect(await screen.findByText('Al Barakah')).toBeTruthy();
    expect(call.mock.calls.map(([, path]) => path)).toEqual([
      'catalog/admin/brands?ids=b1&pageSize=100',
    ]);
  });

  describe('sources related to the open product', () => {
    const relatedDraft = (kind: string, extra: Partial<ShowcaseConfig> = {}) =>
      showcase({
        draft: { ...showcase().draft!, config: { ...config, source: { kind }, ...extra } },
      });

    it('lists them in their own group of the source select', () => {
      mount();
      const select = screen.getByLabelText<HTMLSelectElement>('Where the products come from');
      const group = select.querySelector('optgroup');
      expect(group?.label).toBe("Related to the product page's product");
      expect([...group!.querySelectorAll('option')].map((option) => option.textContent)).toEqual([
        'Similar products',
        'More from the same brand',
        'More from the same seller',
        'Bought together',
        'Picked for this product (on the product form)',
      ]);
    });

    it('shows no sold-out switch for another source, and one for a related source', () => {
      mount();
      expect(
        screen.queryByRole('switch', { name: /Hide when the product is sold out/ }),
      ).toBeNull();
      cleanup();
      mount(undefined, relatedDraft('similar', { hideWhenSoldOut: false }));
      const toggle = screen.getByRole('switch', { name: /Hide when the product is sold out/ });
      expect(toggle.getAttribute('aria-checked')).toBe('false');
      fireEvent.click(toggle);
      expect(toggle.getAttribute('aria-checked')).toBe('true');
    });

    it('keeps the switch on and fixed for "bought together"', () => {
      mount(undefined, relatedDraft('bought-together', { hideWhenSoldOut: true }));
      const toggle = screen.getByRole('switch', { name: /Hide when the product is sold out/ });
      expect(toggle.getAttribute('aria-checked')).toBe('true');
      expect((toggle as HTMLButtonElement).disabled).toBe(true);
    });

    it('sends the switch with the related source on save', async () => {
      call.mockResolvedValue({ ok: true, status: 200, body: relatedDraft('similar') } as never);
      mount(undefined, relatedDraft('similar', { hideWhenSoldOut: false }));
      fireEvent.click(screen.getByRole('switch', { name: /Hide when the product is sold out/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Save to draft' }));
      await waitFor(() => expect(call).toHaveBeenCalled());
      const body = call.mock.calls.find(([method]) => method === 'PUT')?.[2] as {
        config: ShowcaseConfig;
      };
      expect(body.config.source).toEqual({ kind: 'similar' });
      expect(body.config.hideWhenSoldOut).toBe(true);
    });

    it('drops a related fallback when the source is no longer related', () => {
      mount(
        undefined,
        relatedDraft('similar', {
          fallback: { source: { kind: 'same-seller' }, title: null },
        }),
      );
      const fallback = screen.getByLabelText<HTMLSelectElement>('If too few are found, show');
      expect(fallback.value).toBe('same-seller');
      fireEvent.change(screen.getByLabelText('Where the products come from'), {
        target: { value: 'bestsellers' },
      });
      expect(screen.getByLabelText<HTMLSelectElement>('If too few are found, show').value).toBe('');
    });
  });
});
