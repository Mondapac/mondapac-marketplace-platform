// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { PageContent } from './page-content.tsx';
import type { PageDetail } from './page-types.ts';
import { rowInfoOf, type ShowcaseListItem } from './showcase-info.ts';
import { ID, page, placement } from './test-data.ts';

const call = vi.mocked(callApi);
const NEW_ID = '0190a000-0000-7000-8000-0000000000c9';
const ON_PAGE = '0190a000-0000-7000-8000-0000000000c1';
const PLACEMENT = '0190a000-0000-7000-8000-0000000000d1';

const item = (
  over: Partial<ShowcaseListItem> & Pick<ShowcaseListItem, 'id'>,
): ShowcaseListItem => ({
  content: 'product',
  internalName: 'Showcase',
  status: 'live',
  layout: 'carousel',
  health: { shown: 'source', reason: null, itemCount: 12 },
  ...over,
});
const LIBRARY: ShowcaseListItem[] = [
  item({ id: ON_PAGE, internalName: 'Iftar favourites' }),
  item({ id: NEW_ID.replace('c9', 'c2'), internalName: 'Weekend deals', layout: 'deal-band' }),
  item({
    id: NEW_ID.replace('c9', 'c3'),
    internalName: 'Eid gifts',
    status: 'draft',
    layout: 'grid',
    health: null,
  }),
  item({
    id: NEW_ID.replace('c9', 'c4'),
    internalName: 'Old picks',
    status: 'archived',
  }),
  item({
    id: NEW_ID.replace('c9', 'c5'),
    internalName: 'Ranked brands',
    content: 'brand',
  }),
];

/** The page with a showcase slot (the main area) and, optionally, a showcase in it. */
const withShowcases = (holding = false): PageDetail => {
  const base = page();
  return {
    ...base,
    slots: base.slots.map((entry) =>
      entry.key === 'main'
        ? { ...entry, modules: [...entry.modules, 'showcase'] }
        : entry.key === 'bottom'
          ? { ...entry, modules: [...entry.modules, 'showcase'] }
          : entry,
    ),
    draft: {
      ...base.draft,
      placements: holding
        ? {
            ...base.draft.placements,
            bottom: [
              placement({ id: PLACEMENT, module: 'showcase', config: { showcaseId: ON_PAGE } }),
            ],
          }
        : base.draft.placements,
    },
  };
};

const ok = <T,>(body: T) => ({ ok: true as const, status: 200, body });
const refused = (code: string, status = 409, fields?: { path: string; code: string }[]) => ({
  ok: false as const,
  failure: { status, code, ...(fields === undefined ? {} : { details: { fields } }) },
});

function mount(detail: PageDetail, { read = true, edit = true } = {}) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PageContent
        page={detail}
        canEdit
        canConvert={edit}
        canReadShowcases={read}
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
}

const library = (items = LIBRARY) => ok({ items, total: items.length });
const slot = (name: string) => screen.getByRole('region', { name });
const openAdd = (name: string) =>
  fireEvent.click(within(slot(name)).getByRole('button', { name: 'Add module' }));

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

describe('Add module: the module list', () => {
  it('offers Showcase, and no longer the product shelf', () => {
    call.mockResolvedValue(library());
    mount(withShowcases());
    openAdd('Main');
    expect(screen.getByRole('menuitem', { name: 'Showcase' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Product shelf' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Banner' })).toBeTruthy();
  });

  it('offers no Showcase without the read key', () => {
    mount(withShowcases(), { read: false });
    openAdd('Main');
    expect(screen.queryByRole('menuitem', { name: 'Showcase' })).toBeNull();
  });

  it('offers no Showcase where the template does not take one', () => {
    call.mockResolvedValue(library());
    mount(page());
    openAdd('Main');
    expect(screen.queryByRole('menuitem', { name: 'Showcase' })).toBeNull();
  });
});

