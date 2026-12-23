// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { expectToast } from '../../../test/toast-spy.ts';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { MenuEditor } from './menu-editor.tsx';
import type { MenuDocument, MenuView } from './menu-types.ts';
import { DOCUMENT, answerOf, uuid, viewOf } from '../../../test/mega-menus-data.ts';

const call = vi.mocked(callApi);
const ID = uuid(300);
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const refused = (code: string, status = 409, fields: { path: string; code: string }[] = []) => ({
  ok: false as const,
  failure: { status, code, details: { fields } },
});
let write: (body: { document?: MenuDocument }) => unknown;

function mount(view: MenuView = viewOf(), can = true) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <MenuEditor
        view={view}
        gates={{ canEdit: can, canPublish: can, canUpload: can }}
        csrfToken="c1"
        zone="Australia/Brisbane"
        marketId="AU"
      />
    </NextIntlClientProvider>,
  );
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const dialog = () => within(screen.getByRole('dialog'));
const writes = () => call.mock.calls.filter(([method]) => method !== 'GET');
const sent = () => (writes().at(-1)?.[2] as { document: MenuDocument }).document;
const reads = (path: string) => call.mock.calls.filter(([, target]) => target.startsWith(path));
/** Waits until the live names are read. */
const ready = () => screen.findByRole('button', { name: 'Weekend barbecue' });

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
      viewOf({
        version: 8,
        ...(body.document === undefined
          ? {}
          : { draft: { ...viewOf().draft, document: body.document } }),
      }),
    );
  call.mockImplementation((method, path, body) =>
    Promise.resolve((method === 'GET' ? ok(answerOf(path)) : write(body ?? {})) as never),
  );
});
afterEach(cleanup);

