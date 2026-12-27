// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { readinessOf } from './readiness-section.tsx';
import { daysValue, percentValue, thresholdValue, toDraft } from './settings-form.ts';
import { TaxSettingsPanel } from './settings-panel.tsx';
import {
  READINESS_CHECKS,
  type Readiness,
  type TaxProposal,
  type TaxSetting,
  type TaxSettings,
} from './settings-types.ts';

const call = vi.mocked(callApi);
const setting = (code: string, value: string, reviewed = false): TaxSetting => ({
  code,
  value,
  version: 1,
  updatedAt: null,
  review: { reviewed },
});
const markets = {
  AU: { currency: 'AUD', threshold: 'AUD:7500000', yearStartMonth: 7 },
  // The synthetic Market: another currency (no decimals here) and another tax year.
  ZZ: { currency: 'JPY', threshold: 'JPY:40000', yearStartMonth: 1 },
};
const settingsOf = (
  patch: Partial<TaxSettings> = {},
  {
    market = 'AU',
    second = 'off',
    reviewed = false,
  }: Partial<{
    market: keyof typeof markets;
    second: string;
    reviewed: boolean;
  }> = {},
): TaxSettings => ({
  settings: [
    setting('tax-seller-threshold', markets[market].threshold, reviewed),
    setting('tax-seller-warning-percent', '80', reviewed),
    setting('tax-report-period', 'quarter', reviewed),
    setting('tax-difference-days', '14'),
    setting('tax-second-admin', second),
  ],
  currency: markets[market].currency,
  yearStartMonth: markets[market].yearStartMonth,
  invoiceLimits: { requiredMinor: 8250, buyerDetailsMinor: 100000 },
  proposals: [],
  secondAdmins: 2,
  ...patch,
});
const proposal = (patch: Partial<TaxProposal> = {}): TaxProposal => ({
  id: 'p1',
  code: 'tax-difference-days',
  value: '30',
  reason: 'Sellers asked for more time.',
  proposedAt: '2026-12-25T10:00:00Z',
  proposedBy: 'Sara',
  stale: false,
  blockedBy: null,
  subject: 'p1:1',
  ...patch,
});
const READY: Readiness = {
  registration: { open: 0, total: 1 },
  categories: { open: 12, total: 86 },
  products: { open: 0, total: 0 },
  sellers: { open: 0, total: 38 },
  buying: { open: 0, total: 38 },
  answers: { open: 0, total: 10 },
};
const ok = <T,>(body: T) => ({ ok: true as const, status: 200, body });
const fail = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
const mount = (initial = settingsOf(), readiness = READY, canManage = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" timeZone="UTC" messages={messages}>
      <StepUpProvider>
        <TaxSettingsPanel
          initial={initial}
          initialReadiness={readiness}
          initialOwn="no-access"
          canManageOwn={false}
          canManage={canManage}
          csrfToken="csrf"
        />
      </StepUpProvider>
    </NextIntlClientProvider>,
  );
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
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

describe('tax settings values', () => {
  it('stores a threshold in the minor units of its own currency, or none', () => {
    expect(thresholdValue('75,000.00', 'AUD')).toBe('AUD:7500000');
    expect(thresholdValue('40000', 'JPY')).toBe('JPY:40000');
    expect(thresholdValue(' ', 'AUD')).toBe('none');
    for (const bad of ['0', '-5', '1.234', 'abc']) expect(thresholdValue(bad, 'AUD')).toBeNull();
    expect(thresholdValue('1.5', 'JPY')).toBeNull();
    expect(toDraft(settingsOf()).threshold).toBe('75000.00');
    expect(toDraft(settingsOf({}, { market: 'ZZ' })).threshold).toBe('40000');
  });

  it('takes whole numbers in their limits only', () => {
    expect([percentValue('50'), percentValue('100'), daysValue('0'), daysValue('30')]).toEqual([
      '50',
      '100',
      '0',
      '30',
    ]);
    for (const bad of ['49', '101', '80.5', '']) expect(percentValue(bad)).toBeNull();
    for (const bad of ['31', '-1', '', '1e1']) expect(daysValue(bad)).toBeNull();
  });
});

