// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { STEP_UP_CANCELLED, StepUpProvider } from '../step-up/step-up.tsx';
import { expectToast } from '../../test/toast-spy.ts';
import { promotionsProblemOf } from './errors.ts';
import { PromotionsSettingsPanel } from './promotions-settings-panel.tsx';
import type { FirstOrderView, FreeDeliveryView, MarketSwitch } from './types.ts';

const call = vi.mocked(callApi);
const ok = <T,>(body: T) => ({ ok: true as const, status: 200, body });
const refused = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});

const firstOrder = (over: Partial<FirstOrderView> = {}): FirstOrderView => ({
  source: 'stored',
  currency: 'AUD',
  waitingFor: null,
  settings: {
    enabled: true,
    kind: 'FIXED',
    percentBps: null,
    amountMinor: '800',
    capMinor: null,
    minSpendMinor: '3000',
    monthlyBudgetMinor: '100000',
  },
  ...over,
});
const SELLER_A = '0190a000-0000-7000-8000-00000000000a';
const SELLER_B = '0190b000-0000-7000-8000-00000000000b';
const freeDelivery = (over: Partial<FreeDeliveryView> = {}): FreeDeliveryView => ({
  currency: 'AUD',
  version: 3,
  enabled: true,
  waitingFor: null,
  mode: 'WHOLE_CART',
  defaultMinor: '9900',
  sellerDefaultMinor: '4000',
  zones: [{ zoneCode: 'logan', thresholdMinor: '6000' }],
  sellers: [{ sellerId: SELLER_A, thresholdMinor: '3000' }],
  areas: [
    { code: 'brisbane', names: { en: 'Greater Brisbane' }, region: 'QLD', deliveryEnabled: true },
    { code: 'ipswich', names: { en: 'Ipswich' }, region: 'QLD', deliveryEnabled: false },
    { code: 'logan', names: { en: 'Logan' }, region: 'QLD', deliveryEnabled: true },
  ],
  ...over,
});
const on: MarketSwitch = { status: 'active', updatedAt: '2026-11-03T02:00:00.000Z' };
const off: MarketSwitch = { status: 'off', updatedAt: null };

const FREE_DELIVERY = 'promotions/admin/free-delivery';

