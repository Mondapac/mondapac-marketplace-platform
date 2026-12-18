// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { deliveryProblemOf } from './errors.ts';
import { DeliverySettingsPanel } from './delivery-settings-panel.tsx';
import {
  basisPointsOf,
  checkForm,
  EXAMPLE_QUOTE_MINOR,
  formOf,
  percentText,
  priceOf,
} from './form.ts';
import { SellerMethodsCard } from './seller-methods-card.tsx';
import { SellerEditForm } from '../sellers/seller-edit-form.tsx';
import type { DeliverySettings, SellerMethods } from './types.ts';
import { expectToast } from '../../test/toast-spy.ts';

const isOn = (el: HTMLElement) => el.getAttribute('aria-checked') === 'true';

const call = vi.mocked(callApi);
const wrap = (node: ReactNode, locale = 'en-AU') => (
  <NextIntlClientProvider locale={locale} messages={messages}>
    {node}
  </NextIntlClientProvider>
);

const settings = (patch: Partial<DeliverySettings> = {}): DeliverySettings => ({
  enabled: { pickup: true, instant: true, same_day: true, scheduled: true },
  sameDayCutoff: '12:00',
  scheduledDaysAhead: 7,
  scheduledWindowMinutes: 120,
  margin: { kind: 'none' },
  roundingStepMinor: 1,
  version: 0,
  currency: 'AUD',
  marketZone: 'Australia/Brisbane',
  roundingSteps: [1, 5, 10, 50, 100],
  ...patch,
});
const mount = (initial: DeliverySettings, canManage = true, locale = 'en-AU') =>
  render(
    wrap(
      <DeliverySettingsPanel initial={initial} canManage={canManage} csrfToken="csrf" />,
      locale,
    ),
  );
const ok = <T,>(body: T) => ({ ok: true as const, status: 200, body });
const refused = (status: number, code: string) => ({
  ok: false as const,
  failure: { status, code },
});

vi.setConfig({ testTimeout: 30_000 });

const flat = (text: string | null) => (text ?? '').replaceAll('\u00a0', ' ');
/** The dialog is a native modal; jsdom keeps it in the tree, so its buttons are reachable. */
const pressInDialog = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name, hidden: true }));

