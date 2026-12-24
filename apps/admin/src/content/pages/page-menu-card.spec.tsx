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
import { answerOf, pageRow, uuid } from '../../../test/mega-menus-data.ts';
import type { MenuPageRow } from '../mega-menus/menu-settings-types.ts';
import { PageMenuCard } from './page-menu-card.tsx';
import { pageMenuTargets } from './page-menu.ts';
import { page } from './test-data.ts';

const call = vi.mocked(callApi);
const API = 'storefront/admin/mega-menu-settings/pages';
const OWN = 'landing-page:own';
const GROUP = 'group:all-landing-pages';
const ok = (body: unknown) => ({ ok: true, status: 200, body });
const refused = (code: string) => ({ ok: false, failure: { status: 409, code, details: {} } });
let items: readonly MenuPageRow[];
let write: () => unknown;

const mount = (canChange = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PageMenuCard targets={{ own: OWN, group: GROUP }} canChange={canChange} csrfToken="c1" />
    </NextIntlClientProvider>,
  );
const dialog = () => within(screen.getByRole('dialog'));
const open = async () =>
  fireEvent.click(await screen.findByRole('button', { name: 'Change the mega menu of this page' }));
const choose = (value: string) => {
  fireEvent.change(dialog().getByRole('combobox'), { target: { value } });
  fireEvent.click(dialog().getByRole('button', { name: 'Save' }));
};
const writes = () => call.mock.calls.filter(([method]) => method === 'PUT').map((args) => args[2]);

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  items = [];
  call.mockImplementation((method, path) =>
    Promise.resolve(
      (method === 'PUT'
        ? write()
        : path.startsWith(API)
          ? ok({ version: 9, items })
          : ok(answerOf(path))) as never,
    ),
  );
});
afterEach(cleanup);

describe('the mega menu of a page', () => {
  it('shows the default menu, and gives the page another one at once', async () => {
    write = () => ok({ version: 10, items: [pageRow(OWN, 'Own')] });
    mount();
    expect(await screen.findByText('Default (Main menu)')).toBeTruthy();
    expect(screen.getByText(/without publishing the page/)).toBeTruthy();
    expect(call).toHaveBeenCalledWith('GET', `${API}?targets=${OWN},${GROUP}`);
    await open();
    choose(uuid(301));
    await expectToast('Mega menu of this page saved.');
    expect(writes()).toEqual([
      { expectedVersion: 9, changes: [{ target: OWN, choice: { menuId: uuid(301) } }] },
    ]);
    expect(screen.getByText('Meat specialists')).toBeTruthy();
  });

  it('follows the group of its kind before the default menu', async () => {
    items = [pageRow(GROUP, 'All landing pages', { menuId: null })];
    mount();
    expect(await screen.findByText('Same as all landing pages (No mega menu)')).toBeTruthy();
  });

  it('goes back to the default with an empty choice, and to none with no menu', async () => {
    items = [pageRow(OWN, 'Own')];
    write = () => ok({ version: 10, items: [] });
    mount();
    await open();
    choose('default');
    await expectToast('Mega menu of this page saved.');
    write = () => ok({ version: 11, items: [pageRow(OWN, 'Own', { menuId: null })] });
    await open();
    choose('none');
    await waitFor(() => expect(screen.getByText('No mega menu')).toBeTruthy());
    expect(writes()).toEqual([
      { expectedVersion: 9, changes: [{ target: OWN, choice: null }] },
      { expectedVersion: 10, changes: [{ target: OWN, choice: { menuId: null } }] },
    ]);
  });

  it('reads the settings again when they changed first, and keeps the choice', async () => {
    write = () => refused('storefront.conflict');
    mount();
    await open();
    choose(uuid(303));
    expect(await dialog().findByText(/changed first/)).toBeTruthy();
    expect(dialog().getByRole<HTMLSelectElement>('combobox').value).toBe(uuid(303));
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('offers no change without the publish key, and another try after a failed read', async () => {
    mount(false);
    await screen.findByText('Default (Main menu)');
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    call.mockResolvedValue(refused('access.unavailable') as never);
    mount();
    expect(await screen.findByText(/could not be read/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});

describe('which target a page of the editor is', () => {
  const system = (systemKey: string, path: string, templateKey = `system.${systemKey}`) =>
    pageMenuTargets(page({ kind: 'system', id: null, systemKey, path, templateKey }));
  it('names landing pages by id and system pages by key', () => {
    expect(pageMenuTargets(page())).toEqual({ own: `landing-page:${page().id}`, group: GROUP });
    expect(system('home', '/')).toEqual({ own: 'site-page:home', group: null });
    expect(system('help-returns', '/help/returns', 'system.info')).toEqual({
      own: 'info-page:help-returns',
      group: 'group:all-help-pages',
    });
    expect(system('terms', '/terms', 'system.info')?.group).toBeNull();
    expect(system('club', '/club', 'system.membership')).toEqual({
      own: 'info-page:club',
      group: null,
    });
  });
  it('has none for checkout and for the templates of many pages', () => {
    for (const key of ['checkout', 'order-confirmation', 'category', 'product', 'seller']) {
      expect(system(key, `/${key}`)).toBeNull();
    }
  });
});
