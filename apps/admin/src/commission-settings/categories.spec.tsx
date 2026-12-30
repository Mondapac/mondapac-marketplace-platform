// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import {
  CATEGORY_PREVIEW,
  NO_DIFFERENCES,
  SOME_DIFFERENCES,
} from '../../test/category-differences-sample.ts';
import { callApi } from '../api/client.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { CategoriesPanel } from './categories-panel.tsx';
import type { CategoriesPage, CategoryPreview } from './category-types.ts';
import { differenceOf, rateWith } from './category-values.ts';

const PATH = 'commission-payouts/admin/category-differences';
const call = vi.mocked(callApi);
const ok = <T,>(body: T) => ({ ok: true as const, status: 200, body });
const fail = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});

const mount = (initial: CategoriesPage = SOME_DIFFERENCES, canManage = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" timeZone="UTC" messages={messages}>
      <StepUpProvider>
        <CategoriesPanel initial={initial} canManage={canManage} csrfToken="tok" />
      </StepUpProvider>
    </NextIntlClientProvider>,
  );
const plain = (text: string | null | undefined) =>
  (text ?? '').replace(/[\u2066-\u2069\u200e]/g, '');
const rowOf = (name: string) => plain(screen.getByText(name).closest('tr')?.textContent);
const dialog = () => within(screen.getByRole('dialog'));
const said = () => plain(screen.getByRole('dialog').textContent);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(dialog().getByLabelText(label), { target: { value } });
const sent = (path: string) => call.mock.calls.filter((args) => args[1] === path);
const PREVIEWS = `${PATH}/preview`;
const VERSIONS = `${PATH}/versions`;

/** Chooses a category in the window that adds one. */
const choose = async (path: string) => {
  fireEvent.click(dialog().getByRole('combobox', { name: /^Category/ }));
  fireEvent.click(await screen.findByRole('option', { name: new RegExp(`^${path}$`) }));
};
const answers = (preview: Partial<CategoryPreview> = {}, scheduled: unknown = ok({ id: 'x' })) =>
  call.mockImplementation((_method, path) =>
    Promise.resolve(
      (path === PREVIEWS
        ? ok({ ...CATEGORY_PREVIEW, ...preview })
        : path === VERSIONS
          ? scheduled
          : ok(SOME_DIFFERENCES)) as never,
    ),
  );

