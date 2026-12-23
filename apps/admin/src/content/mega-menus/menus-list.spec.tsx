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
import type { MenuList } from './menu-types.ts';
import { MenusList } from './menus-list.tsx';
import { LIST, PAGE_CHOICES, uuid, viewOf } from '../../../test/mega-menus-data.ts';

const call = vi.mocked(callApi);
const ok = (body: unknown) => ({ ok: true as const, status: 200, body }) as never;

function mount(list: MenuList = LIST, canEdit = true, canPublish = true) {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <MenusList
        list={list}
        gates={{ canEdit, canPublish, canUpload: false }}
        csrfToken="c1"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
}
const dialog = () => within(screen.getByRole('dialog'));
const act = (menu: string, item: string) => {
  fireEvent.click(screen.getByRole('button', { name: `Actions for ${menu}` }));
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
};

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  call.mockResolvedValue(ok(viewOf({ id: uuid(9) })));
});
afterEach(cleanup);

describe('the mega menus list', () => {
  it('shows each menu with its state, items and last change', () => {
    mount();
    const [, main, meat, ramadan] = screen.getAllByRole('row');
    expect(within(main!).getByRole('link', { name: 'Main menu' }).getAttribute('href')).toBe(
      `/content/mega-menus/${uuid(300)}`,
    );
    expect(within(main!).getByText('Unpublished changes')).toBeTruthy();
    expect(within(meat!).queryByText('Unpublished changes')).toBeNull();
    expect(within(ramadan!).getByText('Draft')).toBeTruthy();
    expect(within(main!).getByText(/23 Dec.*, John$/)).toBeTruthy();
  });

  it('starts a new menu empty and opens it', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'New mega menu' }));
    expect(dialog().getByRole<HTMLInputElement>('radio', { name: 'An empty menu' }).checked).toBe(
      true,
    );
    fireEvent.click(dialog().getByRole('button', { name: 'Create menu' }));
    expect(dialog().getByText('This field is required.')).toBeTruthy();
    fireEvent.change(dialog().getByLabelText('Name'), { target: { value: ' Summer ' } });
    fireEvent.click(dialog().getByRole('button', { name: 'Create menu' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/content/mega-menus/${uuid(9)}`));
    expect(call.mock.calls).toEqual([
      ['POST', 'storefront/admin/mega-menus', { name: 'Summer', start: { kind: 'empty' } }, 'c1'],
    ]);
  });

  it('copies a menu under its own new name', async () => {
    mount();
    act('Meat specialists', 'Make a copy…');
    fireEvent.click(dialog().getByRole('button', { name: 'Make a copy' }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(call.mock.calls[0]![2]).toEqual({
      name: 'Copy of Meat specialists',
      start: { kind: 'copy', menuId: uuid(301) },
    });
  });

  /** The pages read answers `items`; a write answers `write`. */
  const answer = (items: readonly unknown[], write: unknown) =>
    call.mockImplementation((method) =>
      Promise.resolve((method === 'GET' ? ok({ version: 9, items }) : write) as never),
    );
  const writes = () => call.mock.calls.filter(([method]) => method !== 'GET');
  const refusal = (code: string, status = 409) => ({
    ok: false,
    failure: { status, code, details: {} },
  });

  it('archives a menu no page was given, at the version of its row, and reads the list again', async () => {
    answer([], { ok: true, status: 204, body: null });
    mount();
    act('Ramadan 2027', 'Archive…');
    await waitFor(() =>
      expect(dialog().getByRole('button', { name: 'Archive menu' })).toHaveProperty(
        'disabled',
        false,
      ),
    );
    fireEvent.click(dialog().getByRole('button', { name: 'Archive menu' }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(writes()[0]!.slice(0, 3)).toEqual([
      'POST',
      `storefront/admin/mega-menus/${uuid(302)}/archive`,
      { expectedVersion: 5 },
    ]);
    await expectToast('Menu archived.');
  });

  it('names the pages a menu loses, and sends the version they were read at', async () => {
    answer(PAGE_CHOICES.slice(0, 2), { ok: true, status: 204, body: null });
    mount();
    act('Meat specialists', 'Archive…');
    expect(await dialog().findByText('Meat and poultry')).toBeTruthy();
    expect(dialog().getByText('Weekend barbecue')).toBeTruthy();
    fireEvent.click(dialog().getByRole('button', { name: 'Archive menu' }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(writes()[0]![2]).toEqual({ expectedVersion: 6, settingsVersion: 9 });
  });

  it('reads the pages again when the menu was given to one meanwhile', async () => {
    answer([], refusal('storefront.mega-menu-in-use'));
    mount();
    act('Meat specialists', 'Archive…');
    await waitFor(() =>
      expect(dialog().getByRole('button', { name: 'Archive menu' })).toHaveProperty(
        'disabled',
        false,
      ),
    );
    fireEvent.click(dialog().getByRole('button', { name: 'Archive menu' }));
    expect(await dialog().findByText(/given to pages meanwhile/)).toBeTruthy();
    answer(PAGE_CHOICES.slice(0, 1), { ok: true, status: 204, body: null });
    fireEvent.click(dialog().getByRole('button', { name: 'Try again' }));
    expect(await dialog().findByText('Meat and poultry')).toBeTruthy();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('never archives without having read the pages', async () => {
    call.mockResolvedValue(refusal('network', 0) as never);
    mount();
    act('Meat specialists', 'Archive…');
    expect(await dialog().findByText(/could not be read/)).toBeTruthy();
    fireEvent.click(dialog().getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(writes()).toEqual([]);
  });

  it('says where each menu is shown, and whether the site shows any', () => {
    mount();
    const [, main, meat, ramadan] = screen.getAllByRole('row');
    expect(within(main!).getByText('Default')).toBeTruthy();
    expect(within(main!).getByText('All other pages')).toBeTruthy();
    expect(within(meat!).getByText('4 pages or groups').getAttribute('href')).toBe(
      `/content/mega-menus/${uuid(301)}/shown-on`,
    );
    expect(within(ramadan!).getByText('Not used')).toBeTruthy();
    expect(screen.getByText(/The mega menu is on. Default: Main menu./)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open settings' }).getAttribute('href')).toBe(
      '/settings/storefront/mega-menu',
    );
    cleanup();
    mount({
      ...LIST,
      items: LIST.items.map((menu) => ({ ...menu, isDefault: false })),
      settings: { enabled: false, version: 1 },
    });
    expect(screen.getByText(/is off and has no default menu yet/)).toBeTruthy();
  });

  it('makes a published menu the default and leaves the switch as it is', async () => {
    mount({ ...LIST, settings: { enabled: false, version: 9 } });
    act('Meat specialists', 'Make default…');
    expect(dialog().getByText(/It replaces Main menu.*off/)).toBeTruthy();
    fireEvent.click(dialog().getByRole('button', { name: 'Make default' }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call.mock.calls[0]!.slice(0, 3)).toEqual([
      'PUT',
      'storefront/admin/mega-menu-settings',
      { expectedVersion: 9, enabled: false, defaultMenuId: uuid(301) },
    ]);
  });

  it('says why a draft is no default and why the default is not archived', () => {
    mount();
    const reasonOf = (menu: string, item: RegExp) => {
      fireEvent.click(screen.getByRole('button', { name: `Actions for ${menu}` }));
      const entry = screen.getByRole('menuitem', { name: item });
      expect(entry.getAttribute('aria-disabled')).toBe('true');
      return entry.parentElement!.textContent;
    };
    expect(reasonOf('Ramadan 2027', /Make default/)).toContain('Publish this menu first.');
    cleanup();
    mount();
    expect(reasonOf('Main menu', /Archive/)).toContain('Choose another default menu first.');
    expect(screen.queryByRole('menuitem', { name: /Make default/ })).toBeNull();
  });

  it('says why no menu can be added at the limit', () => {
    mount({ ...LIST, limits: { menus: 3 } });
    const add = screen.getByRole('button', { name: 'New mega menu' });
    expect(add.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(add);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(/the most allowed/)).toBeTruthy();
  });

  it('offers only what the admin may do', () => {
    mount(LIST, false, false);
    expect(screen.queryByRole('button', { name: 'New mega menu' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Main menu' }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'View',
      'Shown on…',
    ]);
  });
});
