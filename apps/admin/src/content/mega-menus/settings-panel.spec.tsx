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
import type { MenuSettings } from './menu-settings-types.ts';
import { MenuSettingsPanel } from './settings-panel.tsx';
import { SETTINGS, answerOf, uuid } from '../../../test/mega-menus-data.ts';

const call = vi.mocked(callApi);
const API = 'storefront/admin/mega-menu-settings';
/** No page has "No mega menu", so the panel reads nothing when it opens. */
const ON: MenuSettings = { ...SETTINGS, noMenuPageCount: 0 };
const OFF: MenuSettings = { ...ON, enabled: false, defaultMenu: null, version: 1 };
const ok = (body: unknown) => ({ ok: true, status: 200, body }) as never;
const refused = (code: string, status = 409, fields: object[] = []) =>
  ({ ok: false, failure: { status, code, details: { fields } } }) as never;

const mount = (initial: MenuSettings = OFF, canPublish = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <MenuSettingsPanel initial={initial} canPublish={canPublish} csrfToken="c1" />
    </NextIntlClientProvider>,
  );
const toggle = () => screen.getByRole('switch', { name: 'Show the mega menu in the header' });
const choose = (id: string) =>
  fireEvent.change(screen.getByLabelText('Default menu'), { target: { value: id } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
const dialog = () => within(screen.getByRole('dialog'));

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

describe('Settings › Storefront › Mega menu', () => {
  it('turns on only with a default menu, and asks first', async () => {
    call.mockResolvedValue(ok({ ...ON, version: 2 }));
    mount();
    fireEvent.click(toggle());
    save();
    expect(screen.getAllByText(/Choose a published default menu/).length).toBeGreaterThan(0);
    expect(call).not.toHaveBeenCalled();
    choose(uuid(300));
    save();
    expect(dialog().getByText(/at once, with Main menu on every page/)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(dialog().getByRole('button', { name: 'Turn on' }));
    await expectToast('Mega menu settings saved.');
    expect(call.mock.calls).toEqual([
      ['PUT', API, { expectedVersion: 1, enabled: true, defaultMenuId: uuid(300) }, 'c1'],
    ]);
  });

  it('asks before it turns off, and Cancel sends nothing', () => {
    mount(ON);
    fireEvent.click(toggle());
    save();
    expect(dialog().getByText(/The bar leaves the site at once/)).toBeTruthy();
    fireEvent.click(dialog().getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(call).not.toHaveBeenCalled();
    expect(toggle().getAttribute('aria-checked')).toBe('false');
  });

  it('changes the default without a question, and says when it is not published any more', async () => {
    call.mockResolvedValue(
      refused('validation.failed', 400, [{ path: 'defaultMenuId', code: 'not-published' }]),
    );
    mount(ON);
    choose(uuid(301));
    save();
    expect((await screen.findAllByText(/no longer published/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the draft when another admin saved first, and saves from the new version', async () => {
    call.mockResolvedValueOnce(refused('storefront.conflict'));
    call.mockResolvedValueOnce(ok({ ...ON, version: 14 }));
    call.mockResolvedValueOnce(ok({ ...ON, version: 15 }));
    mount(ON);
    choose(uuid(303));
    save();
    await waitFor(() => expect(call.mock.calls).toHaveLength(2));
    expect(call.mock.calls[1]!.slice(0, 2)).toEqual(['GET', API]);
    expect(await screen.findByRole('button', { name: 'Show what changed' })).toBeTruthy();
    save();
    await expectToast('Mega menu settings saved.');
    expect(call.mock.calls[2]![2]).toEqual({
      expectedVersion: 14,
      enabled: true,
      defaultMenuId: uuid(303),
    });
  });

  it('is view-only without the publish key, and says when no menu is published', () => {
    mount({ ...OFF, menus: [], noMenuPageCount: 0 }, false);
    expect(toggle()).toHaveProperty('disabled', true);
    expect(screen.getByLabelText('Default menu')).toHaveProperty('disabled', true);
    expect(screen.getByText(/No menu is published yet/)).toBeTruthy();
    expect(screen.getByText(/You can view these settings/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('names the pages with no mega menu, and counts them while they cannot be read', async () => {
    call.mockResolvedValue(refused('access.unavailable', 503));
    mount(SETTINGS);
    expect(screen.getByRole('link', { name: 'Meat specialists' }).getAttribute('href')).toBe(
      `/content/mega-menus/${uuid(301)}/shown-on`,
    );
    expect(screen.getByText('No mega menu on 1 page or group.')).toBeTruthy();
    cleanup();
    call.mockImplementation((_, path) => Promise.resolve(ok(answerOf(path))));
    mount(SETTINGS);
    expect(await screen.findByText('No mega menu on: Cart.')).toBeTruthy();
  });
});