describe('the Showcase picker', () => {
  async function openPicker(detail = withShowcases(), slotName = 'Main') {
    mount(detail);
    openAdd(slotName);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Showcase' }));
    await screen.findByText('Weekend deals · Live · Deal band');
  }

  it('lists the library with name, state, layout and what it shows now; archived is left out', async () => {
    call.mockResolvedValue(library());
    await openPicker();
    expect(screen.getByText('Eid gifts · Draft · Grid')).toBeTruthy();
    expect(screen.queryByText(/Old picks/u)).toBeNull();
    expect(screen.getAllByText('Shows now: 12 items').length).toBeGreaterThan(0);
    expect(screen.getByText('Not shown: draft, not published yet')).toBeTruthy();
  });

  it('reads the library again on Try again after a failed read', async () => {
    call.mockResolvedValueOnce(refused('x', 500)).mockResolvedValue(library());
    mount(withShowcases());
    openAdd('Main');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Showcase' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Weekend deals · Live · Deal band')).toBeTruthy();
  });

  it('adds the chosen showcase with the id alone, and closes', async () => {
    const chosen = NEW_ID.replace('c9', 'c2');
    call.mockResolvedValueOnce(library()); // the library for the picker
    call.mockResolvedValue(library());
    await openPicker();
    call.mockResolvedValueOnce(ok(withShowcases(true)));
    fireEvent.click(screen.getByLabelText(/Weekend deals/u));
    fireEvent.click(screen.getByRole('button', { name: 'Add showcase' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `storefront/admin/pages/${ID}/slots/main/modules`,
        { module: 'showcase', config: { showcaseId: chosen } },
        'csrf-1',
      ),
    );
  });

  it('does not add a choice that a search has hidden', async () => {
    call.mockResolvedValue(library());
    await openPicker();
    fireEvent.click(screen.getByLabelText(/Weekend deals/u));
    fireEvent.change(screen.getByLabelText('Search showcases'), { target: { value: 'eid' } });
    const add = screen.getByRole<HTMLButtonElement>('button', { name: 'Add showcase' });
    expect(add.disabled).toBe(true);
  });

  it('cannot choose a showcase that is on the page already', async () => {
    call.mockResolvedValue(library());
    await openPicker(withShowcases(true), 'Main');
    const radio = screen.getByLabelText<HTMLInputElement>(/Iftar favourites/u);
    expect(radio.disabled).toBe(true);
    expect(screen.getByText(/On this page already/u)).toBeTruthy();
  });

  it('says plainly when the page refuses', async () => {
    call.mockResolvedValue(library());
    await openPicker();
    call.mockResolvedValueOnce(refused('storefront.slot-full'));
    fireEvent.click(screen.getByLabelText(/Weekend deals/u));
    fireEvent.click(screen.getByRole('button', { name: 'Add showcase' }));
    expect(await screen.findByText(/That place is full/u)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add showcase' })).toBeTruthy();
  });

  it('makes a draft showcase, places it and opens its editor', async () => {
    call.mockResolvedValue(library());
    await openPicker();
    fireEvent.click(screen.getByRole('button', { name: 'New showcase' }));
    fireEvent.change(screen.getByLabelText(/^Name/u), { target: { value: 'Spring picks' } });
    call.mockResolvedValueOnce(ok({ id: NEW_ID }));
    call.mockResolvedValueOnce(ok(withShowcases(true)));
    fireEvent.click(screen.getByRole('button', { name: 'Create and open' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/content/showcases/${NEW_ID}`));
    expect(call).toHaveBeenCalledWith(
      'POST',
      'storefront/admin/showcases',
      { internalName: 'Spring picks', content: 'product' },
      'csrf-1',
    );
  });

  it('does not make a second showcase when placing the first failed', async () => {
    call.mockResolvedValue(library());
    await openPicker();
    fireEvent.click(screen.getByRole('button', { name: 'New showcase' }));
    fireEvent.change(screen.getByLabelText(/^Name/u), { target: { value: 'Spring picks' } });
    call.mockResolvedValueOnce(ok({ id: NEW_ID }));
    call.mockResolvedValueOnce(refused('storefront.slot-full'));
    fireEvent.click(screen.getByRole('button', { name: 'Create and open' }));
    expect(await screen.findByText(/could not be placed on the page/u)).toBeTruthy();
    call.mockResolvedValueOnce(ok(withShowcases(true)));
    fireEvent.click(screen.getByRole('button', { name: 'Create and open' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    const creates = call.mock.calls.filter(([, path]) => path === 'storefront/admin/showcases');
    expect(creates).toHaveLength(1);
  });

  it('asks for a name', async () => {
    call.mockResolvedValue(library());
    await openPicker();
    fireEvent.click(screen.getByRole('button', { name: 'New showcase' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create and open' }));
    expect(await screen.findByText('Enter a name.')).toBeTruthy();
  });

  it('offers no New showcase without the edit key', async () => {
    call.mockResolvedValue(library());
    mount(withShowcases(), { edit: false });
    openAdd('Main');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Showcase' }));
    await screen.findByText('Weekend deals · Live · Deal band');
    expect(screen.queryByRole('button', { name: 'New showcase' })).toBeNull();
  });
});

describe('a showcase row', () => {
  it('shows its name and state, and why it is not shown', async () => {
    call.mockResolvedValue(
      library([
        item({ id: ON_PAGE, internalName: 'Iftar favourites', status: 'draft', health: null }),
      ]),
    );
    mount(withShowcases(true));
    expect(await screen.findByText('Iftar favourites')).toBeTruthy();
    expect(screen.getByText('Not shown: draft, not published yet')).toBeTruthy();
    expect(screen.getByText('Draft')).toBeTruthy();
  });

  it('says how many items a live showcase shows, or that it shows nothing', async () => {
    call.mockResolvedValue(
      library([
        item({
          id: ON_PAGE,
          internalName: 'Iftar favourites',
          health: { shown: 'hidden', reason: 'too-few', itemCount: 0 },
        }),
      ]),
    );
    mount(withShowcases(true));
    expect(await screen.findByText('Not shown: too few products')).toBeTruthy();
  });

  it('reads a showcase the list did not return on its own, and says when it is gone', async () => {
    call.mockImplementation((_method, path) =>
      Promise.resolve(
        path.startsWith('storefront/admin/showcases?') ? library([]) : refused('x', 404),
      ),
    );
    mount(withShowcases(true));
    expect(await screen.findByText('Not shown: this showcase no longer exists')).toBeTruthy();
  });

  it('asks nothing without the read key', () => {
    mount(withShowcases(true), { read: false });
    expect(call).not.toHaveBeenCalled();
  });
});

describe('rowInfoOf', () => {
  it('turns every unserved status into a reason, and a live health check into a count', () => {
    for (const status of ['draft', 'paused', 'ended', 'archived', 'scheduled']) {
      expect(rowInfoOf(item({ id: 'a', status })).reason).toBe(status);
    }
    expect(rowInfoOf(item({ id: 'a' }))).toMatchObject({
      reason: null,
      count: 12,
      fallback: false,
    });
    expect(
      rowInfoOf(item({ id: 'a', health: { shown: 'fallback', reason: null, itemCount: 5 } })),
    ).toMatchObject({ reason: null, count: 5, fallback: true });
    expect(
      rowInfoOf(
        item({ id: 'a', health: { shown: 'hidden', reason: 'source-unavailable', itemCount: 0 } }),
      ).reason,
    ).toBe('source-unavailable');
    expect(rowInfoOf(item({ id: 'a', health: null }))).toMatchObject({ reason: null, count: null });
  });
});
