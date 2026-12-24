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
import type { MenuPageChange, MenuPages, MenuSettings } from './menu-settings-types.ts';
import { ShownOn } from './shown-on.tsx';
import {
  PAGE_CHOICES,
  SETTINGS,
  answerOf,
  pageRow,
  uuid,
  viewOf,
} from '../../../test/mega-menus-data.ts';
import { agree } from '../../../test/confirm-question.ts';

const call = vi.mocked(callApi);
const MENU = uuid(301);
const API = 'storefront/admin/mega-menu-settings/pages';
const own: MenuPages = {
  version: 9,
  items: PAGE_CHOICES.filter((row) => row.menuId === MENU),
};
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const refused = (code: string, fields: { path: string; code: string }[] = []) => ({
  ok: false as const,
  failure: { status: code === 'validation.failed' ? 400 : 409, code, details: { fields } },
});
interface Sent {
  readonly expectedVersion: number;
  readonly changes: readonly MenuPageChange[];
}
let write: (body: Sent) => unknown;

function mount({
  pages = own,
  settings = SETTINGS,
  canPublish = true,
  published = true,
}: {
  pages?: MenuPages;
  settings?: MenuSettings;
  canPublish?: boolean;
  published?: boolean;
} = {}) {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ShownOn
        menu={{
          id: MENU,
          name: 'Meat specialists',
          status: 'published',
          published: published ? viewOf().published : null,
        }}
        settings={settings}
        pages={pages}
        access={{ pages: true, sellers: true, brands: false }}
        canPublish={canPublish}
        csrfToken="c1"
      />
    </NextIntlClientProvider>,
  );
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const dialog = () => within(screen.getByRole('dialog'));
const row = (name: string) => within(screen.getByText(name).closest('li')!);
const writes = () => call.mock.calls.filter(([method]) => method === 'PUT');
const save = () => press('Save changes');
/** Adds the first page the list offers under this name. */
async function addPage(name: string) {
  press('Add pages');
  fireEvent.click(dialog().getByRole('radio', { name: 'Page' }));
  fireEvent.click(dialog().getByRole('combobox'));
  fireEvent.click(await screen.findByRole('option', { name: new RegExp(name) }));
  fireEvent.click(dialog().getByRole('button', { name: 'Add 1 page' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  Element.prototype.scrollIntoView = () => {};
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  write = ({ changes }) =>
    ok({
      version: 10,
      items: changes.flatMap(({ target, choice }) =>
        choice === null ? [] : [pageRow(target, `Saved ${target}`, choice)],
      ),
    });
  call.mockImplementation((method, path, body) =>
    Promise.resolve((method === 'PUT' ? write(body as Sent) : ok(answerOf(path))) as never),
  );
});
afterEach(cleanup);

describe('the Shown on tab', () => {
  it('names the pages, a page that is not live and a target that is gone', async () => {
    mount();
    expect(row('Meat and poultry').getByText('Category · /c/meat-and-poultry')).toBeTruthy();
    // Its name is left out of the read; the page list names it for an admin who may edit.
    expect(await screen.findByText('Ramadan 2027')).toBeTruthy();
    expect(row('Ramadan 2027').getByText('Not live')).toBeTruthy();
    expect(row('Store 0000003C').getByText('Target missing')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });

  it('saves the switches of a category and the pages taken off in one request', async () => {
    mount();
    fireEvent.click(row('Meat and poultry').getByRole('switch', { name: /Products in this/ }));
    press('Remove 1 missing page');
    await agree();
    save();
    await expectToast('Pages saved.');
    expect(writes()).toEqual([
      [
        'PUT',
        API,
        {
          expectedVersion: 9,
          changes: [
            { target: `seller:${uuid(60)}`, choice: null },
            {
              target: `category:${uuid(1)}`,
              choice: { menuId: MENU, includeSubcategories: true, includeProducts: true },
            },
          ],
        },
        'c1',
      ],
    ]);
    // Saved: nothing left to save, and the next save goes from the new version.
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Remove Weekend barbecue/ }));
    await agree();
    save();
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect((writes()[1]![2] as Sent).expectedVersion).toBe(10);
  });

  it('says which menu a page leaves, before and at the save', async () => {
    mount();
    await addPage('Sellers');
    expect(row('Sellers').getByText('Has Sellers and help now')).toBeTruthy();
    save();
    expect(dialog().getByText('Sellers (now: Sellers and help)')).toBeTruthy();
    expect(writes()).toEqual([]);
    fireEvent.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect((writes()[0]![2] as Sent).changes).toEqual([
      { target: 'site-page:sellers', choice: { menuId: MENU } },
    ]);
  });

  it('adds groups and stores together, and does not offer what is there already', async () => {
    mount({
      pages: { version: 9, items: [pageRow('group:all-brands', 'All brands')] },
    });
    press('Add pages');
    expect(dialog().queryByRole('checkbox', { name: 'All brands' })).toBeNull();
    // No key for brands: no such type.
    expect(dialog().queryByRole('radio', { name: 'Brand' })).toBeNull();
    fireEvent.click(dialog().getByRole('checkbox', { name: 'All products' }));
    fireEvent.click(dialog().getByRole('radio', { name: 'Store' }));
    expect(dialog().getByText('Add stores…')).toBeTruthy();
    fireEvent.click(dialog().getByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: /Harvest Lane/ }));
    // The stores are read with a POST, which the panel server refuses without the token.
    expect(call).toHaveBeenCalledWith(
      'POST',
      'sellers/admin/sellers/list',
      expect.anything(),
      'c1',
    );
    expect(dialog().getByText('Also chosen: 1 group.')).toBeTruthy();
    fireEvent.click(dialog().getByRole('button', { name: 'Add 2 pages' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(call).toHaveBeenCalledWith(
      'GET',
      `${API}?targets=group:all-products,seller:${uuid(62)}`,
    );
    expect(screen.getByText('All products')).toBeTruthy();
    expect(screen.getByText('Harvest Lane')).toBeTruthy();
  });

  it('keeps the edits when another admin saved first, on top of the new list', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: /Remove Weekend barbecue/ }));
    await agree();
    write = () => refused('storefront.conflict');
    call.mockImplementation((method, path, body) =>
      Promise.resolve(
        (method === 'PUT'
          ? write(body as Sent)
          : path === `${API}?menuId=${MENU}`
            ? ok({ version: 12, items: [...own.items, pageRow('site-page:offers', 'Offers')] })
            : ok(answerOf(path))) as never,
      ),
    );
    save();
    expect(await screen.findByText(/your changes are still here/)).toBeTruthy();
    expect(screen.getByText('Offers')).toBeTruthy();
    expect(screen.queryByText('Weekend barbecue')).toBeNull();
    write = () => ok({ version: 13, items: [] });
    save();
    await expectToast('Pages saved.');
    expect(writes()[1]![2]).toEqual({
      expectedVersion: 12,
      changes: [{ target: `landing-page:${uuid(50)}`, choice: null }],
    });
  });

  it('names the menu that took an added page meanwhile, and asks before it takes it back', async () => {
    mount();
    // Offers follows the default menu when it is added.
    await addPage('Offers');
    expect(row('Offers').queryByText(/^Has /)).toBeNull();
    let targets = () =>
      ok({
        version: 12,
        items: [pageRow('site-page:offers', 'Offers', { menuId: uuid(303) })],
      }) as unknown;
    call.mockImplementation((method, path, body) =>
      Promise.resolve(
        (method === 'PUT'
          ? write(body as Sent)
          : path === `${API}?menuId=${MENU}`
            ? ok({ version: 12, items: own.items })
            : path === `${API}?targets=site-page:offers`
              ? targets()
              : ok(answerOf(path))) as never,
      ),
    );
    write = () => refused('storefront.conflict');
    const taken = targets;
    targets = () => refused('access.unavailable');
    save();
    expect(await screen.findByText(/new list could not be read/)).toBeTruthy();
    targets = taken;
    save();
    expect(await row('Offers').findByText('Has Sellers and help now')).toBeTruthy();
    expect(writes()).toHaveLength(2);
    save();
    expect(dialog().getByText('Offers (now: Sellers and help)')).toBeTruthy();
    expect(writes()).toHaveLength(2);
    write = () => ok({ version: 13, items: [pageRow('site-page:offers', 'Offers')] });
    fireEvent.click(dialog().getByRole('button', { name: 'Save' }));
    await expectToast('Pages saved.');
    expect(writes()[2]![2]).toMatchObject({ expectedVersion: 12 });
  });

  it('marks the page a refused save names', async () => {
    mount();
    await addPage('Offers');
    write = () => refused('validation.failed', [{ path: 'changes[0].target', code: 'not-found' }]);
    save();
    expect(await screen.findByText(/Nothing was saved/)).toBeTruthy();
    expect(row('Offers').getByText('Target missing')).toBeTruthy();
  });

  it('takes no pages before the first publish, and changes nothing without the key', () => {
    mount({ pages: { version: 9, items: [] }, published: false });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add pages' }).disabled).toBe(
      true,
    );
    expect(screen.getByText(/Publish this menu before you add pages/)).toBeTruthy();
    cleanup();
    mount({ canPublish: false });
    expect(screen.queryByRole('button', { name: 'Add pages' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    for (const toggle of screen.getAllByRole<HTMLButtonElement>('switch')) {
      expect(toggle.disabled).toBe(true);
    }
  });

  it('says what the default menu covers, and that the mega menu is off', () => {
    mount({
      settings: {
        ...SETTINGS,
        enabled: false,
        defaultMenu: { id: MENU, name: 'Meat specialists' },
      },
      pages: { version: 9, items: [] },
    });
    expect(screen.getByText('Default')).toBeTruthy();
    expect(screen.getByText('Nothing added. It is shown on all other pages.')).toBeTruthy();
    expect(screen.getByText(/The mega menu is off/)).toBeTruthy();
  });
});