describe('the readiness list', () => {
  it('counts what is open, with a link to it', () => {
    mount();
    expect(screen.getByText('Not ready for real sales. 1 check below is open.')).toBeTruthy();
    const row = within(screen.getByTestId('tax-check-categories'));
    expect(row.getByText('12 of 86 categories.')).toBeTruthy();
    expect(row.getByRole('link', { name: 'Open categories' }).getAttribute('href')).toBe(
      '/catalog/categories',
    );
    expect(within(screen.getByTestId('tax-check-sellers')).getByText('Done')).toBeTruthy();
  });

  it('counts the products to check, with a link to the list that shows them', async () => {
    mount(settingsOf(), { ...READY, products: { open: 9, total: 9 } });
    const row = within(screen.getByTestId('tax-check-products'));
    expect(row.getByText('9 products to check.')).toBeTruthy();
    expect(row.getByRole('link', { name: 'Open products' }).getAttribute('href')).toBe(
      '/catalog/products?tax=differs',
    );
    cleanup();
    call.mockResolvedValue(ok({ productsToCheck: 1 }));
    mount(settingsOf(), { ...READY, products: null });
    press('Try again: Products whose tax differs from their category');
    expect(await screen.findByText('1 product to check.')).toBeTruthy();
    expect(call).toHaveBeenCalledWith('GET', 'catalog/admin/product-tax-differences/readiness');
  });

  it('never shows a count it does not know as done, and reads it again', async () => {
    call.mockResolvedValue(
      ok({ approved: 3, differs: 1, notChecked: 1, closed: 2, enforced: true }),
    );
    mount(settingsOf(), {
      registration: { open: 0, total: 1 },
      categories: 'no-access',
      products: 'no-access',
      sellers: null,
      buying: null,
      answers: null,
    });
    expect(screen.getAllByText('Done')).toHaveLength(1);
    expect(screen.getByText(/this page cannot say that tax is ready/)).toBeTruthy();
    expect(screen.getAllByText(/Your role cannot see this count/)).toHaveLength(2);
    press('Try again: Sellers without a checked GST status');
    expect(await screen.findByText('2 of 3 approved sellers.')).toBeTruthy();
    expect(call).toHaveBeenCalledWith('GET', 'sellers/admin/tax/readiness');
    await waitFor(() => expect(document.activeElement?.id).toBe('tax-check-link-sellers'));
  });

  it('counts the topics the tax adviser has not confirmed', () => {
    const { countOf } = READINESS_CHECKS.find(({ id }) => id === 'answers')!;
    const topics = ['waiting', 'must-change', 'answered', 'in-use'].map((state) => ({ state }));
    expect(countOf({ topics })).toEqual({ open: 2, total: 4 });
    mount(settingsOf(), { ...READY, answers: { open: 10, total: 10 } });
    const row = within(screen.getByTestId('tax-check-answers'));
    expect(row.getByText('10 of 10 topics are closed.')).toBeTruthy();
    expect(row.getByRole('link', { name: 'Open adviser answers' }).getAttribute('href')).toBe(
      '/settings/tax/answers',
    );
  });

  it('treats an answer without the numbers as unknown, and says more checks will come', () => {
    expect(READINESS_CHECKS.map(({ countOf }) => countOf({}))).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    const done: Readiness = {
      registration: { open: 0, total: 1 },
      categories: { open: 0, total: 86 },
      products: { open: 0, total: 0 },
      sellers: { open: 0, total: 38 },
      buying: { open: 0, total: 38 },
      answers: { open: 0, total: 10 },
    };
    expect(readinessOf(done)).toEqual({ open: 0, unknown: false });
    mount(settingsOf(), done);
    expect(screen.getByText(/That does not mean tax is ready/)).toBeTruthy();
  });
});

