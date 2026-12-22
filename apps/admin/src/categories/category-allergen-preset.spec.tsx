// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../api/client.ts';
import { EMPTY, addTo, chipsOf, groupState, movesOf, removeFrom } from './allergen-form-model.ts';
import { CategoryAllergenPresetSection } from './category-allergen-preset.tsx';
import type { AllergenPresetBody, DetailBody } from './types.ts';

// The allergen starting point of a food category as two rows of chips (design 4, sample 3): what is
// marked is shown, a searchable list adds more, an allergen sits in one row, Tree nuts is a
// shortcut that is never stored, a category follows its parent until it sets its own.

const call = vi.mocked(callApi);
const CATEGORY = '0190a000-0000-7000-8000-000000000002';
const PARENT = '0190a000-0000-7000-8000-000000000001';
const OFFERED = ['almond', 'cashew', 'walnut', 'milk', 'fish', 'soy'];
const GROUPS = { 'tree-nuts': ['almond', 'cashew', 'walnut'] };
const names = (id: string) => (id === PARENT ? 'Fish and seafood' : undefined);

const category = (status: 'active' | 'hidden' | 'archived' = 'active') =>
  ({ id: CATEGORY, status }) as DetailBody['category'];

const view = (over: Partial<AllergenPresetBody> = {}): AllergenPresetBody => ({
  categoryId: CATEGORY,
  offered: OFFERED,
  groups: GROUPS,
  own: { contains: [], mayContain: [] },
  effective: null,
  ...over,
});
const answer = (body: AllergenPresetBody): ApiResult<unknown> => ({ ok: true, status: 200, body });
const inherited = view({
  effective: { categoryId: PARENT, contains: ['fish'], mayContain: ['milk'], inherited: true },
});

function show(
  canEdit = true,
  status: 'active' | 'hidden' | 'archived' = 'active',
  onDirty = vi.fn(),
) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CategoryAllergenPresetSection
        category={category(status)}
        canEdit={canEdit}
        csrfToken="csrf"
        onDirty={onDirty}
        categoryName={names}
      />
    </NextIntlClientProvider>,
  );
}
const puts = () => call.mock.calls.filter(([method]) => method === 'PUT');

describe('allergen form model', () => {
  it('keeps one allergen in one row and the Market order', () => {
    const start = { contains: ['fish'], mayContain: ['milk'] };
    const next = addTo(start, 'may-contain', ['fish', 'almond'], OFFERED);
    expect(next).toEqual({
      contains: [],
      mayContain: ['almond', 'milk', 'fish'].sort(
        (a, b) => OFFERED.indexOf(a) - OFFERED.indexOf(b),
      ),
    });
    expect(movesOf(start, 'may-contain', ['fish', 'almond'])).toEqual([
      { code: 'fish', from: 'contains' },
      { code: 'almond', from: null },
    ]);
    expect(removeFrom(next, 'may-contain', ['milk']).mayContain).not.toContain('milk');
  });

  it('shows a whole group as one chip and a part of it as separate chips', () => {
    expect(chipsOf(['almond', 'cashew', 'walnut', 'milk'], GROUPS)).toEqual([
      { kind: 'group', group: 'tree-nuts', codes: GROUPS['tree-nuts'] },
      { kind: 'code', code: 'milk' },
    ]);
    expect(chipsOf(['almond', 'milk'], GROUPS)).toEqual([
      { kind: 'code', code: 'almond' },
      { kind: 'code', code: 'milk' },
    ]);
    expect(groupState(GROUPS['tree-nuts'], new Set(['almond']))).toBe('some');
    expect(groupState(GROUPS['tree-nuts'], new Set(GROUPS['tree-nuts']))).toBe('all');
    expect(groupState(GROUPS['tree-nuts'], new Set())).toBe('none');
    expect(addTo(EMPTY, 'contains', ['walnut', 'almond'], OFFERED).contains).toEqual([
      'almond',
      'walnut',
    ]);
  });
});

