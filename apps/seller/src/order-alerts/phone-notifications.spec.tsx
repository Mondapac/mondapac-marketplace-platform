// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../notifications/panel-chime.ts', () => ({ panelChime: () => ({ play: vi.fn() }) }));

import { callApi } from '../api/client.ts';
import { browserPush } from '../push/browser-push.testing.ts';
import type { PushDevice, PushView } from '../push/types.ts';
import { OrderAlerts } from './order-alerts.tsx';
import type { OrderAlertsInForce, OrderAlertsView } from './types.ts';

const call = vi.mocked(callApi);
const PLATFORM: OrderAlertsInForce = {
  tone: 'rising',
  volume: 'maximum',
  repeat: true,
  firstSeconds: 10,
  laterSeconds: 30,
  silenceMinutes: 5,
  sellerMayTurnOff: true,
  counterScreen: true,
  phoneNotifications: true,
};
const view = (platform: boolean, shop: boolean): OrderAlertsView => ({
  version: 2,
  shop: { tone: null, volume: null, repeat: null, phoneNotifications: shop },
  platform: { ...PLATFORM, phoneNotifications: platform },
  inForce: { ...PLATFORM, phoneNotifications: platform && shop },
});
const device = (id: string, name: string): PushDevice => ({
  id,
  device: name,
  createdAt: '2026-12-20T10:00:00Z',
  renewedAt: '2026-12-22T10:00:00Z',
  lastSentAt: null,
  current: false,
});
const PHONE = device('phone', 'chrome.android');
const LAPTOP = device('laptop', 'firefox.windows');
const push = (over: Partial<PushView> = {}): PushView => ({
  publicKey: 'AQID',
  limit: 10,
  devices: [],
  ...over,
});

const mount = (alerts: OrderAlertsView, devices: PushView | null, canEdit = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <OrderAlerts
        initial={alerts}
        lastChanged={null}
        csrfToken="csrf"
        canEdit={canEdit}
        hearsOrders
        push={devices}
      />
    </NextIntlClientProvider>,
  );
const HERE = 'Notifications on this device';
const SHOP = 'Phone notifications for the team';
const theSwitch = (name: string) => screen.getByRole<HTMLButtonElement>('switch', { name });
const isOn = (name: string) => theSwitch(name).getAttribute('aria-checked') === 'true';
const sent = (method: string) => call.mock.calls.filter(([m]) => m === method);

let browser: ReturnType<typeof browserPush>;
let onTheApi: PushDevice[];
beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  browser = browserPush();
  onTheApi = [];
  call.mockImplementation((method, path) => {
    if (path.startsWith('sellers/')) {
      return Promise.resolve({ ok: true, status: 200, body: { items: [] } }) as never;
    }
    if (method === 'POST') {
      onTheApi = [PHONE, ...onTheApi];
      return Promise.resolve({ ok: true, status: 200, body: PHONE }) as never;
    }
    return Promise.resolve({
      ok: true,
      status: 200,
      body: method === 'GET' ? push({ devices: onTheApi }) : null,
    }) as never;
  });
});
afterEach(cleanup);

describe('phone notifications on Order alerts', () => {
  it('are not there at all while Mondapac has them off', () => {
    mount(view(false, true), push({ publicKey: null, devices: [PHONE] }));
    expect(screen.queryByRole('switch', { name: SHOP })).toBeNull();
    expect(screen.queryByText(HERE)).toBeNull();
    expect(screen.queryByText('Your devices with notifications')).toBeNull();
  });

  it('turn on for this device from its switch, and off again', async () => {
    mount(view(true, true), push());
    await waitFor(() => expect(theSwitch(HERE).disabled).toBe(false));
    expect(isOn(HERE)).toBe(false);
    fireEvent.click(theSwitch(HERE));
    await waitFor(() => expect(isOn(HERE)).toBe(true));
    const list = within(
      await screen.findByRole('region', { name: 'Your devices with notifications' }),
    );
    expect(list.getByText('Chrome on Android')).toBeTruthy();
    expect(list.getByText('This device')).toBeTruthy();
    await waitFor(() => expect(theSwitch(HERE).disabled).toBe(false));
    fireEvent.click(theSwitch(HERE));
    await waitFor(() => expect(isOn(HERE)).toBe(false));
    expect(sent('DELETE')[0]?.[1]).toBe('notifications/seller/push/devices/phone');
    expect(browser.subscription).toBeNull();
    expect(screen.queryByText('Chrome on Android')).toBeNull();
  });

  it('turn off for another device from the list, and leave this one as it is', async () => {
    browser.subscribed('AQID');
    window.localStorage.setItem('mp.seller.push.device', 'phone');
    mount(view(true, true), push({ devices: [PHONE, LAPTOP] }));
    await waitFor(() => expect(isOn(HERE)).toBe(true));
    fireEvent.click(
      screen.getByRole('button', { name: 'Turn off notifications on Firefox on Windows' }),
    );
    await waitFor(() => expect(screen.queryByText('Firefox on Windows')).toBeNull());
    expect(isOn(HERE)).toBe(true);
    expect(browser.subscription).not.toBeNull();
  });

  it('say what to do when the browser refuses', async () => {
    mount(view(true, true), push());
    await waitFor(() => expect(theSwitch(HERE).disabled).toBe(false));
    browser.permission = 'default';
    fireEvent.click(theSwitch(HERE));
    expect((await screen.findByRole('alert')).textContent).toMatch(/choose Allow/);
    browser.permission = 'denied';
    fireEvent.click(theSwitch(HERE));
    await screen.findByText(/Notifications are blocked for this site\. Allow them/);
    expect(theSwitch(HERE).disabled).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('show the Home Screen steps on an iPhone in its browser', async () => {
    Reflect.deleteProperty(window, 'PushManager');
    const userAgent = vi
      .spyOn(window.navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Safari');
    mount(view(true, true), push());
    await screen.findByText(/Add to Home Screen, then Add/);
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.queryByRole('switch', { name: HERE })).toBeNull();
    userAgent.mockRestore();
  });

  it('follow the switch of the shop once it is saved', async () => {
    mount(view(true, false), push({ publicKey: null }));
    await screen.findByText('Phone notifications are off for the whole shop.');
    expect(theSwitch(HERE).disabled).toBe(true);
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { ...view(true, true), version: 3 },
    });
    fireEvent.click(theSwitch(SHOP));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(theSwitch(HERE).disabled).toBe(false));
    expect(sent('PUT')[0]?.[2]).toEqual({
      expectedVersion: 2,
      tone: null,
      volume: null,
      repeat: null,
      phoneNotifications: true,
    });
  });

  it('say that a device that is on waits for the shop', async () => {
    browser.subscribed('AQID');
    window.localStorage.setItem('mp.seller.push.device', 'phone');
    mount(view(true, false), push({ publicKey: null, devices: [PHONE] }));
    await screen.findByText('On, paused by your shop');
    expect(theSwitch(HERE).disabled).toBe(false);
  });

  it('leave the shop switch to those who may change the shop', () => {
    mount(view(true, true), push(), false);
    expect(theSwitch(SHOP).disabled).toBe(true);
  });

  it('say so when they cannot be turned on now', async () => {
    mount(view(true, true), null);
    await screen.findByText(/aren't available right now/);
    expect(theSwitch(HERE).disabled).toBe(true);
  });
});
