// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { taxProblemOf } from './errors.ts';
import { RatesPanel } from './rates-panel.tsx';
import { firstStartDay, parsePercent, percentOf, reasonProblem, startInMarket } from './rates.ts';
import type { RateTable, RateVersion, RateVersionList } from './types.ts';

const call = vi.mocked(callApi);
const REASON = 'Agreed with the tax adviser.';
const ZONE = 'Australia/Brisbane';
const id = (n: number) => `01990000-0000-7000-8000-00000000000${String(n)}`;
const rates = (patch: Partial<RateTable> = {}): RateTable => ({
  categoryRatesBps: { taxable: 1000, gst_free: 0 },
  deliveryRateBps: 1000,
  commissionRateBps: 1000,
  defaultRateBps: 1000,
  ...patch,
});
const version = (n: number, patch: Partial<RateVersion> = {}): RateVersion => ({
  id: id(n),
  version: 1,
  name: `Food rates ${String(n)}`,
  state: 'draft',
  startsAt: '2027-06-30T14:00:00Z',
  startsOn: '2027-07-01',
  startsNow: false,
  takenOver: false,
  rates: rates({ deliveryRateBps: 0 }),
  follows: { versionId: null },
  subject: `${id(n)}:1`,
  createdAt: '2026-12-20T00:00:00Z',
  updatedAt: '2026-12-20T00:00:00Z',
  updatedBy: 'Sara',
  scheduled: null,
  cancelled: null,
  blockedBy: null,
  ...patch,
});
const scheduled = { at: '2026-12-20T00:00:00Z', by: 'Sara', reason: REASON };
const listOf = (
  versions: readonly RateVersion[] = [],
  patch: Partial<RateVersionList> = {},
): RateVersionList => ({
  now: '2026-12-25T10:00:00Z',
  timeZone: ZONE,
  currency: 'AUD',
  pricesIncludeTax: true,
  usualCommissionBps: 1500,
  categories: [
    { code: 'taxable', labelKey: 'catalog.tax.taxable' },
    { code: 'gst_free', labelKey: 'catalog.tax.gst-free' },
  ],
  builtIn: rates(),
  inForceId: null,
  versions,
  ...patch,
});
const ok = <T,>(body: T) => ({ ok: true as const, status: 200, body });
const fail = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
const wrap = (node: ReactNode, locale = 'en-AU') => (
  <NextIntlClientProvider locale={locale} messages={messages}>
    <StepUpProvider>{node}</StepUpProvider>
  </NextIntlClientProvider>
);
const mount = (list: RateVersionList, canManage = true) =>
  render(wrap(<RatesPanel initial={list} canManage={canManage} csrfToken="csrf" />));
const menu = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name: `Actions for ${name}` }));
const pick = (name: string, item: string) => {
  menu(name);
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
};
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const writes = () => call.mock.calls.filter(([method]) => method !== 'GET');

vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => {
  call.mockReset();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('rate helpers', () => {
  it('parses 0 to 50 with up to two decimals into basis points, and back', () => {
    expect(['10', '7,5', '0.25', '50'].map(parsePercent)).toEqual([1000, 750, 25, 5000]);
    for (const bad of ['50.01', '1.234', '-1', '', 'abc']) expect(parsePercent(bad)).toBeNull();
    expect([1000, 750, 0].map((bps) => percentOf(bps, 'en-AU'))).toEqual(['10%', '7.5%', '0%']);
  });

  it('shows a start on the clock of the Market, and the first day one may have', () => {
    expect(startInMarket('2027-06-30T14:00:00Z', 'en-AU', ZONE)).toBe(
      '1 July 2027, 00:00 Brisbane',
    );
    // 24 December, 23:00 in Brisbane; an hour later it is the 25th there.
    expect(firstStartDay('2026-12-24T13:00:00Z', ZONE)).toBe('2026-12-25');
    expect(firstStartDay('2026-12-24T14:00:00Z', ZONE)).toBe('2026-12-26');
    expect(firstStartDay('2026-12-31T00:00:00Z', 'UTC')).toBe('2027-01-01');
  });

  it('keeps a rate and the place of a start whole on a right-to-left page', () => {
    expect(percentOf(750, 'fa-AU')).toBe('\u20667.5%\u2069');
    expect(startInMarket('2027-06-30T14:00:00Z', 'fa-AU', ZONE)).toMatch(/\u2068Brisbane\u2069$/);
  });

  it('checks a reason and names every refusal', () => {
    expect(reasonProblem('  short  ')).toBe('short');
    expect(reasonProblem('x'.repeat(501))).toBe('long');
    expect(reasonProblem(REASON)).toBeNull();
    const problem = (status: number, code: string, details?: object) =>
      taxProblemOf({ status, code, ...(details === undefined ? {} : { details }) });
    expect(problem(409, 'conflict.stale')).toBe('changed');
    expect(problem(409, 'tax.rate-version-start-taken')).toBe('start-taken');
    expect(
      problem(400, 'validation.failed', { fields: [{ path: 'startsOn', code: 'past' }] }),
    ).toBe('start-invalid');
    expect(problem(403, 'x')).toBe('denied');
    expect(problem(0, 'network')).toBe('unavailable');
    expect(problem(500, 'x')).toBe('unknown');
    const named = messages.tax.error as Record<string, string>;
    for (const key of [
      'changed',
      'start-taken',
      'start-invalid',
      'denied',
      'unavailable',
      'unknown',
    ])
      expect(named[key]).toBeTruthy();
  });
});

describe('the versions', () => {
  it('shows the built-in rates in force while there is no version', () => {
    mount(listOf());
    const row = screen.getByRole('row', { name: /Built-in rates/ });
    expect(within(row).getByText('In force')).toBeTruthy();
    expect(within(row).getByText('From the beginning')).toBeTruthy();
    // Taxable, GST-free, delivery.
    expect(
      within(row)
        .getAllByText(/^\d+%$/)
        .map((cell) => cell.textContent),
    ).toEqual(['10%', '0%', '10%']);
  });

  it('gives a name its own direction', () => {
    render(
      wrap(
        <RatesPanel initial={listOf([version(4)])} canManage={false} csrfToken="csrf" />,
        'fa-AU',
      ),
    );
    expect(screen.getByText('Food rates 4').tagName).toBe('BDI');
  });

  it('shows each version with its state, its start in the Market and what may be done', () => {
    mount(
      listOf(
        [
          version(4),
          version(3, { state: 'scheduled', scheduled }),
          version(2, { state: 'in-force', startsAt: '2026-06-30T14:00:00Z', scheduled }),
          version(1, { state: 'cancelled', cancelled: scheduled }),
        ],
        { inForceId: id(2) },
      ),
    );
    const row = (name: string) => within(screen.getByRole('row', { name: new RegExp(name) }));
    expect(row('Food rates 3').getByText('Scheduled')).toBeTruthy();
    expect(row('Food rates 3').getByText('1 July 2027, 00:00 Brisbane')).toBeTruthy();
    expect(row('Food rates 2').getByText('In force')).toBeTruthy();
    expect(row('Built-in rates').getByText('Before 1 July 2026, 00:00 Brisbane')).toBeTruthy();
    const items = (name: string) => {
      menu(name);
      const names = screen.getAllByRole('menuitem').map((item) => item.textContent);
      menu(name);
      return names;
    };
    expect(items('Food rates 4')).toEqual(['View', 'Edit draft', 'Schedule…', 'Discard…']);
    expect(items('Food rates 3')).toEqual(['View', 'Cancel version…']);
    expect(items('Food rates 2')).toEqual(['View']);
    expect(items('Food rates 1')).toEqual(['View']);
  });

  it('says that the start of a strategy taken over was not recorded', () => {
    const old = version(1, { state: 'in-force', takenOver: true, startsAt: null, follows: null });
    mount(listOf([old], { inForceId: old.id }));
    expect(screen.getByText('Date not recorded')).toBeTruthy();
    expect(screen.getByText('Before the versions')).toBeTruthy();
  });

  it('only shows without the manage key, and still tries an amount', () => {
    mount(listOf([version(1)]), false);
    expect(screen.queryByRole('button', { name: 'New version' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Try an amount' })).toBeTruthy();
    menu('Food rates 1');
    expect(screen.getAllByRole('menuitem')).toHaveLength(1);
  });

  it('shows everything a version holds, the reason included', () => {
    mount(listOf([version(1, { state: 'scheduled', scheduled })]));
    pick('Food rates 1', 'View');
    const dialog = within(screen.getByRole('dialog', { name: 'Food rates 1' }));
    expect(dialog.getByText("Tax on Mondapac's commission")).toBeTruthy();
    expect(dialog.getByText('Goods in no tax category')).toBeTruthy();
    expect(dialog.getByText(REASON)).toBeTruthy();
  });
});

describe('a draft', () => {
  it('starts with the rates in force and is saved as basis points', async () => {
    const now = version(1, {
      state: 'in-force',
      rates: rates({ categoryRatesBps: { taxable: 1250, gst_free: 0 } }),
    });
    mount(listOf([now], { inForceId: now.id }));
    press('New version');
    expect(screen.getByLabelText<HTMLInputElement>('Taxable (%)').value).toBe('12.5');
    press('Save draft');
    expect(screen.getByText('Enter a name.')).toBeTruthy();
    expect(screen.getByText('Choose the start day.')).toBeTruthy();
    type('Name', 'From July');
    type('Delivery (%)', '99');
    type('Start day', '2026-12-25');
    press('Save draft');
    expect(screen.getByText('Choose a day after today.')).toBeTruthy();
    expect(screen.getByText(/Enter a rate from 0 to 50/)).toBeTruthy();
    expect(writes()).toEqual([]);
    type('Delivery (%)', '0');
    type('Start day', '2027-07-01');
    call.mockResolvedValueOnce(ok({ id: id(2), version: 1 }));
    call.mockResolvedValueOnce(ok(listOf([version(2), now], { inForceId: now.id })));
    press('Save draft');
    await screen.findByRole('row', { name: /Food rates 2/ });
    expect(writes()).toEqual([
      [
        'POST',
        'tax/admin/rate-versions',
        {
          name: 'From July',
          categoryRatesBps: { taxable: 1250, gst_free: 0 },
          deliveryRateBps: 0,
          commissionRateBps: 1000,
          defaultRateBps: 1000,
          startsOn: '2027-07-01',
        },
        'csrf',
      ],
    ]);
  });

  it('is changed at the version the admin saw, and can start as soon as it is scheduled', async () => {
    mount(listOf([version(1, { version: 3 })]));
    pick('Food rates 1', 'Edit draft');
    fireEvent.click(screen.getByRole('radio', { name: /As soon as I schedule it/ }));
    expect(screen.queryByLabelText('Start day')).toBeNull();
    call.mockResolvedValueOnce(fail(409, 'conflict.stale'));
    press('Save draft');
    await screen.findByText(/Close this form and open the draft again/);
    expect(writes()[0]!.slice(0, 3)).toMatchObject([
      'PUT',
      `tax/admin/rate-versions/${id(1)}`,
      { version: 3, startsNow: true },
    ]);
  });

  it('asks before it is discarded', async () => {
    mount(listOf([version(1)]));
    pick('Food rates 1', 'Discard…');
    expect(screen.getByText('Discard Food rates 1?')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    call.mockResolvedValueOnce(ok({ id: id(1), version: 1 }));
    call.mockResolvedValueOnce(ok(listOf()));
    press('Discard draft');
    await waitFor(() => expect(screen.queryByRole('row', { name: /Food rates 1/ })).toBeNull());
    expect(writes()[0]!.slice(0, 3)).toEqual([
      'POST',
      `tax/admin/rate-versions/${id(1)}/discard`,
      { version: 1 },
    ]);
  });
});

describe('scheduling', () => {
  it('waits for another admin while a second one is required', () => {
    mount(listOf([version(1, { blockedBy: 'tax.second-admin-required' })]));
    pick('Food rates 1', 'Schedule…');
    expect(screen.getByText(/another admin has to approve it/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Schedule' }).disabled).toBe(true);
  });

  const needsCode = fail(403, 'second-factor.required', { actionKey: 'tax.rate-version.schedule' });

  it('says what changes, takes a reason and a code for this version only, and keeps the reason', async () => {
    mount(listOf([version(1)]));
    pick('Food rates 1', 'Schedule…');
    const changes = screen.getByTestId('tax-changes');
    expect(changes.textContent).toBe(
      'Delivery: 10% to 0%.Nothing else changes, compared with the built-in rates.',
    );
    expect(screen.getByText('Orders placed before this keep their tax.')).toBeTruthy();
    press('Schedule');
    expect(screen.getByText('Write at least 10 characters.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();

    type(/^Reason/, REASON);
    call.mockResolvedValueOnce(needsCode);
    press('Schedule');
    // The code dialog of the panel; closing it leaves the form and the reason.
    const code = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    expect(code.textContent).toContain('schedule a tax rate version');
    fireEvent.click(within(code).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText('Confirm it is you')).toBeNull());
    expect(screen.getByLabelText<HTMLTextAreaElement>(/^Reason/).value).toBe(REASON);

    call.mockResolvedValueOnce(needsCode);
    press('Schedule');
    const second = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    call.mockResolvedValueOnce(ok({}));
    call.mockResolvedValueOnce(ok({ id: id(1), version: 2 }));
    call.mockResolvedValueOnce(ok(listOf([version(1, { state: 'scheduled', scheduled })])));
    fireEvent.paste(within(second).getAllByRole('textbox', { name: /Digit \d of 6/ })[0]!, {
      clipboardData: { getData: () => '123456' },
    });
    await screen.findByText('Scheduled');
    const sent = writes();
    expect(sent.at(-1)!.slice(0, 3)).toEqual([
      'POST',
      `tax/admin/rate-versions/${id(1)}/schedule`,
      { version: 1, reason: REASON, followsId: null },
    ]);
    expect(sent.at(-2)![2]).toMatchObject({
      actionKey: 'tax.rate-version.schedule',
      subject: `${id(1)}:1`,
    });
  });

  it('shows the version as it is now when it changed meanwhile, with the reason still there', async () => {
    mount(listOf([version(1)]));
    pick('Food rates 1', 'Schedule…');
    type(/^Reason/, REASON);
    call.mockResolvedValueOnce(fail(409, 'conflict.stale'));
    press('Schedule');
    await screen.findByText(/The rates changed meanwhile/);
    call.mockResolvedValueOnce(
      ok(listOf([version(1, { version: 2, rates: rates({ deliveryRateBps: 500 }) })])),
    );
    press('Show it as it is now');
    await screen.findByText('Delivery: 10% to 5%.');
    expect(screen.getByLabelText<HTMLTextAreaElement>(/^Reason/).value).toBe(REASON);
    expect(screen.queryByText(/The rates changed meanwhile/)).toBeNull();
  });

  it('keeps the reason when the dialog is closed and opened again', () => {
    mount(listOf([version(1)]));
    pick('Food rates 1', 'Schedule…');
    type(/^Reason/, REASON);
    press('Back');
    pick('Food rates 1', 'Schedule…');
    expect(screen.getByLabelText<HTMLTextAreaElement>(/^Reason/).value).toBe(REASON);
  });

  it('leads to the draft when its start has passed or is taken, and keeps the reason', async () => {
    mount(
      listOf([
        version(1),
        version(2, { startsAt: '2026-12-24T14:00:00Z', startsOn: '2026-12-25' }),
      ]),
    );
    pick('Food rates 2', 'Schedule…');
    expect(screen.getByText(/The start day of this draft has passed/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Schedule' })).toBeNull();
    press('Back');
    pick('Food rates 1', 'Schedule…');
    type(/^Reason/, REASON);
    call.mockResolvedValueOnce(fail(409, 'tax.rate-version-start-taken'));
    press('Schedule');
    await screen.findByText(/Another version starts at the same moment/);
    press('Edit draft');
    expect(screen.getByLabelText('Start day')).toBeTruthy();
    press('Cancel');
    pick('Food rates 1', 'Schedule…');
    expect(screen.getByLabelText<HTMLTextAreaElement>(/^Reason/).value).toBe(REASON);
  });

  it('keeps the refusal when the list cannot be read again, and claims nothing', async () => {
    mount(listOf([version(1)]));
    pick('Food rates 1', 'Schedule…');
    type(/^Reason/, REASON);
    call.mockResolvedValueOnce(fail(409, 'conflict.stale'));
    press('Schedule');
    await screen.findByText(/The rates changed meanwhile/);
    call.mockResolvedValueOnce(fail(503, 'access.unavailable'));
    press('Show it as it is now');
    await screen.findByText(/The list could not be read again/);
    expect(screen.getByText(/The rates changed meanwhile/)).toBeTruthy();
  });

  it('says what becomes final, and until when the rates apply', () => {
    mount(
      listOf([
        version(1),
        version(2, { startsAt: null, startsNow: true, startsOn: null }),
        version(3, { state: 'scheduled', startsAt: '2027-12-31T14:00:00Z', scheduled }),
      ]),
    );
    pick('Food rates 1', 'Schedule…');
    expect(
      screen.getByText('It applies until Food rates 3 starts, 1 Jan 2028, 00:00 Brisbane.'),
    ).toBeTruthy();
    expect(screen.getByText(/You can cancel it until one minute before/)).toBeTruthy();
    press('Back');
    pick('Food rates 2', 'Schedule…');
    expect(screen.getByText(/It cannot be edited or cancelled/)).toBeTruthy();
  });

  it('cancels a scheduled version with its own code', async () => {
    mount(
      listOf([version(1, { state: 'scheduled', version: 2, subject: `${id(1)}:2`, scheduled })]),
    );
    pick('Food rates 1', 'Cancel version…');
    expect(screen.getByTestId('tax-changes').textContent).toBe(
      'This version will never start, and it cannot be scheduled again. On its start day, the tax stays as in the built-in rates.',
    );
    type(/^Reason/, REASON);
    call.mockResolvedValueOnce(ok({ id: id(1), version: 3 }));
    call.mockResolvedValueOnce(
      ok(listOf([version(1, { state: 'cancelled', cancelled: scheduled })])),
    );
    press('Cancel version');
    await screen.findByText('Cancelled');
    expect(writes()[0]!.slice(0, 3)).toEqual([
      'POST',
      `tax/admin/rate-versions/${id(1)}/cancel`,
      { version: 2, reason: REASON },
    ]);
  });
});

describe('try an amount', () => {
  it('shows the rates in force beside a draft, and clears the figures when an input changes', async () => {
    mount(listOf([version(1)]), false);
    press('Try an amount');
    press('Work it out');
    expect(screen.getByText('Enter an amount, for example 11.00.')).toBeTruthy();
    type('Price with tax (AUD)', '11.00');
    const line = { netMinor: '1000', grossMinor: '1100', commissionMinor: '150' };
    call.mockResolvedValueOnce(
      ok({
        current: { versionId: null, rateBps: 1000, taxMinor: '100', ...line },
        chosen: { versionId: id(1), rateBps: 0, taxMinor: '0', ...line },
      }),
    );
    press('Work it out');
    const table = await screen.findByTestId('tax-tried');
    expect(within(table).getByText('In force: Built-in rates')).toBeTruthy();
    expect(within(table).getByRole('row', { name: /^Tax \$/ }).textContent).toBe('Tax$1.00$0.00');
    expect(writes()[0]!.slice(0, 3)).toEqual([
      'POST',
      'tax/admin/rate-versions/try',
      {
        amountMinor: '1100',
        categoryCode: 'taxable',
        sellerRegistered: true,
        commissionRateBps: 1500,
        versionId: id(1),
      },
    ]);
    type('Commission (%)', '12');
    expect(screen.queryByTestId('tax-tried')).toBeNull();
  });
});