describe('the mega menu editor', () => {
  it('names the items by their live names and marks one buyers do not get', async () => {
    mount();
    await ready();
    const row = button('Gift cards').closest('li')!;
    expect(within(row).getByText('Not live')).toBeTruthy();
    // Subcategories of the automatic column, from the live tree.
    expect(screen.getByText('Mince and burgers')).toBeTruthy();
  });

  it('switches an item off and saves the whole document with the version it was loaded from', async () => {
    mount();
    await ready();
    expect(button('Publish').getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(screen.getByRole('switch', { name: 'Show Offers to buyers' }));
    expect(button('Publish').getAttribute('aria-disabled')).toBe('true');
    press('Save draft');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      'PUT',
      `storefront/admin/mega-menus/${ID}/draft`,
      {
        expectedVersion: 7,
        document: {
          items: DOCUMENT.items.map((item) =>
            item.id === 'offers' ? { ...item, shown: false } : item,
          ),
        },
      },
      'c1',
    ]);
    await expectToast('Draft saved.');
  });

  it('adds several picks of more than one type at once, in the order picked', async () => {
    mount();
    await ready();
    press('Help');
    fireEvent.click(screen.getAllByRole('button', { name: 'Add items' })[1]!);
    fireEvent.click(dialog().getByRole('combobox', { name: 'Add to Pages' }));
    fireEvent.click(await screen.findByRole('option', { name: /Offers/ }));
    fireEvent.click(dialog().getByRole('radio', { name: 'Product' }));
    fireEvent.click(dialog().getByRole('combobox', { name: 'Add to Products' }));
    fireEvent.click(await screen.findByRole('option', { name: /Lamb leg steaks/ }));
    fireEvent.click(screen.getByRole('option', { name: /Lamb shoulder/ }));
    expect(dialog().getByText('Also chosen: 1 page.')).toBeTruthy();
    fireEvent.click(dialog().getByRole('button', { name: 'Add 3 items' }));

    press('Save draft');
    await waitFor(() => expect(writes()).toHaveLength(1));
    const panel = sent().items[3]!.panel;
    const links = panel?.kind === 'list' ? panel.links : [];
    // Every new link has an id of its own.
    expect(new Set(links.map((link) => link.id)).size).toBe(5);
    expect(links.slice(2).map(({ label, target }) => ({ label, target }))).toEqual([
      { label: null, target: { kind: 'site-page', key: 'offers' } },
      { label: null, target: { kind: 'product', id: uuid(101) } },
      { label: null, target: { kind: 'product', id: uuid(100) } },
    ]);
  });

  it('checks a custom link before it joins, and lets a bar item be without one', async () => {
    mount();
    await ready();
    press('Add items');
    fireEvent.click(dialog().getByRole('radio', { name: 'Custom link' }));
    fireEvent.change(dialog().getByLabelText('Label'), { target: { value: 'Shop' } });
    fireEvent.change(dialog().getByLabelText('Link'), { target: { value: 'http://a.example' } });
    fireEvent.click(dialog().getByRole('button', { name: 'Add 1 item' }));
    expect(dialog().getByText('This link is not valid.')).toBeTruthy();
    fireEvent.change(dialog().getByLabelText('Link'), { target: { value: '' } });
    fireEvent.click(dialog().getByRole('button', { name: 'Add 1 item' }));
    // The new item is open.
    expect(screen.getByRole('heading', { name: 'Shop' })).toBeTruthy();
    press('Save draft');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(sent().items.at(-1)).toMatchObject({ label: 'Shop', target: null, panel: null });
  });

  it('opens the place of a problem instead of saving', async () => {
    mount();
    await ready();
    fireEvent.click(button('Add column'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Own links' }));
    press('Offers');
    press('Save draft');
    expect(writes()).toHaveLength(0);
    expect(screen.getByText('Some fields need a change')).toBeTruthy();
    expect(button('Weekend barbecue › Column 4: This field is required.')).toBeTruthy();
    // Back on the item with the open column, where the field says it too.
    const title = await screen.findByLabelText('Column title');
    expect(title.getAttribute('aria-invalid')).toBe('true');
  });

  it('shows the places the API refuses by their names', async () => {
    write = () =>
      refused('validation.failed', 400, [
        { path: 'document.items[1].panel.tiles[1].image.ref', code: 'not-found' },
      ]);
    mount();
    await ready();
    fireEvent.click(screen.getByRole('switch', { name: 'Show Offers to buyers' }));
    press('Save draft');
    expect(
      await screen.findByRole('button', {
        name: 'Gift ideas › Lamb leg steaks: This no longer exists. Choose another one.',
      }),
    ).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Gift ideas' })).toBeTruthy();
  });

  it('keeps what a panel held while another kind is tried, and says when columns do not fit', async () => {
    mount();
    await ready();
    fireEvent.click(screen.getByRole('radio', { name: 'Picture tiles' }));
    expect(screen.queryByText('Plan it')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Columns' }));
    expect(screen.getByText('Plan it')).toBeTruthy();
    for (let n = 0; n < 2; n += 1) {
      fireEvent.click(button('Add column'));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Own links' }));
    }
    fireEvent.click(screen.getByRole('radio', { name: 'Columns and banner' }));
    expect(screen.getByText(/takes up to 4 columns/)).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Columns' }).checked).toBe(true);
  });

  it('edits one link: another target keeps its id, and an empty label keeps the live name', async () => {
    mount();
    await ready();
    press('Plan it');
    press('Edit Barbecue guide');
    fireEvent.change(dialog().getByLabelText('Label'), { target: { value: '' } });
    fireEvent.click(dialog().getByRole('combobox', { name: /Page/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Sellers/ }));
    fireEvent.click(dialog().getByRole('button', { name: 'Apply' }));
    press('Save draft');
    await waitFor(() => expect(writes()).toHaveLength(1));
    const panel = sent().items[0]!.panel as Extract<
      NonNullable<MenuDocument['items'][number]['panel']>,
      { kind: 'columns-banner' }
    >;
    expect(panel.columns[2]).toMatchObject({
      links: [{ id: 'guide', label: null, target: { kind: 'site-page', key: 'sellers' } }, {}, {}],
    });
  });

  it('publishes the saved draft after a confirm', async () => {
    mount();
    await ready();
    press('Publish');
    fireEvent.click(dialog().getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.slice(0, 3)).toEqual([
      'POST',
      `storefront/admin/mega-menus/${ID}/publish`,
      { expectedVersion: 7 },
    ]);
    await expectToast('Menu published.');
  });

  it('says what an unfinished menu needs and keeps Publish off', async () => {
    mount(viewOf({ missing: [{ path: 'items[1].panel.tiles', code: 'incomplete' }] }));
    await ready();
    expect(button('Publish').getAttribute('aria-disabled')).toBe('true');
    press('Gift ideas: add at least 3 tiles');
    expect(screen.getByRole('heading', { name: 'Gift ideas' })).toBeTruthy();
  });

  it('restores an earlier version into the draft', async () => {
    mount();
    await ready();
    press('Versions');
    expect(dialog().getByText(/1 item added, 2 items changed, new order/)).toBeTruthy();
    fireEvent.click(dialog().getByRole('button', { name: 'Restore version 2' }));
    fireEvent.click(dialog().getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.slice(1, 3)).toEqual([
      `storefront/admin/mega-menus/${ID}/restore`,
      { expectedVersion: 7, version: 2 },
    ]);
  });

  it('offers a reload when another admin changed the menu', async () => {
    write = () => refused('storefront.conflict');
    mount();
    await ready();
    fireEvent.click(screen.getByRole('switch', { name: 'Show Offers to buyers' }));
    press('Save draft');
    await screen.findByText(/Another administrator changed this menu/);
    press('Reload the page');
    expect(router.refresh).toHaveBeenCalled();
  });

  it('offers a reload in the publish dialog when the menu has a newer version', async () => {
    write = () => refused('storefront.conflict');
    mount();
    await ready();
    press('Publish');
    fireEvent.click(dialog().getByRole('button', { name: 'Publish' }));
    await dialog().findByText(/Another administrator changed this menu/);
    fireEvent.click(dialog().getByRole('button', { name: 'Reload the page' }));
    expect(router.refresh).toHaveBeenCalled();
  });

  it('shows everything and changes nothing without the edit key', async () => {
    mount(viewOf(), false);
    expect(await screen.findByText(/You can view this menu but not change it/)).toBeTruthy();
    // The page list needs the edit key: it is not asked, and the page keeps a readable name.
    expect(reads('storefront/admin/link-pages')).toHaveLength(0);
    expect(button('Offers')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Publish|Add items|Remove item|Save/ })).toBeNull();
    for (const toggle of screen.getAllByRole('switch')) {
      expect(toggle.matches(':disabled')).toBe(true);
    }
    // The status of the saved draft stands in for the read it may not make.
    expect(screen.getByText('(Not live)')).toBeTruthy();
  });
});