/** The GET answers of an active market; a test overrides what it needs. */
function serve(order: FirstOrderView = firstOrder(), delivery: FreeDeliveryView = freeDelivery()) {
  call.mockImplementation((method, path, body) => {
    if (method === 'GET' && path === 'promotions/admin/first-order')
      return Promise.resolve(ok(order));
    if (method === 'GET' && path === FREE_DELIVERY) return Promise.resolve(ok(delivery));
    // The store names of the sellers with a number of their own, and the picker's search.
    if (method === 'POST' && path === 'sellers/admin/list') {
      const search = (body as { search?: string } | undefined)?.search;
      return Promise.resolve(
        ok({
          items:
            search === undefined
              ? [{ sellerId: SELLER_A, storeName: 'Paddington Bakehouse' }]
              : [{ sellerId: SELLER_B, storeName: 'Mt Gravatt Fresh Produce' }],
          next: null,
        }),
      );
    }
    return Promise.resolve(refused(500, 'unexpected'));
  });
}
function mount(
  initial: MarketSwitch = on,
  manageSwitch = true,
  managePromotions = true,
  findSellers = true,
) {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PromotionsSettingsPanel
        initial={initial}
        canManageSwitch={manageSwitch}
        canManagePromotions={managePromotions}
        canFindSellers={findSellers}
        csrfToken="csrf"
      />
    </NextIntlClientProvider>,
  );
}
const bar = () => screen.queryByRole('region', { name: 'Unsaved changes' });
const save = () => fireEvent.click(within(bar()!).getByRole('button', { name: /^Save/ }));
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('Settings → Promotions', () => {
  it('shows the switch, the first-order discount and free delivery of an active market', async () => {
    serve();
    mount();
    expect(screen.getByRole('heading', { name: 'Promotion rules', level: 1 })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'First-order discount' })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Amount off').value).toBe('8.00');
    expect(screen.getByLabelText<HTMLInputElement>('Minimum spend').value).toBe('30.00');
    expect(screen.getByLabelText<HTMLInputElement>('Monthly budget').value).toBe('1000.00');
    expect(screen.getByLabelText<HTMLInputElement>('Default amount').value).toBe('99.00');
    expect(bar()).toBeNull();
  });

  it('keeps the save bar away until the cards have their values', async () => {
    // The cards' reads never answer: the page stays on their skeleton.
    call.mockImplementation(() => new Promise(() => undefined));
    mount();
    fireEvent.click(screen.getByLabelText('Promotions'));
    expect(bar()).toBeNull();
    // Once the values are there, the same change shows the bar.
    cleanup();
    serve();
    mount();
    await screen.findByRole('heading', { name: 'First-order discount' });
    fireEvent.click(screen.getByLabelText('Promotions'));
    expect(bar()).not.toBeNull();
  });

  it('does not read the cards while the market is off, and says why', () => {
    mount(off);
    expect(call).not.toHaveBeenCalled();
    expect(screen.getByText(/Promotions are off in this market/)).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'First-order discount' })).toBeNull();
  });

  it('lets a viewer see the switch only, with no save bar', () => {
    mount(on, false, false);
    expect(call).not.toHaveBeenCalled();
    expect(screen.getByText('View only')).toBeTruthy();
    expect(bar()).toBeNull();
  });

  it('shows a retry when the cards cannot be read', async () => {
    call.mockResolvedValue(refused(503, 'promotions.unavailable'));
    mount();
    expect(await screen.findByRole('alert')).toBeTruthy();
    serve();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'First-order discount' })).toBeTruthy();
  });

  it('saves only what changed, with the amount in minor units', async () => {
    serve();
    mount();
    await screen.findByRole('heading', { name: 'First-order discount' });
    type('Amount off', '9.50');
    expect(bar()).toBeTruthy();
    const base = firstOrder();
    const saved: FirstOrderView = {
      ...base,
      settings: { ...base.settings!, amountMinor: '950' },
    };
    call.mockResolvedValueOnce(ok(saved));
    save();
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'PUT',
        'promotions/admin/first-order',
        {
          enabled: true,
          kind: 'FIXED',
          amountMinor: '950',
          minSpendMinor: '3000',
          monthlyBudgetMinor: '100000',
        },
        'csrf',
      ),
    );
    await waitFor(() => expect(bar()).toBeNull());
    expect(screen.getByLabelText<HTMLInputElement>('Amount off').value).toBe('9.50');
    await expectToast('Promotion rules saved.');
    // Nothing else was written.
    expect(call.mock.calls.filter(([method]) => method === 'PUT')).toHaveLength(1);
  });

  it('does not send a bad amount and names the field', async () => {
    serve();
    mount();
    await screen.findByRole('heading', { name: 'First-order discount' });
    type('Amount off', 'abc');
    save();
    expect((await screen.findAllByText(/Enter an amount above zero/)).length).toBeGreaterThan(0);
    expect(call.mock.calls.filter(([method]) => method === 'PUT')).toHaveLength(0);
  });

  it('turns promotions on, then reads the cards', async () => {
    mount(off);
    fireEvent.click(screen.getByLabelText('Promotions'));
    serve();
    call.mockResolvedValueOnce(ok({ status: 'active', updatedAt: '2026-11-11T05:00:00.000Z' }));
    save();
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'PUT',
        'promotions/admin/settings',
        { status: 'active' },
        'csrf',
      ),
    );
    expect(await screen.findByRole('heading', { name: 'First-order discount' })).toBeTruthy();
  });

  it('keeps the page as it was when the sign-in code dialog is closed', async () => {
    serve();
    mount();
    await screen.findByRole('heading', { name: 'First-order discount' });
    type('Monthly budget', '5000');
    call.mockResolvedValueOnce(refused(0, STEP_UP_CANCELLED));
    save();
    await waitFor(() => expect(call.mock.calls.filter(([m]) => m === 'PUT')).toHaveLength(1));
    expect(bar()).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('names a refusal that comes from acting as a seller, and discards back to the saved values', async () => {
    serve();
    mount();
    await screen.findByRole('heading', { name: 'First-order discount' });
    type('Amount off', '12');
    call.mockResolvedValueOnce(refused(403, 'access.denied'));
    save();
    expect(await screen.findByText(/You can't change this/)).toBeTruthy();
    fireEvent.click(within(bar()!).getByRole('button', { name: 'Discard' }));
    expect(screen.getByLabelText<HTMLInputElement>('Amount off').value).toBe('8.00');
    expect(screen.queryByText(/You can't change this/)).toBeNull();
  });

  it('goes back to Off when the API says promotions are disabled', async () => {
    serve();
    mount();
    await screen.findByRole('heading', { name: 'First-order discount' });
    type('Amount off', '12');
    call.mockResolvedValueOnce(refused(404, 'promotions.disabled'));
    save();
    expect(
      await screen.findByText(/Promotions are off in this market. Turn them on first/),
    ).toBeTruthy();
  });
});

describe('free delivery', () => {
  const puts = () => call.mock.calls.filter(([method]) => method === 'PUT');
  const drawer = (name: string) => screen.findByRole('dialog', { name });
  const areasDrawer = 'Free delivery amounts by area';
  const open = async (delivery: FreeDeliveryView = freeDelivery()) => {
    serve(firstOrder(), delivery);
    mount();
    await screen.findByRole('heading', { name: 'Free delivery' });
  };
  const confirm = async (title: string, button: string) => {
    const dialog = await screen.findByRole('dialog', { name: title });
    fireEvent.click(within(dialog).getByRole('button', { name: button }));
  };

  it.each([
    [true, null, 'Free delivery is on for orders that reach the amount.'],
    [false, null, 'Free delivery from this setting is off.'],
    [true, 'tax-ruling', /It is switched on. It starts by itself/],
    [false, 'tax-ruling', /waits for the tax adviser's answer, and it is switched off/],
  ] as const)('says what buyers get (on: %s, waits for: %s)', async (enabled, waitingFor, text) => {
    await open(freeDelivery({ enabled, waitingFor }));
    expect(screen.getByText(text)).toBeTruthy();
    // From the saved settings, not from the draft.
    expect(screen.queryByText('Your switch change is not saved yet.')).toBeNull();
    fireEvent.click(screen.getByRole('switch', { name: 'Free delivery' }));
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByText('Your switch change is not saved yet.')).toBeTruthy();
  });

  it('says the same of the first-order discount', async () => {
    serve(firstOrder({ waitingFor: 'tax-ruling' }), freeDelivery());
    mount();
    expect(await screen.findByText('Buyers do not get this discount yet')).toBeTruthy();
    expect(screen.queryByText('Buyers do not get free delivery yet')).toBeNull();
  });

  it('counts the areas instead of listing them, and names saved codes that are no area', async () => {
    await open(
      freeDelivery({
        zones: [
          { zoneCode: 'logan', thresholdMinor: '6000' },
          { zoneCode: 'ipswich', thresholdMinor: '12000' },
          { zoneCode: 'lgoan', thresholdMinor: '100' },
        ],
      }),
    );
    const line = screen.getByText(/2 of 3 areas have their own amount/).textContent;
    expect(line).toContain('from $60.00 to $120.00');
    expect(line).toContain('The other one uses the default.');
    expect(line).toContain('1 saved amount is for an area that is not in Service areas.');
  });

  it('saves the switch and the default in one request', async () => {
    await open(freeDelivery({ enabled: false }));
    fireEvent.click(screen.getByRole('switch', { name: 'Free delivery' }));
    type('Default amount', '89');
    call.mockResolvedValueOnce(ok(freeDelivery({ version: 4, defaultMinor: '8900' })));
    save();
    await waitFor(() => expect(bar()).toBeNull());
    expect(puts()).toEqual([
      ['PUT', FREE_DELIVERY, { expectedVersion: 3, enabled: true, defaultMinor: '8900' }, 'csrf'],
    ]);
    expect(screen.getByText('Free delivery is on for orders that reach the amount.')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Default amount').value).toBe('89.00');
  });

  it('asks a code for the version of the settings the admin saw', async () => {
    serve(firstOrder(), freeDelivery({ enabled: false }));
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <StepUpProvider>
          <PromotionsSettingsPanel
            initial={on}
            canManageSwitch
            canManagePromotions
            canFindSellers
            csrfToken="csrf"
          />
        </StepUpProvider>
      </NextIntlClientProvider>,
    );
    fireEvent.click(await screen.findByRole('switch', { name: 'Free delivery' }));
    const actionKey = 'promotions.free-delivery.change';
    call.mockResolvedValueOnce(refused(403, 'second-factor.required', { actionKey }));
    save();
    const digits = await screen.findAllByRole('textbox', { name: /Digit \d of 6/ });
    call.mockResolvedValueOnce(ok({}));
    call.mockResolvedValueOnce(ok(freeDelivery({ version: 4 })));
    digits.forEach((digit, index) =>
      fireEvent.change(digit, { target: { value: String(index + 1) } }),
    );
    await waitFor(() =>
      expect(call.mock.calls.find(([, path]) => path.endsWith('step-up/verify'))?.[2]).toEqual({
        actionKey,
        code: '123456',
        subject: 'free-delivery-3',
      }),
    );
    await waitFor(() => expect(puts()).toHaveLength(2));
  });

  it('does not send a bad default and names the field', async () => {
    await open();
    type('Default amount', '0');
    save();
    expect((await screen.findAllByText(/Enter an amount above zero/)).length).toBeGreaterThan(0);
    expect(puts()).toHaveLength(0);
  });

  it('changes, adds and takes away area amounts in the drawer, saved by the save bar', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Manage areas' }));
    const box = within(await drawer(areasDrawer));
    // Only an area without an amount can be added, by name.
    const add = box.getByLabelText<HTMLSelectElement>('Add an area');
    expect([...add.options].map((option) => option.text)).toEqual([
      'Choose an area',
      'Greater Brisbane (QLD)',
      'Ipswich (QLD)',
    ]);
    fireEvent.change(add, { target: { value: 'ipswich' } });
    // Choosing alone adds nothing.
    expect(box.queryByLabelText('Ipswich (QLD)')).toBeNull();
    fireEvent.click(box.getByRole('button', { name: 'Add' }));
    const added = box.getByLabelText<HTMLInputElement>('Ipswich (QLD)');
    expect(added.value).toBe('99.00');
    expect(document.activeElement).toBe(added);
    fireEvent.change(added, { target: { value: 'x' } });
    fireEvent.click(box.getByRole('button', { name: 'Done' }));
    expect(box.getByText(/Enter an amount above zero/)).toBeTruthy();
    fireEvent.change(added, { target: { value: '110' } });
    // Taking an amount away asks first.
    fireEvent.click(box.getByRole('button', { name: 'Use default for Logan (QLD)' }));
    await confirm('Use the default for Logan (QLD)?', 'Use default');
    await waitFor(() => expect(box.queryByLabelText('Logan (QLD)')).toBeNull());
    fireEvent.click(box.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: areasDrawer })).toBeNull());
    expect(puts()).toHaveLength(0);
    expect(screen.getByText(/Not saved yet\./)).toBeTruthy();
    call.mockResolvedValueOnce(ok(freeDelivery({ version: 4 })));
    save();
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]?.[2]).toEqual({
      expectedVersion: 3,
      zones: [
        { zoneCode: 'ipswich', thresholdMinor: '11000' },
        { zoneCode: 'logan', thresholdMinor: null },
      ],
    });
  });

  it('only removes a saved code that is no area', async () => {
    await open(freeDelivery({ zones: [{ zoneCode: 'lgoan', thresholdMinor: '100' }] }));
    fireEvent.click(screen.getByRole('button', { name: 'Manage areas' }));
    const box = within(await drawer(areasDrawer));
    expect(box.getByText('Not in Service areas')).toBeTruthy();
    expect(box.queryByRole('textbox')).toBeNull();
    fireEvent.click(box.getByRole('button', { name: 'Remove lgoan' }));
    await confirm('Remove lgoan?', 'Remove');
    await waitFor(() => expect(box.queryByText('Not in Service areas')).toBeNull());
    fireEvent.click(box.getByRole('button', { name: 'Done' }));
    expect(screen.getByText('All areas use the default. Not saved yet.')).toBeTruthy();
  });

  it('switches to per seller with that way’s own default and sellers', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('How it is earned'), {
      target: { value: 'PER_SELLER' },
    });
    expect(screen.queryByLabelText('Default amount')).toBeNull();
    expect(screen.getByText(/Amounts by area are not used/)).toBeTruthy();
    type('Default amount per seller', '45');
    fireEvent.click(screen.getByRole('button', { name: 'Manage sellers' }));
    const box = within(await drawer('Free delivery amounts by seller'));
    fireEvent.change(await box.findByLabelText('Paddington Bakehouse'), {
      target: { value: '35' },
    });
    fireEvent.change(box.getByLabelText('Search stores'), { target: { value: 'gravatt' } });
    fireEvent.click(box.getByRole('button', { name: 'Search' }));
    fireEvent.change(await box.findByLabelText('Matching stores'), {
      target: { value: SELLER_B },
    });
    // An added one starts at the default as typed on the page.
    expect(box.getByLabelText<HTMLInputElement>('Mt Gravatt Fresh Produce').value).toBe('45.00');
    fireEvent.click(box.getByRole('button', { name: 'Done' }));
    call.mockResolvedValueOnce(ok(freeDelivery({ mode: 'PER_SELLER', version: 4 })));
    save();
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]?.[2]).toEqual({
      expectedVersion: 3,
      mode: 'PER_SELLER',
      sellerDefaultMinor: '4500',
      sellers: [
        { sellerId: SELLER_A, thresholdMinor: '3500' },
        { sellerId: SELLER_B, thresholdMinor: '4500' },
      ],
    });
  });

  it('shows short store codes and no picker without the sellers view key', async () => {
    serve(firstOrder(), freeDelivery({ mode: 'PER_SELLER' }));
    mount(on, true, true, false);
    fireEvent.click(await screen.findByRole('button', { name: 'Manage sellers' }));
    const box = within(await drawer('Free delivery amounts by seller'));
    expect(box.getByLabelText('Store 0190a000')).toBeTruthy();
    expect(box.queryByLabelText('Search stores')).toBeNull();
    expect(box.getByText('You need permission to view sellers to add one.')).toBeTruthy();
    expect(call.mock.calls.some(([, path]) => path === 'sellers/admin/list')).toBe(false);
  });

  it('keeps the draft when the sign-in code dialog is closed', async () => {
    await open();
    type('Default amount', '89');
    call.mockResolvedValueOnce(refused(0, STEP_UP_CANCELLED));
    save();
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(bar()).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Default amount').value).toBe('89');
  });

  it('offers the current settings after somebody else changed them', async () => {
    await open();
    type('Default amount', '89');
    call.mockResolvedValueOnce(refused(409, 'promotions.free-delivery-changed'));
    save();
    expect(await screen.findByText(/Someone else changed the free delivery settings/)).toBeTruthy();
    serve(firstOrder(), freeDelivery({ version: 9, defaultMinor: '12000' }));
    fireEvent.click(screen.getByRole('button', { name: 'Load current settings' }));
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLInputElement>('Default amount').value).toBe('120.00'),
    );
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Free delivery' }));
  });
});

