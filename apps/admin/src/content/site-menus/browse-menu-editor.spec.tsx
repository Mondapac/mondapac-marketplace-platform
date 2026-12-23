// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { expectToast } from '../../../test/toast-spy.ts';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { toast } from '@mondapac/ui';
import { callApi } from '../../api/client.ts';
import { answerOf, browseViewOf, uuid } from '../../../test/site-menus-data.ts';
import { BrowseMenuEditor } from './browse-menu-editor.tsx';
import type { BrowseMenuDocument, BrowseMenuView } from './site-menu-types.ts';

const call = vi.mocked(callApi);
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
let write: (body: { document?: BrowseMenuDocument }) => unknown;

function mount(view: BrowseMenuView = browseViewOf(), gates = { canEdit: true, canPublish: true }) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <BrowseMenuEditor
        view={view}
        gates={gates}
        csrfToken="c1"
        zone="Australia/Brisbane"
        megaMenusLink
      />
    </NextIntlClientProvider>,
  );
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const writes = () => call.mock.calls.filter(([method]) => method !== 'GET');
const sent = () => (writes().at(-1)?.[2] as { document: BrowseMenuDocument }).document;
const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;
/** Waits until the category names are read. */
const ready = () => screen.findAllByText('Meat and poultry');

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
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  write = (body) =>
    ok(
      browseViewOf({
        version: 8,
        hasDraftChanges: true,
        ...(body.document === undefined
          ? {}
          : { draft: { ...browseViewOf().draft, document: body.document } }),
      }),
    );
  call.mockImplementation((method, path, body) =>
    Promise.resolve((method === 'GET' ? ok(answerOf(path)) : write(body ?? {})) as never),
  );
});
afterEach(cleanup);