beforeEach(() => {
  vi.resetAllMocks();
  window.matchMedia = ((query: string) => ({ matches: false, media: query })) as typeof matchMedia;
  Element.prototype.scrollIntoView = () => undefined;
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('commission by category', () => {
  it('shows each category with its points, the rate they make and the change that comes next', () => {
    mount();
    expect(rowOf('Meat and poultry')).toContain('3 points lower (12%)');
    expect(rowOf('Pantry > Dates')).toMatch(
      /No difference of its own \(15%\).*2\.5 points higher, from 1 Mar 2027, 00:00 Brisbane/,
    );
    expect(rowOf('Toys')).toContain('Not in use');
    // No product pays a rate with it.
    expect(rowOf('Toys')).toContain('1 point higher');
    expect(rowOf('Toys')).not.toContain('16%');
    // Taken away again.
    expect(screen.queryByText('Meat and poultry > Lamb')).toBeNull();
    const text = plain(document.body.textContent);
    expect(text).toContain('The general rate changes to 16% from 1 Apr 2027, 00:00 Brisbane');
    expect(text).toContain('14 sellers have their own rate');
    expect(text).toContain('The rate never goes below 0% or above 30%.');
  });

  it('says so when no category has one, and lets a reader without the manage key only look', () => {
    mount(NO_DIFFERENCES, false);
    expect(screen.getByText('No category has a difference')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add category' })).toBeNull();
    cleanup();
    mount(SOME_DIFFERENCES, false);
    expect(screen.queryByRole('button', { name: 'Change Meat and poultry' })).toBeNull();
    press('View the next change: Pantry > Dates');
    expect(dialog().queryByRole('button', { name: 'Cancel change…' })).toBeNull();
  });

  it('asks for what is missing before anything is sent', async () => {
    mount(NO_DIFFERENCES);
    press('Add category');
    press('Check change');
    expect(dialog().getByText('Choose a category.')).toBeTruthy();
    expect(dialog().getByText(/^Choose how the commission compares/)).toBeTruthy();
    await choose('Pantry');
    // Nothing is above a main category: "the general rate" would say the same as no difference.
    const kinds = () =>
      [...dialog().getByLabelText<HTMLSelectElement>('Commission of this category').options].map(
        ({ value }) => value,
      );
    expect(kinds()).toEqual(['', 'higher', 'lower']);
    type('Commission of this category', 'higher');
    type('Percentage points', '31');
    expect(
      dialog().getByText('Enter points from 0.01 to 30, with at most two decimals.'),
    ).toBeTruthy();
    await choose('Pantry > Dates');
    expect(kinds()).toEqual(['', 'higher', 'lower', 'general']);
    expect(call).not.toHaveBeenCalled();
  });

  it('adds a difference as soon as it may, and sends the code for exactly that change', async () => {
    let asked = 0;
    answers();
    call.mockImplementation((_method, path) => {
      if (path !== PREVIEWS) return Promise.resolve(ok(SOME_DIFFERENCES) as never);
      asked += 1;
      return Promise.resolve(ok({ ...CATEGORY_PREVIEW, tooEarly: asked === 1 }) as never);
    });
    mount(NO_DIFFERENCES);
    press('Add category');
    await choose('Pantry > Dates');
    type('Commission of this category', 'higher');
    type('Percentage points', '2,5');
    expect(said()).toContain('With the general rate of 15% now, that makes 17.5%.');
    press('Check change');
    await waitFor(() => expect(said()).toContain('17.5% instead of 15%'));
    expect(said()).toContain('This reaches 186 of 200 sellers: the ones without their own rate');
    expect(said()).toContain('3 categories inside it change too.');
    expect(said()).toContain('told by email');
    const change = { categoryId: 'dates', differenceBps: 250, followsId: null };
    expect(sent(PREVIEWS).map((args) => args[2])).toEqual([
      { ...change, startsOn: null },
      { ...change, startsOn: '2027-01-27' },
    ]);
    press('Schedule');
    expect(sent(VERSIONS)).toHaveLength(0);
    type(/^Reason/, 'Dates sell without promotion');
    press('Schedule');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent(VERSIONS)[0]![2]).toEqual({
      ...{ ...change, startsOn: '2027-01-27' },
      reason: 'Dates sell without promotion',
    });
    expect(rowOf('Pantry > Dates')).toContain('2.5 points higher');
  });

  it('takes a difference away: the category then has none', async () => {
    const after = { categoryId: 'meat', categoryPath: 'Meat and poultry', before: -300 };
    answers({ ...after, after: null, rateBefore: 1200, rateAfter: 1500 });
    mount();
    press('Change Meat and poultry');
    expect(dialog().getByLabelText<HTMLInputElement>('Percentage points').value).toBe('3');
    press('Check change');
    const same = dialog().getByText(/^This is already the difference/);
    // On a phone it would stay out of sight otherwise.
    expect(document.activeElement?.contains(same)).toBe(true);
    type('Commission of this category', 'none');
    expect(dialog().getByText('No difference: the general rate')).toBeTruthy();
    press('Check change');
    await waitFor(() => expect(said()).toContain('15% instead of 12%'));
    expect(sent(PREVIEWS)[0]![2]).toEqual({
      ...{ categoryId: 'meat', differenceBps: null, startsOn: null, followsId: 'm1' },
    });
  });

  it('lets a category that is not in use only lose its difference', async () => {
    answers({ categoryId: 'toys', categoryPath: 'Toys', before: 100, after: null });
    mount();
    press('Change Toys');
    const kinds = dialog().getByLabelText<HTMLSelectElement>('Commission of this category');
    expect([...kinds.options].map(({ value }) => value)).toEqual(['', 'none']);
    press('Check change');
    await waitFor(() => expect(sent(PREVIEWS)).toHaveLength(1));
    expect(sent(PREVIEWS)[0]![2]).toEqual({
      ...{ categoryId: 'toys', differenceBps: null, startsOn: null, followsId: 't1' },
    });
    await waitFor(() => expect(said()).toContain('No product counts in this category'));
    expect(said()).not.toContain('200 sellers');
  });

  it('says so when the points go past the lowest or highest rate', async () => {
    mount(NO_DIFFERENCES);
    press('Add category');
    await choose('Pantry');
    type('Commission of this category', 'higher');
    type('Percentage points', '25');
    expect(said()).toContain('15% plus 25 points is above the limit. Sellers pay 30%');
    type('Commission of this category', 'lower');
    expect(said()).toContain('15% minus 25 points is below zero. Sellers pay 0%.');
  });

  it('names the category whose waiting change is in the way', async () => {
    call.mockResolvedValue(
      fail(409, 'commission-payouts.category-change-pending', {
        category: { id: 'dates', path: 'Pantry > Dates' },
      }),
    );
    mount();
    press('Change Meat and poultry');
    type('Percentage points', '4');
    press('Check change');
    await waitFor(() =>
      expect(said()).toContain('A change of “Pantry > Dates” already waits, and this one depends'),
    );
    expect(dialog().getByRole('button', { name: 'Show latest values' })).toBeTruthy();
  });

  it('cancels a waiting change with a reason', async () => {
    answers();
    mount();
    press('View the next change: Pantry > Dates');
    expect(said()).toContain('Dates sell without promotion');
    press('Cancel change…');
    expect(said()).toContain('The change to “2.5 points higher” is set to start on 1 Mar 2027');
    expect(said()).toContain('Sellers were told about this change');
    type(/^Reason/, 'Agreed otherwise with sellers');
    press('Cancel change');
    await waitFor(() => expect(sent(`${VERSIONS}/d1/cancel`)).toHaveLength(1));
  });

  it('counts the points as the API does', () => {
    expect(differenceOf('higher', '2.5', 3000)).toBe(250);
    expect(differenceOf('lower', '0,01', 3000)).toBe(-1);
    expect(differenceOf('lower', '0', 3000)).toBeUndefined();
    expect(differenceOf('higher', '30.01', 3000)).toBeUndefined();
    expect(differenceOf('general', '7', 3000)).toBe(0);
    expect(differenceOf('none', '7', 3000)).toBeNull();
    expect(differenceOf('', '7', 3000)).toBeUndefined();
    const page = { generalRateBps: 1500, maxDifferenceBps: 3000 };
    expect(rateWith(page, -2000)).toBe(0);
    expect(rateWith(page, 2000)).toBe(3000);
  });
});
