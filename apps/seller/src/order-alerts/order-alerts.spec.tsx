// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const chime = vi.hoisted(() => ({ play: vi.fn(), unlock: vi.fn(), ready: vi.fn() }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../notifications/panel-chime.ts', () => ({ panelChime: () => chime }));

import { callApi } from '../api/client.ts';
import { OrderAlerts } from './order-alerts.tsx';
import type { PushView } from '../push/types.ts';
import {
  ORDER_ALERTS_PATH,
  orderAlertsOf,
  soundDefaultsOf,
  type OrderAlertsInForce,
  type OrderAlertsView,
  type ShopOrderAlerts,
} from './types.ts';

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
  phoneNotifications: false,
};
const NOTHING: ShopOrderAlerts = {
  tone: null,
  volume: null,
  repeat: null,
  phoneNotifications: true,
};
const view = (over: Partial<OrderAlertsView> = {}): OrderAlertsView => ({
  version: 0,
  shop: NOTHING,
  platform: PLATFORM,
  inForce: PLATFORM,
  ...over,
});
const STORED = 'mp.seller.notices';
const stored = (key: string) => window.localStorage.getItem(`${STORED}.${key}`);

const mount = (
  initial = view(),
  { canEdit = true, hearsOrders = true, push = null as PushView | null } = {},
) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <OrderAlerts
        initial={initial}
        lastChanged={null}
        csrfToken="csrf"
        canEdit={canEdit}
        hearsOrders={hearsOrders}
        push={push}
      />
    </NextIntlClientProvider>,
  );
const shop = () => within(screen.getByRole('region', { name: 'For the whole shop' }));
const device = () => within(screen.getByRole('region', { name: 'On this device' }));
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
const puts = () => call.mock.calls.filter(([method]) => method === 'PUT');

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  chime.play.mockResolvedValue(true);
});
afterEach(cleanup);

describe('order alerts answer', () => {
  it('is taken only when it is whole', () => {
    expect(orderAlertsOf(view())).toEqual(view());
    for (const bad of [
      null,
      {},
      { ...view(), version: '1' },
      { ...view(), shop: { ...NOTHING, tone: 'siren' } },
      { ...view(), inForce: { ...PLATFORM, repeat: 'yes' } },
      { ...view(), shop: { ...NOTHING, phoneNotifications: null } },
      { ...view(), platform: { ...PLATFORM, phoneNotifications: undefined } },
    ]) {
      expect(orderAlertsOf(bad)).toBeNull();
    }
  });
});

describe('For the whole shop', () => {
  it('saves the three choices with the version read, and this panel follows at once', async () => {
    const inForce = { ...PLATFORM, tone: 'bell' as const, repeat: false };
    call.mockImplementation(
      (method) =>
        Promise.resolve(
          method === 'PUT'
            ? {
                ok: true,
                status: 200,
                body: view({
                  version: 4,
                  shop: { ...NOTHING, tone: 'bell', repeat: false },
                  inForce,
                }),
              }
            : { ok: true, status: 200, body: { items: [], next: null } },
        ) as never,
    );
    mount(view({ version: 3 }));
    fireEvent.change(shop().getByLabelText('Sound'), { target: { value: 'bell' } });
    fireEvent.click(shop().getByRole('switch', { name: 'Keep ringing until answered' }));
    save();
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toEqual([
      'PUT',
      ORDER_ALERTS_PATH,
      { expectedVersion: 3, tone: 'bell', volume: null, repeat: false, phoneNotifications: true },
      'csrf',
    ]);
    await waitFor(() =>
      expect(JSON.parse(stored('defaults') ?? '{}')).toEqual(soundDefaultsOf(inForce)),
    );
  });

  it('names what a choice that is not made follows, and going back to it is no change', () => {
    mount();
    const sound = shop().getByLabelText<HTMLSelectElement>('Sound');
    expect(sound.selectedOptions[0]?.text).toBe('Default (Rising notes)');
    const repeat = shop().getByRole('switch', { name: 'Keep ringing until answered' });
    fireEvent.click(repeat);
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeTruthy();
    fireEvent.click(repeat);
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('keeps the repeats on where the platform does', () => {
    const platform = { ...PLATFORM, sellerMayTurnOff: false };
    mount(view({ platform, inForce: platform, shop: { ...NOTHING, repeat: false } }));
    const repeat = shop().getByRole<HTMLButtonElement>('switch', {
      name: 'Keep ringing until answered',
    });
    expect(repeat.disabled).toBe(true);
    expect(repeat.getAttribute('aria-checked')).toBe('true');
    const sound = device().getByRole<HTMLButtonElement>('switch', { name: 'Order sound' });
    expect(sound.disabled).toBe(true);
    expect(sound.getAttribute('aria-checked')).toBe('true');
    expect(screen.getAllByText('On, set by Mondapac')).toHaveLength(2);
  });

  it('leaves the repeats to the shop where the platform has them off, though the sound is kept on', () => {
    const platform = { ...PLATFORM, repeat: false, sellerMayTurnOff: false };
    mount(view({ platform, inForce: platform }));
    const repeat = shop().getByRole<HTMLButtonElement>('switch', {
      name: 'Keep ringing until answered',
    });
    expect(repeat.disabled).toBe(false);
    expect(repeat.getAttribute('aria-checked')).toBe('false');
    expect(screen.getAllByText('On, set by Mondapac')).toHaveLength(1);
    fireEvent.click(repeat);
    expect(repeat.getAttribute('aria-checked')).toBe('true');
  });

  it('is view only without the edit key, and this device stays a choice', () => {
    mount(view(), { canEdit: false });
    expect(shop().getByLabelText<HTMLSelectElement>('Sound').disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(device().getByLabelText<HTMLSelectElement>('Sound').disabled).toBe(false);
  });
});

describe('On this device', () => {
  it('saves each change at once, without a call, and follows the shop again when asked', async () => {
    mount(view({ inForce: { ...PLATFORM, tone: 'bell' } }));
    const sound = device().getByLabelText<HTMLSelectElement>('Sound');
    await waitFor(() => expect(sound.selectedOptions[0]?.text).toBe('Same as shop (Shop bell)'));
    fireEvent.change(sound, { target: { value: 'phone' } });
    expect(stored('tone')).toBe('phone');
    expect(sound.value).toBe('phone');
    fireEvent.change(sound, { target: { value: '' } });
    expect(stored('tone')).toBeNull();
    fireEvent.click(device().getByRole('switch', { name: 'Order sound' }));
    expect(stored('sound')).toBe('off');
    expect(call).not.toHaveBeenCalled();
  });

  it('plays the sound it would ring with, and says when the browser blocks it', async () => {
    mount(view({ inForce: { ...PLATFORM, tone: 'bell' } }));
    fireEvent.change(device().getByLabelText('Volume'), { target: { value: 'normal' } });
    chime.play.mockResolvedValue(false);
    fireEvent.click(device().getByRole('button', { name: 'Test sound' }));
    expect(chime.play).toHaveBeenCalledWith('bell', 0.25);
    expect((await screen.findByRole('alert')).textContent).toMatch(/browser blocked the sound/);
  });

  it('is not shown to a member who sees no orders', () => {
    mount(view(), { hearsOrders: false });
    expect(screen.queryByRole('region', { name: 'On this device' })).toBeNull();
  });
});