beforeEach(() => {
  vi.resetAllMocks();
  // jsdom has no modal support: a stub makes `showModal` open the element.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

/** One row of the Compare list: the saved and typed values, read as text. */
const compared = (label: string | RegExp) => {
  const list = screen.getByRole('list', { name: 'Changes compared' });
  const item = within(list).getByText(label).closest('li')!;
  const [saved, yours] = [...item.querySelectorAll('q')].map((q) => q.textContent);
  return { saved, yours, item };
};

describe('the margin example', () => {
  it('turns A$12.34 into A$13.60 with 10 percent and a 5c round-up', () => {
    expect(priceOf(EXAMPLE_QUOTE_MINOR, { kind: 'percent', basisPoints: 1000 }, 5)).toEqual({
      quote: 1234,
      margin: 126,
      total: 1360,
    });
  });

  it('adds a fixed amount, rounds up only, and leaves a quote alone with no margin', () => {
    expect(priceOf(1234, { kind: 'fixed', amountMinor: 150 }, 1)).toEqual({
      quote: 1234,
      margin: 150,
      total: 1384,
    });
    expect(priceOf(1234, { kind: 'none' }, 100)).toEqual({ quote: 1234, margin: 66, total: 1300 });
    expect(priceOf(1300, { kind: 'none' }, 100).total).toBe(1300);
    // 12.5 % of 100 is 12.5, which rounds half-up to 13 like the API does.
    expect(priceOf(100, { kind: 'percent', basisPoints: 1250 }, 1).margin).toBe(13);
  });
});

describe('the form checks', () => {
  it('reads a percent as basis points, with at most two decimals up to 100', () => {
    expect(['10', '12.5', '0.25', '100', ' 7 '].map(basisPointsOf)).toEqual([
      1000, 1250, 25, 10000, 700,
    ]);
    expect(['100.01', '101', '-1', '1.234', '', 'x'].map(basisPointsOf)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect([1000, 1250, 25, 0, 10000].map(percentText)).toEqual(['10', '12.5', '0.25', '0', '100']);
  });

  it('builds the body and flags the cut-off, the days and the margin', () => {
    const base = formOf(settings());
    expect(checkForm(base, 'AUD')).toEqual({
      ok: true,
      body: {
        enabled: { pickup: true, instant: true, same_day: true, scheduled: true },
        sameDayCutoff: '12:00',
        scheduledDaysAhead: 7,
        scheduledWindowMinutes: 120,
        margin: { kind: 'none' },
        roundingStepMinor: 1,
      },
    });
    expect(
      checkForm(
        { ...base, cutoff: '25:00', daysAhead: '0', marginKind: 'percent', marginValue: '' },
        'AUD',
      ),
    ).toEqual({ ok: false, invalid: ['cutoff', 'daysAhead', 'marginValue'] });
    expect(checkForm({ ...base, daysAhead: '31' }, 'AUD')).toEqual({
      ok: false,
      invalid: ['daysAhead'],
    });
  });

  it('reads a fixed margin in the currency of the Market', () => {
    const base = formOf(settings());
    const fixed = (marginValue: string, currency: string) =>
      checkForm({ ...base, marginKind: 'fixed', marginValue }, currency);
    expect(fixed('1.50', 'AUD')).toMatchObject({
      ok: true,
      body: { margin: { amountMinor: 150 } },
    });
    expect(fixed('150', 'JPY')).toMatchObject({ ok: true, body: { margin: { amountMinor: 150 } } });
    expect(fixed('1.5', 'JPY')).toEqual({ ok: false, invalid: ['marginValue'] });
    expect(fixed('1.505', 'AUD')).toEqual({ ok: false, invalid: ['marginValue'] });
    expect(fixed('10000.01', 'AUD')).toEqual({ ok: false, invalid: ['marginValue'] });
  });

  it('shows a stored fixed margin as major units', () => {
    expect(formOf(settings({ margin: { kind: 'fixed', amountMinor: 150 } })).marginValue).toBe(
      '1.50',
    );
    expect(
      formOf(settings({ currency: 'JPY', margin: { kind: 'fixed', amountMinor: 150 } }))
        .marginValue,
    ).toBe('150');
  });

  it('names the message of each refusal', () => {
    const failure = (status: number, code: string) => ({ status, code });
    expect(deliveryProblemOf(failure(409, 'shipping.delivery-settings-conflict'))).toBe('conflict');
    expect(deliveryProblemOf(failure(400, 'validation.failed'))).toBe('invalid');
    expect(deliveryProblemOf(failure(404, 'shipping.seller-not-found'))).toBe('not-found');
    expect(deliveryProblemOf(failure(503, 'shipping.unavailable'))).toBe('unavailable');
    expect(deliveryProblemOf(failure(500, 'internal'))).toBe('unknown');
  });
});

describe('the delivery settings page', () => {
  it('says the defaults apply before anything was saved, and shows them', () => {
    mount(settings());

    expect(screen.getByText(/Nothing has been saved yet/)).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Cut-off time').value).toBe('12:00');
    expect(screen.getByLabelText<HTMLInputElement>('Days ahead').value).toBe('7');
    expect(screen.getByLabelText<HTMLSelectElement>('Window length').value).toBe('120');
    expect(screen.getByLabelText<HTMLSelectElement>('Margin').value).toBe('none');
    for (const name of [
      'In-person pickup',
      'Instant delivery',
      'Same-day delivery',
      'Scheduled delivery',
    ]) {
      expect(isOn(screen.getByRole('switch', { name }))).toBe(true);
    }
  });

  it('shows the live example for a percentage and a round-up, and follows the inputs', () => {
    mount(settings({ version: 1 }));

    expect(flat(screen.getByTestId('margin-example').textContent)).toBe(
      'A fleet quote of AUD 12.34 stays AUD 12.34 for the buyer: no margin added.',
    );
    fireEvent.change(screen.getByLabelText('Margin'), { target: { value: 'percent' } });
    expect(screen.getByText('Enter a valid margin to see an example.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Percentage'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Rounding'), { target: { value: '5' } });

    expect(flat(screen.getByTestId('margin-example').textContent)).toBe(
      'A fleet quote of AUD 12.34 becomes AUD 13.60 for the buyer (margin AUD 1.26 included).',
    );
  });

  it('counts the rounding steps in the currency of the Market', () => {
    mount(settings({ currency: 'JPY' }), true, 'ja-JP');

    const options = within(screen.getByLabelText('Rounding'))
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(options[0]).toBe('No rounding');
    expect(options.map(flat)).toContain('Round up to JPY 50');
    expect(flat(screen.getByTestId('margin-example').textContent)).toContain('JPY 1,234');
  });

  it('is read-only without the manage permission', () => {
    mount(settings({ version: 2 }), false);

    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Instant delivery').disabled).toBe(true);
    expect(screen.getByLabelText<HTMLSelectElement>('Window length').disabled).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>('Cut-off time').disabled).toBe(true);
    expect(screen.getByText('View only')).toBeTruthy();
    expect(
      screen.getByText(
        'Your role can see these settings but not change them. An admin who manages roles can give you access.',
      ),
    ).toBeTruthy();
  });

  it('saves the whole set with the version read and shows the answer', async () => {
    const saved = settings({
      enabled: { pickup: true, instant: false, same_day: true, scheduled: true },
      sameDayCutoff: '10:30',
      scheduledDaysAhead: 3,
      scheduledWindowMinutes: 90,
      margin: { kind: 'percent', basisPoints: 1000 },
      roundingStepMinor: 5,
      version: 1,
    });
    call.mockResolvedValue(ok(saved));
    mount(settings());

    fireEvent.click(screen.getByLabelText('Instant delivery'));
    fireEvent.change(screen.getByLabelText('Cut-off time'), { target: { value: '10:30' } });
    fireEvent.change(screen.getByLabelText('Days ahead'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Window length'), { target: { value: '90' } });
    fireEvent.change(screen.getByLabelText('Margin'), { target: { value: 'percent' } });
    fireEvent.change(screen.getByLabelText('Percentage'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Rounding'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(call).not.toHaveBeenCalled();
    pressInDialog('Confirm and save');

    await expectToast('Delivery rules saved.');
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'shipping/admin/delivery-settings',
      {
        enabled: { pickup: true, instant: false, same_day: true, scheduled: true },
        sameDayCutoff: '10:30',
        scheduledDaysAhead: 3,
        scheduledWindowMinutes: 90,
        margin: { kind: 'percent', basisPoints: 1000 },
        roundingStepMinor: 5,
        expectedVersion: 0,
      },
      'csrf',
    );
    expect(screen.queryByText(/Nothing has been saved yet/)).toBeNull();
  });

  it('lists each change in plain words and sends nothing until confirmed', () => {
    mount(settings({ version: 1 }));

    fireEvent.click(screen.getByLabelText('Instant delivery'));
    fireEvent.change(screen.getByLabelText('Cut-off time'), { target: { value: '14:00' } });
    fireEvent.change(screen.getByLabelText('Margin'), { target: { value: 'percent' } });
    fireEvent.change(screen.getByLabelText('Percentage'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Rounding'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    const dialog = within(
      screen.getByRole('dialog', { name: 'Save these delivery settings?', hidden: true }),
    );
    const text = flat(dialog.getByRole('list', { hidden: true }).textContent);
    expect(text).toContain('Instant delivery will be unavailable for all sellers in this Market.');
    expect(text).toContain('Sellers can’t receive Instant delivery orders');
    expect(text).toContain('Same-day orders will close at 14:00 seller’s local time (now 12:00).');
    expect(text).toContain('Buyers will pay +10% on every delivery (rounded up to AUD 0.10).');
    expect(call).not.toHaveBeenCalled();

    pressInDialog('Keep editing');
    expect(call).not.toHaveBeenCalled();
  });

  it('puts the error on the field once it is left, lists it in the summary and keeps Save off', () => {
    mount(settings());

    fireEvent.change(screen.getByLabelText('Margin'), { target: { value: 'percent' } });
    // The amount is empty but was not typed in: no error yet, and Save can still be tried.
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.change(screen.getByLabelText('Percentage'), { target: { value: '250' } });
    // Still nothing while the amount is being typed.
    expect(screen.queryByText(/needs fixing/)).toBeNull();
    fireEvent.blur(screen.getByLabelText('Percentage'));

    const field = screen.getByLabelText<HTMLInputElement>('Percentage');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    const summary = screen.getByRole('group', { name: /needs? fixing/ });
    expect(summary.textContent).toContain('1 setting needs fixing');
    // The summary names the field and the reason, the same text as under the field.
    expect(summary.textContent).toContain('Percentage: Enter a percentage from 0 to 100');
    expect(screen.getByText(/1 needs fixing/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save changes' }).disabled).toBe(
      true,
    );
    fireEvent.click(within(summary).getByRole('link', { name: 'Percentage' }));
    expect(document.activeElement).toBe(field);
    // Typing a right value takes the error and the count away at once.
    fireEvent.change(field, { target: { value: '12' } });
    expect(field.getAttribute('aria-invalid')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/needs fixing/)).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save changes' }).disabled).toBe(
      false,
    );
    expect(call).not.toHaveBeenCalled();
  });

  it('flags a field the user never touched when Save is tried, and moves focus to the summary', () => {
    mount(settings());

    fireEvent.change(screen.getByLabelText('Margin'), { target: { value: 'percent' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    const field = screen.getByLabelText<HTMLInputElement>('Percentage');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    const summary = screen.getByRole('alert');
    expect(document.activeElement).toBe(summary);
    expect(call).not.toHaveBeenCalled();
  });

  it('checks a field when it is left, even with no keystroke', () => {
    mount(settings());

    fireEvent.change(screen.getByLabelText('Margin'), { target: { value: 'percent' } });
    fireEvent.blur(screen.getByLabelText('Percentage'));

    expect(screen.getByLabelText('Percentage').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText(/1 needs fixing/)).toBeTruthy();
  });

  it('flags the cut-off time once it is cleared and left', () => {
    mount(settings());

    fireEvent.change(screen.getByLabelText('Cut-off time'), { target: { value: '' } });
    fireEvent.blur(screen.getByLabelText('Cut-off time'));

    const summary = screen.getByRole('group', { name: /needs? fixing/ });
    expect(summary.textContent).toContain('1 setting needs fixing');
    // Spec copy: the 12-hour wording, in the field's error and in the summary body.
    const reason = 'Enter a time between 12:00 am and 11:59 pm, such as 1:00 pm.';
    expect(screen.getByText(reason)).toBeTruthy();
    expect(summary.textContent).toContain(`Cut-off time: ${reason}`);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save changes' }).disabled).toBe(
      true,
    );
  });

  it('marks each changed field, counts them in the save bar and discards them', () => {
    mount(settings({ version: 1 }));

    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    fireEvent.click(screen.getByLabelText('Instant delivery'));
    fireEvent.change(screen.getByLabelText('Days ahead'), { target: { value: '9' } });

    const bar = screen.getByRole('region', { name: 'Unsaved changes' });
    expect(bar.textContent).toContain('2 unsaved changes');
    expect(screen.getByLabelText('Days ahead').className).toContain('ring-attention-border');
    expect(screen.getByLabelText('Cut-off time').className).not.toContain('ring-attention-border');
    fireEvent.click(within(bar).getByRole('button', { name: 'Discard' }));
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Days ahead').value).toBe('7');
    expect(isOn(screen.getByLabelText<HTMLInputElement>('Instant delivery'))).toBe(true);
    expect(call).not.toHaveBeenCalled();
  });

  it('asks "Leave without saving?" with the count and the page name, and Stay has focus', () => {
    mount(settings({ version: 1 }));
    fireEvent.click(screen.getByLabelText('Instant delivery'));
    fireEvent.change(screen.getByLabelText('Days ahead'), { target: { value: '9' } });
    const link = document.createElement('a');
    link.href = '/orders';
    link.textContent = 'Orders';
    document.body.append(link);

    fireEvent.click(link);

    const dialog = screen.getByRole('dialog', { name: 'Leave without saving?', hidden: true });
    expect(flat(dialog.textContent)).toContain(
      'You have 2 unsaved changes on Delivery rules. If you leave now, they are lost.',
    );
    const stay = within(dialog).getByRole('button', { name: 'Stay', hidden: true });
    expect(within(dialog).getByRole('button', { name: 'Leave', hidden: true })).toBeTruthy();
    expect(document.activeElement).toBe(stay);
    link.remove();
  });

  it('says "it is lost" for a single unsaved change', () => {
    mount(settings({ version: 1 }));
    fireEvent.click(screen.getByLabelText('Instant delivery'));
    const link = document.createElement('a');
    link.href = '/orders';
    link.textContent = 'Orders';
    document.body.append(link);

    fireEvent.click(link);

    const dialog = screen.getByRole('dialog', { name: 'Leave without saving?', hidden: true });
    expect(flat(dialog.textContent)).toContain(
      'You have 1 unsaved change on Delivery rules. If you leave now, it is lost.',
    );
    link.remove();
  });

  it('flags a bad form without calling the API', () => {
    mount(settings());

    fireEvent.change(screen.getByLabelText('Days ahead'), { target: { value: '45' } });
    fireEvent.change(screen.getByLabelText('Margin'), { target: { value: 'fixed' } });
    fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: '1.505' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(screen.getByText('Enter a whole number of days from 1 to 30.')).toBeTruthy();
    expect(screen.getAllByText(/Enter an amount up to/)).toHaveLength(2);
    expect(call).not.toHaveBeenCalled();
  });

  it('keeps the draft after someone saved first, compares, and sends the new version next', async () => {
    call
      .mockResolvedValueOnce(refused(409, 'shipping.delivery-settings-conflict'))
      .mockResolvedValueOnce(ok(settings({ scheduledDaysAhead: 4, version: 5 })))
      .mockResolvedValueOnce(ok(settings({ scheduledDaysAhead: 9, version: 6 })));
    mount(settings({ version: 4 }));

    fireEvent.change(screen.getByLabelText('Days ahead'), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    pressInDialog('Confirm and save');

    await waitFor(() =>
      expect(screen.getByText('Someone else saved these settings first')).toBeTruthy(),
    );
    expect(call).toHaveBeenNthCalledWith(2, 'GET', 'shipping/admin/delivery-settings');
    // The draft stays; the compare list names what is saved now.
    expect(screen.getByLabelText<HTMLInputElement>('Days ahead').value).toBe('9');
    expect(screen.getByText('1 unsaved change')).toBeTruthy();
    expect(
      screen.getByText('Your 1 change is kept. Review what changed, then save again.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show what changed' }));
    expect(compared('Days ahead')).toMatchObject({ saved: '4', yours: '9' });

    // The confirm-impact dialog still comes before the next save, which names version 5.
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    pressInDialog('Confirm and save');
    await waitFor(() => expect(call).toHaveBeenCalledTimes(3));
    expect(call).toHaveBeenNthCalledWith(
      3,
      'PUT',
      'shipping/admin/delivery-settings',
      expect.objectContaining({ expectedVersion: 5, scheduledDaysAhead: 9 }),
      'csrf',
    );
  });

  it('says what went wrong when the API refuses', async () => {
    call.mockResolvedValue(refused(403, 'access.denied'));
    mount(settings());

    fireEvent.change(screen.getByLabelText('Days ahead'), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    pressInDialog('Confirm and save');

    await waitFor(() =>
      expect(screen.getByText('Your role cannot change delivery settings.')).toBeTruthy(),
    );
  });

  it('sends a signed-out admin to the session-ended page', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    call.mockResolvedValue(refused(401, 'session.invalid'));
    mount(settings());

    fireEvent.change(screen.getByLabelText('Days ahead'), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    pressInDialog('Confirm and save');

    await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
    vi.unstubAllGlobals();
  });
});

const SELLER = '0190a000-0000-7000-8000-0000000000a1';
const methods = (patch: Partial<SellerMethods> = {}): SellerMethods => ({
  sellerId: SELLER,
  supported: ['pickup', 'instant', 'same_day', 'scheduled'],
  platformEnabled: { pickup: true, instant: true, same_day: true, scheduled: true },
  ...patch,
});
const mountSeller = (initial: SellerMethods, canManage = true) =>
  render(
    wrap(
      <SellerEditForm order={['delivery-methods']} page="Seller">
        <SellerMethodsCard initial={initial} canManage={canManage} csrfToken="csrf" />
      </SellerEditForm>,
    ),
  );

describe('the seller delivery methods card', () => {
  it('ticks what the seller supports and marks a method the Market has off', () => {
    mountSeller(
      methods({
        supported: ['pickup', 'scheduled'],
        platformEnabled: { pickup: true, instant: true, same_day: false, scheduled: true },
      }),
    );

    expect(screen.getByLabelText('Instant delivery').getAttribute('aria-checked') === 'true').toBe(
      false,
    );
    expect(screen.getByLabelText('In-person pickup').getAttribute('aria-checked') === 'true').toBe(
      true,
    );
    const off = screen.getByLabelText<HTMLInputElement>(
      'Same-day delivery (off for the whole Market)',
    );
    expect(off.disabled).toBe(true);
    expect(
      screen.getAllByText(/Buyers see this as unavailable whatever is ticked here/),
    ).toHaveLength(1);
    expect(screen.getByText(/the Market switch overrides this card/)).toBeTruthy();
  });

  it('is read-only without the manage permission', () => {
    mountSeller(methods(), false);

    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Instant delivery').disabled).toBe(true);
  });

  it('sends the methods that stay, in the fixed order', async () => {
    call.mockResolvedValue(ok(methods({ supported: ['pickup', 'same_day', 'scheduled'] })));
    mountSeller(methods());

    fireEvent.click(screen.getByLabelText('Instant delivery'));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(call).not.toHaveBeenCalled();
    expect(
      flat(
        screen.getByRole('dialog', { name: 'Save changes to this seller?', hidden: true })
          .textContent,
      ),
    ).toContain('The seller can’t receive Instant delivery orders.');
    pressInDialog('Save 1 part');

    await expectToast(/Delivery methods saved/);
    expect(call).toHaveBeenCalledWith(
      'PUT',
      `shipping/admin/sellers/${SELLER}/delivery-methods`,
      { supported: ['pickup', 'same_day', 'scheduled'] },
      'csrf',
    );
  });

  it('can take every method away, and says when the API refuses', async () => {
    call.mockResolvedValue(refused(404, 'shipping.seller-not-found'));
    mountSeller(methods({ supported: ['instant'] }));

    fireEvent.click(screen.getByLabelText('Instant delivery'));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    pressInDialog('Save 1 part');

    await waitFor(() => expect(screen.getByText('We could not find this seller.')).toBeTruthy());
    expect(call.mock.calls[0]?.[2]).toEqual({ supported: [] });
  });
});

describe('the seller card after a conflict', () => {
  it('reloads what is stored and says so', async () => {
    call
      .mockResolvedValueOnce(refused(409, 'shipping.delivery-settings-conflict'))
      .mockResolvedValueOnce(ok(methods({ supported: ['pickup'] })));
    mountSeller(methods());

    fireEvent.click(screen.getByLabelText('Instant delivery'));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    pressInDialog('Save 1 part');

    await waitFor(() => expect(screen.getByText(/Someone changed this first/)).toBeTruthy());
    expect(call).toHaveBeenNthCalledWith(
      2,
      'GET',
      `shipping/admin/sellers/${SELLER}/delivery-methods`,
    );
    expect(screen.getByLabelText('Same-day delivery').getAttribute('aria-checked') === 'true').toBe(
      false,
    );
    // The reloaded draft is what is stored, so nothing is left unsaved.
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull(),
    );
  });
});

describe('right-to-left readiness', () => {
  // The admin has one English catalogue and a fixed `dir="ltr"` today. When a Persian catalogue
  // arrives the page must mirror without edits, so it uses logical spacing and alignment only.
  it('uses no physical left or right classes', () => {
    const files = readdirSync(__dirname).filter(
      (name) => /\.tsx$/.test(name) && !/spec/.test(name),
    );
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = readFileSync(join(__dirname, file), 'utf8');
      expect(text, file).not.toMatch(
        /\b(?:m|p)[lr]-\d|\btext-(?:left|right)\b|\b(?:left|right)-\d/,
      );
    }
  });
});

describe('last changed and history (panel settings T3a)', () => {
  it('shows who changed the page last and opens its own history route', async () => {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
    vi.mocked(callApi).mockReset();
    vi.mocked(callApi).mockResolvedValue({
      ok: true,
      status: 200,
      body: { items: [], next: null },
    });
    mount(
      settings({
        lastChanged: {
          at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
          byDisplayName: 'Sara K.',
          byKind: 'member' as const,
        },
      }),
    );

    expect(screen.getByTestId('last-changed').textContent).toBe(
      'Last changed by Sara K. · 2 days ago · View history',
    );
    fireEvent.click(screen.getByRole('button', { name: 'View history' }));
    await waitFor(() =>
      expect(vi.mocked(callApi)).toHaveBeenCalledWith(
        'GET',
        'shipping/admin/delivery-settings/history?limit=20',
      ),
    );
    expect(await screen.findByText('No changes yet')).toBeTruthy();
  });
});