describe('the row of sellers closed for buying (tax section PR 0.6)', () => {
  const buying = READINESS_CHECKS.find(({ id }) => id === 'buying');
  const body = { approved: 3, differs: 1, notChecked: 1, closed: 2 };
  const rowOf = (count: Readiness['buying']) => {
    mount(settingsOf(), { ...READY, categories: { open: 0, total: 86 }, buying: count });
    return within(screen.getByTestId('tax-check-buying'));
  };

  it('says how many are closed while the rule is on', () => {
    const row = rowOf(buying!.countOf({ ...body, enforced: true }));
    expect(row.getByText('2 of 3 approved sellers. Open a seller to see why.')).toBeTruthy();
    expect(row.getByText('Needs you')).toBeTruthy();
  });

  it('never calls it done while the rule is off, also with nobody to close', () => {
    const row = rowOf(buying!.countOf({ ...body, closed: 0, enforced: false }));
    expect(row.getByText(/is off. If it were on, buyers couldn't buy from 0 of 3/)).toBeTruthy();
    expect(row.queryByText('Done')).toBeNull();
    expect(screen.getByText('Not ready for real sales. 1 check below is open.')).toBeTruthy();
  });

  it('does not know it from an API that does not send it', () => {
    expect(buying!.countOf(body)).toBeNull();
  });
});

describe('the plain settings', () => {
  it('saves only what changed, at the version the admin saw', async () => {
    call.mockResolvedValue(
      ok({ settings: [{ ...setting('tax-report-period', 'month'), version: 2, request: null }] }),
    );
    mount();
    expect(screen.getByText(/The tax year starts in July/)).toBeTruthy();
    expect(screen.getByText(/From \$82\.50/)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Month' }));
    press('Save changes');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      'PUT',
      'settings/admin/tax',
      { changes: [{ code: 'tax-report-period', value: 'month', expectedVersion: 1 }] },
      'csrf',
    ]);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull());
  });

  it('sends nothing while a value is wrong, and asks a note where changes are reviewed', async () => {
    call.mockResolvedValue(fail(503, 'access.unavailable'));
    mount(settingsOf({}, { reviewed: true }));
    type('Warn from (%)', '20');
    press('Save changes');
    expect(screen.getByText('Enter a whole number from 50 to 100.')).toBeTruthy();
    type('Warn from (%)', '90');
    press('Save changes');
    expect(writes()).toHaveLength(0);
    type(/^Note/, 'Earlier warning.');
    press('Save changes');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]?.[2]).toMatchObject({ note: 'Earlier warning.' });
    expect(await screen.findByText(/Tax is not available right now/)).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Warn from (%)').value).toBe('90');
  });

  it('keeps the draft when another admin saved first', async () => {
    const theirs = settingsOf({
      settings: settingsOf().settings.map((row) =>
        row.code === 'tax-seller-warning-percent' ? { ...row, value: '70', version: 5 } : row,
      ),
    });
    call.mockImplementation((method) =>
      Promise.resolve(method === 'GET' ? ok(theirs) : fail(409, 'settings.conflict')),
    );
    mount();
    type('Warn from (%)', '90');
    press('Save changes');
    await waitFor(() => expect(call.mock.calls.some(([method]) => method === 'GET')).toBe(true));
    expect(await screen.findByText('Someone else saved these settings first')).toBeTruthy();
    press('Save changes');
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[1]?.[2]).toEqual({
      changes: [{ code: 'tax-seller-warning-percent', value: '90', expectedVersion: 5 }],
    });
  });
});