describe('roles', () => {
  it('lets a promotions manager without the switch key change the cards but not the switch', async () => {
    serve();
    mount(on, false, true);
    await screen.findByRole('heading', { name: 'First-order discount' });
    expect(screen.getAllByRole<HTMLButtonElement>('switch')[0]!.disabled).toBe(true);
    type('Amount off', '9');
    call.mockResolvedValueOnce(ok(firstOrder()));
    save();
    await waitFor(() =>
      expect(
        call.mock.calls.some(([m, p]) => m === 'PUT' && p === 'promotions/admin/first-order'),
      ).toBe(true),
    );
    expect(call.mock.calls.some(([, p]) => p === 'promotions/admin/settings')).toBe(false);
  });

  it('shows a switch-only manager no cards and reads nothing', () => {
    mount(on, true, false);
    expect(call).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: 'First-order discount' })).toBeNull();
    expect(screen.getByText(/need the promotions manage permission/)).toBeTruthy();
  });
});

describe('promotionsProblemOf', () => {
  it('words the API refusals', () => {
    expect(promotionsProblemOf({ status: 400, code: 'validation.failed' })).toBe('invalid');
    expect(promotionsProblemOf({ status: 404, code: 'promotions.disabled' })).toBe('disabled');
    expect(promotionsProblemOf({ status: 409, code: 'promotions.free-delivery-changed' })).toBe(
      'changed',
    );
    expect(promotionsProblemOf({ status: 403, code: 'access.denied' })).toBe('denied');
    expect(promotionsProblemOf({ status: 0, code: 'network' })).toBe('unavailable');
    expect(promotionsProblemOf({ status: 500, code: 'x' })).toBe('unknown');
  });
});
