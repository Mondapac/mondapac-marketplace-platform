// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { STEP_UP_CANCELLED } from '../step-up/step-up.tsx';
import { ExtraCategoriesCard } from './extra-categories-card.tsx';
import {
  endsAtOf,
  extraCategoryOptions,
  type ExtraCategory,
  type ExtraCategoryList,
} from './extra-categories-types.ts';

const call = vi.mocked(callApi);
const SELLER = '0190a000-0000-7000-8000-0000000000a1';
const C1 = '0190a000-0000-7000-8000-0000000000c1';
const C2 = '0190a000-0000-7000-8000-0000000000c2';
const C3 = '0190a000-0000-7000-8000-0000000000c3';
const E1 = '0190a000-0000-7000-8000-0000000000e1';
const options = extraCategoryOptions([
  { id: C1, parentId: null, depth: 0, name: 'Bakery' },
  { id: C2, parentId: C1, depth: 1, name: 'Bread' },
  { id: C3, parentId: null, depth: 0, name: 'Seafood' },
]);
const exception = (over: Partial<ExtraCategory> = {}): ExtraCategory => ({
  id: E1,
  categoryId: C2,
  categoryName: 'Bread',
  parentName: 'Bakery',
  depth: 1,
  reason: 'Sells bread from a partner bakery',
  endsAt: null,
  live: true,
  addedAt: '2026-12-19T10:00:00Z',
  addedBy: { kind: 'member', displayName: 'Sara Admin' },
  ...over,
});
const list = (items: ExtraCategory[] = [exception()], max = 20): ExtraCategoryList => ({
  items,
  max,
});

const mount = (initial: ExtraCategoryList, canEdit = true, opts = options) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ExtraCategoriesCard
        sellerId={SELLER}
        initial={initial}
        options={opts}
        canEdit={canEdit}
        csrfToken="csrf"
      />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.resetAllMocks();
  // jsdom has no modal <dialog> and no matchMedia.
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('extra category helpers', () => {
  it('labels a second-level category with its department', () => {
    expect(options.map((o) => o.label)).toEqual(['Bakery', 'Bakery › Bread', 'Seafood']);
  });

  it('ends an exception at the start of the day after the date picked, none without a date', () => {
    const ends = endsAtOf('2027-01-31');
    expect(ends).not.toBeNull();
    const date = new Date(ends!);
    expect([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()]).toEqual([
      2027, 1, 1, 0,
    ]);
    expect(endsAtOf('')).toBeNull();
    expect(endsAtOf('31/01/2027')).toBeNull();
  });
});