describe('the protected settings', () => {
  const needsCode = fail(403, 'second-factor.required', {
    actionKey: 'settings.tax-control.change',
  });
  const answer = (approve: unknown, after = settingsOf()) =>
    call.mockImplementation(((method: string, path: string) => {
      if (method === 'GET') return Promise.resolve(ok(after));
      if (path.endsWith('/proposals')) return Promise.resolve(ok({ id: 'p9', subject: 'p9:1' }));
      return Promise.resolve(approve);
    }) as never);

  it('turns the second admin on with a reason and a code for this change', async () => {
    answer(needsCode);
    mount();
    fireEvent.click(screen.getByRole('switch', { name: 'Second admin required' }));
    expect(screen.getByText(/those pages have no second step yet/)).toBeTruthy();
    press('Turn on');
    expect(screen.getByText('Write a reason.')).toBeTruthy();
    expect(writes()).toHaveLength(0);
    type(/^Reason/, 'Two people decide on tax.');
    press('Turn on');
    expect(await screen.findByText(/change a tax control/)).toBeTruthy();
    expect(writes().slice(0, 2)).toEqual([
      [
        'POST',
        'settings/admin/tax/proposals',
        {
          code: 'tax-second-admin',
          value: 'on',
          expectedVersion: 1,
          reason: 'Two people decide on tax.',
        },
        'csrf',
      ],
      ['POST', 'settings/admin/tax/proposals/p9/approve', {}, 'csrf'],
    ]);
  });

  it('says that a change waits when its approval did not go through', async () => {
    const waiting = proposal({ id: 'p9', code: 'tax-second-admin', value: 'on' });
    answer(fail(503, 'access.unavailable'), settingsOf({ proposals: [waiting] }));
    mount();
    fireEvent.click(screen.getByRole('switch', { name: 'Second admin required' }));
    type(/^Reason/, 'Two people decide on tax.');
    press('Turn on');
    expect(await screen.findByText(/It now waits under/)).toBeTruthy();
  });

  it('closes when the approval went through and only its answer was lost', async () => {
    answer(fail(503, 'access.unavailable'), settingsOf({}, { second: 'on' }));
    mount();
    fireEvent.click(screen.getByRole('switch', { name: 'Second admin required' }));
    type(/^Reason/, 'Two people decide on tax.');
    press('Turn on');
    await waitFor(() => expect(screen.queryByLabelText(/^Reason/)).toBeNull());
    expect(screen.queryByText(/It now waits under/)).toBeNull();
  });

  it('closes the question when another admin turned the switch meanwhile', async () => {
    call.mockImplementation((method) =>
      Promise.resolve(
        method === 'GET' ? ok(settingsOf({}, { second: 'on' })) : fail(409, 'settings.conflict'),
      ),
    );
    mount();
    fireEvent.click(screen.getByRole('switch', { name: 'Second admin required' }));
    type(/^Reason/, 'Two people decide on tax.');
    press('Turn on');
    fireEvent.click(await screen.findByRole('button', { name: 'Show it as it is now' }));
    await waitFor(() => expect(screen.queryByLabelText(/^Reason/)).toBeNull());
    expect(
      screen.getByRole('switch', { name: 'Second admin required' }).getAttribute('aria-checked'),
    ).toBe('true');
  });

  it('cannot be turned on while fewer than two admins count', () => {
    mount(settingsOf({ secondAdmins: 1 }));
    fireEvent.click(screen.getByRole('switch', { name: 'Second admin required' }));
    expect(screen.getByText('Only 1 admin counts now. Two are needed.')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Turn on' }).disabled).toBe(true);
  });

  it('only proposes while a second admin is required', async () => {
    answer(fail(500, 'unexpected'), settingsOf({ proposals: [proposal()] }, { second: 'on' }));
    mount(settingsOf({}, { second: 'on' }));
    press('Change the time to settle a GST difference');
    type(/^Days/, '31');
    type(/^Reason/, 'More time.');
    press('Send for approval');
    expect(screen.getAllByText('Enter a whole number from 0 to 30.')).toHaveLength(1);
    type(/^Days/, '30');
    press('Send for approval');
    expect(await screen.findByText('Changes that wait')).toBeTruthy();
    expect(writes()).toHaveLength(1);
  });

  it('does not submit the page when Enter is pressed in a dialog', () => {
    mount();
    press('Change the time to settle a GST difference');
    expect(screen.getByLabelText(/^Days/).closest('form')).toBeNull();
  });

  it('lets another admin approve, says why its own admin cannot, and withdraws after asking', async () => {
    answer(ok({}));
    const { unmount } = mount(settingsOf({ proposals: [proposal()] }, { second: 'on' }));
    press('Approve Time to settle a GST difference: 30 days');
    expect(
      screen.getByText('Time to settle a GST difference: from 14 days to 30 days.'),
    ).toBeTruthy();
    press('Approve');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]?.[1]).toBe('settings/admin/tax/proposals/p1/approve');
    await waitFor(() => expect(document.activeElement?.id).toBe('tax-controls'));
    unmount();

    call.mockClear();
    mount(
      settingsOf(
        { proposals: [proposal({ blockedBy: 'tax.second-admin-required' })] },
        { second: 'on' },
      ),
    );
    expect(screen.getByText(/another admin has to approve it/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Approve/ })).toBeNull();
    press(/^Withdraw Time/);
    expect(writes()).toHaveLength(0);
    press('Withdraw');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]?.[1]).toBe('settings/admin/tax/proposals/p1/withdraw');
    await waitFor(() => expect(document.activeElement?.id).toBe('tax-controls'));
  });

  it('only shows without the manage key', () => {
    mount(settingsOf({ proposals: [proposal()] }, { market: 'ZZ' }), READY, false);
    expect(screen.getByText(/You can see the tax settings/)).toBeTruthy();
    expect(screen.getByText(/The tax year starts in January/)).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>('switch', { name: 'Second admin required' }).disabled,
    ).toBe(true);
    for (const name of [/^Save/, /^Change the time/, /^Approve/, /^Withdraw/]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });
});