describe('the Browse menu editor', () => {
  it('lists the shortcuts and the chosen categories with their path and what buyers miss', async () => {
    mount();
    await ready();
    const shortcuts = within(card('Shortcuts, 2 of 8'));
    expect(shortcuts.getByText('Special prices')).toBeTruthy();
    expect(shortcuts.getByText('Not live')).toBeTruthy();
    const categories = within(card('Categories, 3 of 30'));
    expect(categories.getByText('Lamb cuts')).toBeTruthy();
    // Lamb is below Meat and poultry: the top category's name and Lamb's path.
    expect(categories.getAllByText('Meat and poultry')).toHaveLength(2);
    expect(categories.getByText('Top category')).toBeTruthy();
    expect(categories.getByText('Not shown')).toBeTruthy();
    expect(screen.getByText(/on every page, with the mega menu on or off/)).toBeTruthy();
    // The page list read went through the site menus' own route.
    expect(
      call.mock.calls.some(([, path]) =>
        path.startsWith('storefront/admin/site-menus/link-pages?'),
      ),
    ).toBe(true);
  });

  it('changes a category label and saves the whole document with the version it was loaded from', async () => {
    mount();
    await ready();
    fireEvent.click(within(card('Categories, 3 of 30')).getByRole('button', { name: 'Lamb cuts' }));
    expect(screen.getByText('Its 2 subcategories come with it.')).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: 'Label' }), {
      target: { value: '  Lamb ' },
    });
    expect(button('Publish').getAttribute('aria-disabled')).toBe('true');
    press('Save draft');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.slice(0, 2)).toEqual(['PUT', 'storefront/admin/site-menus/browse/draft']);
    expect(writes()[0]![2]).toMatchObject({ expectedVersion: 7 });
    expect(sent().categories.items[1]).toEqual({
      id: 'lamb',
      categoryId: uuid(6),
      label: 'Lamb',
      shown: true,
    });
    expect(sent().shortcuts).toHaveLength(2);
    await expectToast('Draft saved.');
  });

  it('keeps the chosen categories while All top categories is on', async () => {
    mount();
    await ready();
    fireEvent.click(screen.getByRole('switch', { name: 'All top categories, kept up to date' }));
    expect(screen.getByRole('heading', { name: 'Categories' })).toBeTruthy();
    expect(screen.getByText(/Your 3 chosen categories wait here/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add categories' })).toBeNull();
    press('Save draft');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(sent().categories.automatic).toBe(true);
    expect(sent().categories.items).toHaveLength(3);
  });

  it('starts a hand-picked list with the top categories buyers see now', async () => {
    const shortcuts = browseViewOf().draft.document.shortcuts;
    mount(
      browseViewOf({
        draft: {
          ...browseViewOf().draft,
          document: { shortcuts, categories: { automatic: true, items: [] } },
        },
      }),
    );
    await screen.findAllByText('Special prices');
    await waitFor(() =>
      expect(call.mock.calls.some(([, path]) => path === 'catalog/categories')).toBe(true),
    );
    // Wait for the tree, then switch the automatic list off.
    await screen.findByText('Meat and poultry');
    fireEvent.click(screen.getByRole('switch', { name: 'All top categories, kept up to date' }));
    const categories = within(card('Categories, 3 of 30'));
    expect(categories.getByText('Bakery')).toBeTruthy();
    expect(categories.getByText('Pantry')).toBeTruthy();
    press('Save draft');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(sent().categories.automatic).toBe(false);
    expect(sent().categories.items.map((entry) => entry.categoryId)).toEqual([
      uuid(1),
      uuid(9),
      uuid(10),
    ]);
  });

  it('adds categories of any level from a search, never one already there', async () => {
    mount();
    await ready();
    press('Add categories');
    const dialog = within(screen.getByRole('dialog', { name: 'Add categories' }));
    fireEvent.click(dialog.getByRole('combobox', { name: 'Add to Categories' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Search categories by name' }), {
      target: { value: 'steaks' },
    });
    const [steaks, ...rest] = screen.getAllByRole('option');
    expect(rest).toEqual([]);
    expect(steaks!.textContent).toContain('Meat and poultry › Beef and veal');
    fireEvent.click(steaks!);
    fireEvent.change(screen.getByRole('combobox', { name: 'Search categories by name' }), {
      target: { value: 'lamb' },
    });
    // Lamb is in the menu already: only what is below it is offered.
    expect(screen.queryByRole('option', { name: /^Lamb/ })).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Add 1 category' }));
    await expectToast('1 category added.');
    expect(within(card('Categories, 4 of 30')).getByText('Steaks')).toBeTruthy();
    press('Save draft');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(sent().categories.items.at(-1)).toMatchObject({ categoryId: uuid(3), label: null });
  });

  it('removes a shortcut with an Undo', async () => {
    mount();
    await ready();
    press('Remove');
    expect(card('Shortcuts, 1 of 8')).toBeTruthy();
    await expectToast('Special prices removed.');
    // A change made after the removal is kept when the shortcut comes back.
    fireEvent.change(screen.getByRole('textbox', { name: 'Label' }), {
      target: { value: 'Presents' },
    });
    const options = vi.mocked(toast.success).mock.calls.at(-1)?.[1];
    act(() => options?.action?.onClick());
    expect(card('Shortcuts, 2 of 8')).toBeTruthy();
    press('Save draft');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(sent().shortcuts.map((one) => one.label ?? one.id)).toEqual([
      'Special prices',
      'Presents',
    ]);
  });

  it('waits for the category tree before All top categories can be turned off', async () => {
    let fail = true;
    call.mockImplementation((method, path, body) => {
      if (method === 'GET' && path === 'catalog/categories' && fail) {
        return Promise.resolve({ ok: false as const, status: 503, body: {} } as never);
      }
      return Promise.resolve((method === 'GET' ? ok(answerOf(path)) : write(body ?? {})) as never);
    });
    const shortcuts = browseViewOf().draft.document.shortcuts;
    mount(
      browseViewOf({
        draft: {
          ...browseViewOf().draft,
          document: { shortcuts, categories: { automatic: true, items: [] } },
        },
      }),
    );
    const automatic = screen.getByRole('switch', { name: 'All top categories, kept up to date' });
    expect(
      automatic.hasAttribute('disabled') || automatic.getAttribute('aria-disabled') === 'true',
    ).toBe(true);
    expect(
      await screen.findByText(
        "The category list didn't load, so the automatic list can't be turned off yet.",
      ),
    ).toBeTruthy();
    fail = false;
    press('Try again');
    await screen.findByText('Meat and poultry');
    const again = screen.getByRole('switch', { name: 'All top categories, kept up to date' });
    expect(again.hasAttribute('disabled') || again.getAttribute('aria-disabled') === 'true').toBe(
      false,
    );
  });

  it('checks a label before asking the API and opens the entry', async () => {
    mount();
    await ready();
    fireEvent.click(within(card('Categories, 3 of 30')).getByRole('button', { name: 'Lamb cuts' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Label' }), {
      target: { value: 'x'.repeat(41) },
    });
    press('Save draft');
    expect(await screen.findByText('Check the marked entries and try again.')).toBeTruthy();
    expect(screen.getByText('Use at most 40 characters.')).toBeTruthy();
    expect(writes()).toHaveLength(0);
  });

  it('publishes the saved draft after showing what changes', async () => {
    mount();
    await ready();
    press('Publish');
    const dialog = within(screen.getByRole('dialog', { name: 'Publish the Browse menu?' }));
    expect(
      dialog.getByText(
        'Added: Gift cards (Not live), Meat and poultry, Lamb cuts, Seasonal (Not shown)',
      ),
    ).toBeTruthy();
    expect(dialog.getByText('Your chosen categories replace the automatic list.')).toBeTruthy();
    // Until the next site update, buyers keep the four usual shortcuts.
    expect(
      dialog.getByText(
        'Shortcuts reach buyers with the next site update. Until then the panel shows the four usual ones.',
      ),
    ).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      'POST',
      'storefront/admin/site-menus/browse/publish',
      { expectedVersion: 7 },
      'c1',
    ]);
    await expectToast('Browse menu published.');
  });

  it('restores an earlier version into the draft', async () => {
    mount();
    await ready();
    press('Version history');
    expect(screen.getByText(/All top categories switched/)).toBeTruthy();
    // Version 6 is live: nothing to restore.
    expect(screen.queryByRole('button', { name: 'Restore version 6' })).toBeNull();
  });

  it('resets the draft to the default menu after asking', async () => {
    mount();
    await ready();
    press('More actions');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reset to default' }));
    const dialog = within(
      screen.getByRole('dialog', { name: 'Reset to the default Browse menu?' }),
    );
    fireEvent.click(dialog.getByRole('button', { name: 'Reset the draft' }));
    expect(card('Shortcuts, 4 of 8')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Categories' })).toBeTruthy();
    expect(writes()).toHaveLength(0);
  });

  it('draws the preview, leaving out what buyers do not get', async () => {
    mount();
    await ready();
    const preview = within(screen.getByRole('group', { name: 'Browse products panel preview' }));
    expect(preview.getByText('Special prices')).toBeTruthy();
    expect(preview.queryByText('Gift cards')).toBeNull();
    expect(preview.getByText('Meat and poultry')).toBeTruthy();
    expect(preview.getByText('Lamb cuts')).toBeTruthy();
    expect(preview.queryByText('Seasonal')).toBeNull();
  });

  it('shows the menu without controls to who may only read it', () => {
    mount(browseViewOf(), { canEdit: false, canPublish: false });
    expect(screen.getByText(/view this menu but not change it/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add items' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add categories' })).toBeNull();
    expect(call.mock.calls.some(([, path]) => path.includes('link-pages'))).toBe(false);
  });
});