describe('ExtraCategoriesCard', () => {
  it('lists each extra category with its department, reason, end and who added it', () => {
    mount(
      list([
        exception(),
        exception({
          id: 'e2',
          categoryId: C3,
          categoryName: 'Seafood',
          parentName: null,
          depth: 0,
          endsAt: '2026-12-01T00:00:00Z',
          live: false,
          addedBy: null,
        }),
      ]),
    );
    expect(screen.getByText('Bakery › Bread')).toBeTruthy();
    expect(screen.getAllByText('Sells bread from a partner bakery')).toHaveLength(2);
    expect(screen.getAllByText(/No end date/)).toHaveLength(1);
    expect(screen.getByText(/Sara Admin/)).toBeTruthy();
    expect(screen.getByText('Ended')).toBeTruthy();
    expect(screen.getByText(/by an admin/)).toBeTruthy();
    expect(screen.getByText('2 of 20 used.')).toBeTruthy();
  });

  it('says so when there is none, and names a category gone from the tree', () => {
    mount(list([]));
    expect(screen.getByText('No extra categories.')).toBeTruthy();
    cleanup();
    mount(list([exception({ categoryName: null, parentName: null, depth: null })]));
    expect(screen.getByText('Category no longer in the tree')).toBeTruthy();
  });

  it('has no add or remove buttons without the edit key', () => {
    mount(list(), false);
    expect(screen.queryByRole('button', { name: 'Add categories' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });

  it('turns Add off at the cap and says why', () => {
    mount(list([exception()], 1));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add categories' }).disabled).toBe(
      true,
    );
    expect(screen.getByText(/the most extra categories allowed \(1\)/)).toBeTruthy();
  });

  it('says the tree could not be loaded when there is nothing to pick', () => {
    mount(list([]), true, []);
    expect(screen.getByText(/category tree could not be loaded/)).toBeTruthy();
  });

  it('asks for categories and a reason before it calls the API', async () => {
    mount(list([]));
    fireEvent.click(screen.getByRole('button', { name: 'Add categories' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open categories' }));
    expect(await screen.findByText('Pick at least one category.')).toBeTruthy();
    expect(screen.getByText('Give a reason.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('opens the picked categories with the reason and end date, then reads the list again', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { ids: ['e9'] } });
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: list([
        exception({ id: 'e9', categoryId: C3, categoryName: 'Seafood', parentName: null }),
      ]),
    });
    mount(list([]));
    fireEvent.click(screen.getByRole('button', { name: 'Add categories' }));
    fireEvent.click(screen.getByRole('combobox', { name: /Categories/ }));
    fireEvent.click(screen.getByRole('option', { name: 'Seafood' }));
    fireEvent.change(screen.getByLabelText(/^Reason/), {
      target: { value: '  Fresh fish\nfrom the market ' },
    });
    fireEvent.change(screen.getByLabelText(/End date/), { target: { value: '2027-01-31' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open categories' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(call).toHaveBeenNthCalledWith(
      1,
      'POST',
      `catalog/admin/sellers/${SELLER}/category-exceptions`,
      { categoryIds: [C3], reason: 'Fresh fish from the market', endsAt: endsAtOf('2027-01-31') },
      'csrf',
    );
    expect(call).toHaveBeenNthCalledWith(
      2,
      'GET',
      `catalog/admin/sellers/${SELLER}/category-exceptions`,
    );
    expect(await screen.findByText('1 category opened.')).toBeTruthy();
    expect(screen.getByText('Seafood')).toBeTruthy();
  });

  it('does not offer a category that is already open', () => {
    mount(list());
    fireEvent.click(screen.getByRole('button', { name: 'Add categories' }));
    fireEvent.click(screen.getByRole('combobox', { name: /Categories/ }));
    expect(screen.queryByRole('option', { name: 'Bakery › Bread' })).toBeNull();
    expect(screen.getByRole('option', { name: 'Seafood' })).toBeTruthy();
  });

  it('shows the cap refusal in the dialog and keeps it open', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'category-exception.limit' },
    });
    mount(list([]));
    fireEvent.click(screen.getByRole('button', { name: 'Add categories' }));
    fireEvent.click(screen.getByRole('combobox', { name: /Categories/ }));
    fireEvent.click(screen.getByRole('option', { name: 'Seafood' }));
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: 'Fish' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open categories' }));
    expect(await screen.findByText(/at most 20 extra categories/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open categories' })).toBeTruthy();
  });

  it('removes one after the confirm and reads the list again', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { removed: true } });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: list([]) });
    mount(list());
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove this extra category?' });
    expect(within(dialog).getByText(/Bakery › Bread or the categories below it/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(call).toHaveBeenNthCalledWith(
      1,
      'DELETE',
      `catalog/admin/sellers/${SELLER}/category-exceptions/${E1}`,
      undefined,
      'csrf',
    );
    expect(await screen.findByText(/Bakery › Bread removed/)).toBeTruthy();
    expect(screen.getByText('No extra categories.')).toBeTruthy();
  });

  it('changes nothing when the two-step code is cancelled', async () => {
    call.mockResolvedValueOnce({ ok: false, failure: { status: 0, code: STEP_UP_CANCELLED } });
    mount(list());
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove this extra category?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Bakery › Bread')).toBeTruthy();
    expect(screen.queryByText(/could not be saved|not available/)).toBeNull();
  });
});
