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
import { LIST, uuid, viewOf } from '../../../test/mega-menus-data.ts';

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

  it('archives a menu at the version of its row and reads the list again', async () => {
    call.mockResolvedValue({ ok: true, status: 204, body: null } as never);
    mount();
    act('Ramadan 2027', 'Archive…');
    fireEvent.click(dialog().getByRole('button', { name: 'Archive menu' }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call.mock.calls[0]!.slice(0, 3)).toEqual([
      'POST',
      `storefront/admin/mega-menus/${uuid(302)}/archive`,
      { expectedVersion: 5 },
    ]);
    await expectToast('Menu archived.');
  });

  it.each([
    ['storefront.mega-menu-is-default', /This is the default menu/],
    ['storefront.mega-menu-in-use', /This menu was given to pages/],
  ])('says why a menu is not archived: %s', async (code, text) => {
    call.mockResolvedValue({ ok: false, failure: { status: 409, code, details: {} } } as never);
    mount();
    act('Main menu', 'Archive…');
    fireEvent.click(dialog().getByRole('button', { name: 'Archive menu' }));
    expect(await dialog().findByText(text)).toBeTruthy();
    expect(router.refresh).not.toHaveBeenCalled();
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
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['View']);
  });
});