describe('CategoryAllergenPresetSection', () => {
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

  it('shows only what is marked, as two rows of chips, with no select per allergen', async () => {
    call.mockResolvedValueOnce(answer(view({ own: { contains: ['milk'], mayContain: ['fish'] } })));
    show();
    const contains = await screen.findByRole('list', { name: 'Contains' });
    expect(within(contains).getByText('Milk')).toBeTruthy();
    expect(
      within(screen.getByRole('list', { name: 'May contain' })).getByText('Fish'),
    ).toBeTruthy();
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    expect(screen.getByText(/not recorded/)).toBeTruthy();
    expect(call).toHaveBeenCalledWith(
      'GET',
      `catalog/admin/categories/${CATEGORY}/allergen-preset`,
    );
  });

  it('names the Remove button after the allergen and the row', async () => {
    call.mockResolvedValueOnce(answer(view({ own: { contains: ['fish'], mayContain: [] } })));
    show();
    expect(await screen.findByRole('button', { name: 'Remove Fish from Contains' })).toBeTruthy();
  });

  it('adds allergens from a searchable list, a group ticks every member, and saves each by its own code', async () => {
    call.mockResolvedValueOnce(answer(view({ own: { contains: ['milk'], mayContain: [] } })));
    const dirty = vi.fn();
    show(true, 'active', dirty);
    fireEvent.click(await screen.findByRole('button', { name: 'Add to "May contain"' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByRole('searchbox'), { target: { value: 'nut' } });
    expect(within(dialog).queryByLabelText('Soy')).toBeNull();
    fireEvent.click(within(dialog).getByLabelText('Tree nuts (all 3)'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    // Every nut was chosen: one chip, saved as three codes.
    const may = screen.getByRole('list', { name: 'May contain' });
    expect(within(may).getByText('Tree nuts (all 3)')).toBeTruthy();
    expect(dirty).toHaveBeenLastCalledWith(true);
    call.mockResolvedValueOnce(
      answer(view({ own: { contains: ['milk'], mayContain: ['almond', 'cashew', 'walnut'] } })),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toEqual([
      'PUT',
      `catalog/admin/categories/${CATEGORY}/allergen-preset`,
      { contains: ['milk'], mayContain: ['almond', 'cashew', 'walnut'] },
      'csrf',
    ]);
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false));
  });

  it('gives the group a half state when only some nuts are chosen, and each nut its own chip', async () => {
    call.mockResolvedValueOnce(answer(view({ own: { contains: ['milk'], mayContain: [] } })));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Add to "Contains"' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByLabelText('Almond'));
    expect(within(dialog).getByLabelText<HTMLInputElement>('Tree nuts (all 3)').indeterminate).toBe(
      true,
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(within(screen.getByRole('list', { name: 'Contains' })).getByText('Almond')).toBeTruthy();
  });

  it('warns in strong words when an allergen moves from Contains to May contain', async () => {
    call.mockResolvedValueOnce(answer(view({ own: { contains: ['fish'], mayContain: [] } })));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Add to "May contain"' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByLabelText('Fish'));
    expect(within(dialog).getByText('Weaker warning: moves from Contains: Fish')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(within(screen.getByRole('list', { name: 'Contains' })).queryByText('Fish')).toBeNull();
    expect(
      within(screen.getByRole('list', { name: 'May contain' })).getByText('Fish'),
    ).toBeTruthy();
  });

  it('shows the parent preset with its name, copies it on "Use own for this category" and saves the copy', async () => {
    call.mockResolvedValueOnce(answer(inherited));
    show();
    expect(await screen.findByText('Follows Fish and seafood')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Use own for this category' }));
    expect(screen.getByRole('button', { name: 'Remove Fish from Contains' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeTruthy();
    call.mockResolvedValueOnce(answer(view({ own: { contains: ['fish'], mayContain: ['milk'] } })));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]![2]).toEqual({ contains: ['fish'], mayContain: ['milk'] });
  });

  it('says what happens when the last chip goes: it follows the parent again', async () => {
    call.mockResolvedValueOnce(
      answer({ ...inherited, own: { contains: ['soy'], mayContain: [] } }),
    );
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Soy from Contains' }));
    expect(
      screen.getByText('No own preset. After you save, this category follows Fish and seafood.'),
    ).toBeTruthy();
    call.mockResolvedValueOnce(answer(inherited));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]![2]).toEqual({ contains: [], mayContain: [] });
  });

  it('applies "Use the parent\'s instead" on Save, and Discard puts the own preset back', async () => {
    call.mockResolvedValueOnce(
      answer({ ...inherited, own: { contains: ['soy'], mayContain: [] } }),
    );
    show();
    fireEvent.click(await screen.findByRole('button', { name: "Use the parent's instead" }));
    expect(puts()).toHaveLength(0);
    expect(screen.getByText('Follows Fish and seafood')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(within(screen.getByRole('list', { name: 'Contains' })).getByText('Soy')).toBeTruthy();
  });

  it('offers only one line and a button for a category that has no preset and no parent preset', async () => {
    call.mockResolvedValueOnce(answer(view()));
    show();
    expect(
      await screen.findByText('No allergen starting point applies to this category.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add allergens' }));
    expect(screen.getByRole('list', { name: 'Contains' })).toBeTruthy();
  });

  it('works with an older API answer that has no groups', async () => {
    const old = view({ own: { contains: ['milk'], mayContain: [] } });
    delete (old as { groups?: unknown }).groups;
    call.mockResolvedValueOnce(answer(old));
    show();
    expect(await screen.findByText('Milk')).toBeTruthy();
  });

  it('shows a failed read with a retry, never a half page', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { nonsense: true } });
    show();
    expect(await screen.findByText('The allergen preset could not be read.')).toBeTruthy();
    call.mockResolvedValueOnce(answer(view({ own: { contains: ['milk'], mayContain: [] } })));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Milk')).toBeTruthy();
  });

  it('turns the controls off for a reader and for an archived category', async () => {
    call.mockResolvedValueOnce(answer(view({ own: { contains: ['milk'], mayContain: [] } })));
    show(false);
    expect(await screen.findByText(/view the allergen preset but not change/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    cleanup();
    call.mockResolvedValueOnce(answer(view()));
    show(true, 'archived');
    expect(
      await screen.findByText('No allergen starting point applies to this category.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add allergens' })).toBeNull();
  });
});
