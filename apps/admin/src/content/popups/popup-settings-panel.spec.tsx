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
import { PopupSettingsPanel } from './popup-settings-panel.tsx';
import { restDaysOf, type PopupSettings } from './popup-settings.ts';

const call = vi.mocked(callApi);
const API = 'storefront/admin/popup-settings';
const ON: PopupSettings = {
  version: 4,
  changedAt: '2026-12-20T01:00:00Z',
  enabled: true,
  restDays: 2,
  holdWithCart: false,
};
const OFF: PopupSettings = { ...ON, enabled: false };
const ALL = { edit: true, pause: true, approve: true };
const ok = (body: PopupSettings) => ({ ok: true, status: 200, body }) as never;
const refused = (code: string, status = 409) =>
  ({ ok: false, failure: { status, code, details: {} } }) as never;

const mount = (initial: PopupSettings = ON, gates = ALL) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PopupSettingsPanel initial={initial} gates={gates} csrfToken="c1" />
    </NextIntlClientProvider>,
  );
const shown = () => screen.getByRole('switch', { name: 'Show popups on the buyer site' });
const cart = () => screen.getByRole('switch', { name: 'Hold popups while the cart has items' });
const rest = () => screen.getByLabelText<HTMLInputElement>('Rest after any popup is closed (days)');
const typeRest = (value: string) => fireEvent.change(rest(), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
const confirm = (name: string) =>
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }));

beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('Popups › Settings', () => {
  it('asks before it turns popups off, and Cancel sends nothing', async () => {
    call.mockResolvedValue(ok({ ...OFF, version: 5 }));
    mount();
    fireEvent.click(shown());
    save();
    confirm('Cancel');
    expect(call).not.toHaveBeenCalled();
    save();
    confirm('Turn off');
    await expectToast('Popup settings saved. Buyers get them within a minute.');
    expect(call.mock.calls).toEqual([['POST', `${API}/turn-off`, {}, 'c1']]);
    expect(router.refresh).toHaveBeenCalled();
  });

  it('turns off before the rules change, and on after them', async () => {
    call.mockResolvedValueOnce(ok({ ...OFF, version: 5 }));
    call.mockResolvedValueOnce(ok({ ...OFF, version: 6, restDays: 7 }));
    mount();
    fireEvent.click(shown());
    typeRest('7');
    save();
    confirm('Turn off');
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(call.mock.calls.map((args) => args.slice(0, 3))).toEqual([
      ['POST', `${API}/turn-off`, {}],
      ['PUT', API, { expectedVersion: 5, restDays: 7, holdWithCart: false }],
    ]);

    cleanup();
    call.mockReset();
    call.mockResolvedValueOnce(ok({ ...OFF, version: 5, holdWithCart: true }));
    call.mockResolvedValueOnce(ok({ ...ON, version: 6, holdWithCart: true }));
    mount(OFF);
    fireEvent.click(shown());
    fireEvent.click(cart());
    save();
    confirm('Turn on');
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(call.mock.calls.map((args) => args.slice(0, 3))).toEqual([
      ['PUT', API, { expectedVersion: 4, restDays: 2, holdWithCart: true }],
      ['POST', `${API}/turn-on`, { expectedVersion: 5 }],
    ]);
  });

  it('saves the rules alone without a question', async () => {
    call.mockResolvedValue(ok({ ...ON, version: 5, restDays: 0 }));
    mount();
    typeRest('0');
    save();
    expect(screen.queryByRole('dialog')).toBeNull();
    await expectToast('Popup settings saved. Buyers get them within a minute.');
    expect(call.mock.calls[0]![2]).toEqual({
      expectedVersion: 4,
      restDays: 0,
      holdWithCart: false,
    });
  });

  it('sends nothing while the rest is not a whole number from 0 to 30', () => {
    mount();
    for (const typed of ['31', '', '1.5', '-1']) {
      typeRest(typed);
      save();
      expect(
        screen.getAllByText(/Enter a whole number of days from 0 to 30/).length,
      ).toBeGreaterThan(0);
    }
    expect(call).not.toHaveBeenCalled();
    expect([restDaysOf(' 30 '), restDaysOf('0'), restDaysOf('31'), restDaysOf('x')]).toEqual([
      30,
      0,
      null,
      null,
    ]);
  });

  it('keeps the draft when another admin saved first, and saves from the new version', async () => {
    call.mockResolvedValueOnce(refused('storefront.conflict'));
    call.mockResolvedValueOnce(ok({ ...ON, version: 9, holdWithCart: true }));
    call.mockResolvedValueOnce(ok({ ...ON, version: 10, restDays: 5 }));
    mount();
    typeRest('5');
    save();
    expect(await screen.findByRole('button', { name: 'Show what changed' })).toBeTruthy();
    expect(call.mock.calls[1]!.slice(0, 2)).toEqual(['GET', API]);
    expect(rest().value).toBe('5');
    save();
    await expectToast('Popup settings saved. Buyers get them within a minute.');
    expect(call.mock.calls[2]![2]).toMatchObject({ expectedVersion: 9, restDays: 5 });
  });

  it('keeps what was not saved when the second step fails, and sends only that again', async () => {
    call.mockResolvedValueOnce(ok({ ...OFF, version: 5 }));
    call.mockResolvedValueOnce(refused('access.unavailable', 503));
    call.mockResolvedValueOnce(ok({ ...OFF, version: 6, restDays: 7 }));
    mount();
    fireEvent.click(shown());
    typeRest('7');
    save();
    confirm('Turn off');
    expect(
      await screen.findByText(/Popups are off now, but your other changes are not saved/),
    ).toBeTruthy();
    expect(shown().getAttribute('aria-checked')).toBe('false');
    expect(rest().value).toBe('7');
    save();
    expect(screen.queryByRole('dialog')).toBeNull();
    await expectToast('Popup settings saved. Buyers get them within a minute.');
    expect(call.mock.calls[2]!.slice(0, 3)).toEqual([
      'PUT',
      API,
      { expectedVersion: 5, restDays: 7, holdWithCart: false },
    ]);
  });

  it('says that the rules are saved when turning on fails after them', async () => {
    call.mockResolvedValueOnce(ok({ ...OFF, version: 5, holdWithCart: true }));
    call.mockResolvedValueOnce(refused('access.unavailable', 503));
    mount(OFF);
    fireEvent.click(shown());
    fireEvent.click(cart());
    save();
    confirm('Turn on');
    expect(await screen.findByText(/settings are saved, but popups are still off/)).toBeTruthy();
  });

  it('tells an admin without the approve key that they cannot turn popups on again', () => {
    mount(ON, { edit: false, pause: true, approve: false });
    fireEvent.click(shown());
    save();
    expect(screen.getByText(/Turning them on again needs the approve permission/)).toBeTruthy();
  });

  it('opens each field only to its key', () => {
    const disabled = () =>
      [shown(), rest(), cart()].map((node) => (node as HTMLInputElement).disabled);
    mount(ON, { edit: false, pause: true, approve: false });
    expect(disabled()).toEqual([false, true, true]);
    cleanup();
    mount(OFF, { edit: false, pause: true, approve: false });
    expect(disabled()).toEqual([true, true, true]);
    expect(screen.getByText(/You can see these settings but not change them/)).toBeTruthy();
    cleanup();
    mount(ON, { edit: true, pause: false, approve: true });
    expect(disabled()).toEqual([true, false, false]);
    expect(screen.getByText(/Turning popups off needs the pause permission for/)).toBeTruthy();
  });
});