describe('the mega menu preview', () => {
  it('draws the unsaved draft without what buyers do not get', async () => {
    mount();
    await ready();
    fireEvent.click(screen.getByRole('switch', { name: 'Show Offers to buyers' }));
    press('Preview');
    const preview = within(screen.getByTestId('menu-preview'));
    const bar = within(preview.getByRole('group', { name: 'Menu bar' }));
    expect(bar.getByText('Gift ideas')).toBeTruthy();
    expect(bar.queryByText('Offers')).toBeNull();
    expect(bar.queryByText('Gift cards')).toBeNull();
    expect(preview.getByText('Lamb shoulder, bone in')).toBeTruthy();
    expect(preview.queryByText('Gift cards')).toBeNull();
    // The left menu stays beside the mega menu (john, 23 Dec 2026).
    expect(preview.getByText('Browse products')).toBeTruthy();
  });

  it('shows the phone drawer in two levels, with the way to Browse products', async () => {
    mount();
    await ready();
    press('Preview');
    press('Mobile');
    const preview = within(screen.getByTestId('menu-preview'));
    expect(preview.getByText('Menu')).toBeTruthy();
    expect(preview.getByText('Browse products')).toBeTruthy();
    fireEvent.click(preview.getByRole('button', { name: 'Weekend barbecue' }));
    expect(preview.getByText('Steaks')).toBeTruthy();
    expect(preview.queryByText('Chops and cutlets')).toBeNull();
    fireEvent.click(preview.getByRole('button', { name: 'Lamb' }));
    expect(preview.getByText('Chops and cutlets')).toBeTruthy();
    fireEvent.click(preview.getByRole('button', { name: 'Back to the menu' }));
    expect(preview.getByText('Gift ideas')).toBeTruthy();
  });
});
