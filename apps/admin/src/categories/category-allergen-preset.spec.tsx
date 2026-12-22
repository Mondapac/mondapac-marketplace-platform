// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../api/client.ts';
import { CategoryAllergenPresetSection } from './category-allergen-preset.tsx';
import type { AllergenPresetBody, DetailBody } from './types.ts';

// The allergen starting point of a food category (diet and allergen plan, DA3 part 5b): read
// through the relay, marks set per allergen and saved as two lists, cleared, an inherited preset
// told apart, a reader and an archived category with the controls off.

const call = vi.mocked(callApi);
const CATEGORY = '0190a000-0000-7000-8000-000000000002';
const PARENT = '0190a000-0000-7000-8000-000000000001';

const category = (status: 'active' | 'hidden' | 'archived' = 'active') =>
  ({ id: CATEGORY, status }) as DetailBody['category'];

const view = (over: Partial<AllergenPresetBody> = {}): AllergenPresetBody => ({
  categoryId: CATEGORY,
  offered: ['milk', 'tree-nuts', 'soy'],
  own: { contains: [], mayContain: [] },
  effective: null,
  ...over,
});
const answer = (body: AllergenPresetBody): ApiResult<unknown> => ({
  ok: true,
  status: 200,
  body,
});

function show(canEdit = true, status: 'active' | 'hidden' | 'archived' = 'active') {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CategoryAllergenPresetSection
        category={category(status)}
        canEdit={canEdit}
        csrfToken="csrf"
      />
    </NextIntlClientProvider>,
  );
}

describe('CategoryAllergenPresetSection', () => {
  beforeEach(() => call.mockReset());
  afterEach(cleanup);

  it('reads the preset and shows each allergen as words', async () => {
    call.mockResolvedValueOnce(answer(view({ own: { contains: ['milk'], mayContain: [] } })));
    show();
    const milk = (await screen.findByLabelText('Milk')) as HTMLSelectElement;
    expect(milk.value).toBe('contains');
    expect(screen.getByLabelText('Tree nuts')).toBeTruthy();
    expect(call).toHaveBeenCalledWith(
      'GET',
      `catalog/admin/categories/${CATEGORY}/allergen-preset`,
    );
  });

  it('saves the marks as two lists in the Market order', async () => {
    call.mockResolvedValueOnce(answer(view()));
    show();
    const save = await screen.findByRole('button', { name: 'Save preset' });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Soy'), { target: { value: 'may-contain' } });
    fireEvent.change(screen.getByLabelText('Milk'), { target: { value: 'contains' } });
    call.mockResolvedValueOnce(
      answer(view({ own: { contains: ['milk'], mayContain: ['soy'] } })),
    );
    fireEvent.click(save);
    await waitFor(() =>
      expect(call).toHaveBeenLastCalledWith(
        'PUT',
        `catalog/admin/categories/${CATEGORY}/allergen-preset`,
        { contains: ['milk'], mayContain: ['soy'] },
        'csrf',
      ),
    );
    expect(await screen.findByText('Allergen preset saved.')).toBeTruthy();
  });

  it('clears the preset with two empty lists', async () => {
    call.mockResolvedValueOnce(answer(view({ own: { contains: ['milk'], mayContain: [] } })));
    show();
    const clear = await screen.findByRole('button', { name: 'Clear preset' });
    call.mockResolvedValueOnce(answer(view()));
    fireEvent.click(clear);
    await waitFor(() =>
      expect(call).toHaveBeenLastCalledWith(
        'PUT',
        `catalog/admin/categories/${CATEGORY}/allergen-preset`,
        { contains: [], mayContain: [] },
        'csrf',
      ),
    );
    expect(await screen.findByText('Allergen preset cleared.')).toBeTruthy();
  });

  it('tells an inherited preset from an own one', async () => {
    call.mockResolvedValueOnce(
      answer(
        view({
          effective: { categoryId: PARENT, contains: ['milk'], mayContain: [], inherited: true },
        }),
      ),
    );
    show();
    expect(await screen.findByText(/Products start from the preset of a parent/)).toBeTruthy();
    expect(screen.getByText(/Milk Contains; none May contain/)).toBeTruthy();
  });

  it('shows a failed read with a retry, never a half page', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { nonsense: true } });
    show();
    expect(await screen.findByText('The allergen preset could not be read.')).toBeTruthy();
    call.mockResolvedValueOnce(answer(view()));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByLabelText('Milk')).toBeTruthy();
  });

  it('turns the controls off for a reader and for an archived category', async () => {
    call.mockResolvedValueOnce(answer(view({ own: { contains: ['milk'], mayContain: [] } })));
    show(false);
    expect(await screen.findByText(/view the allergen preset but not change/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save preset' })).toBeNull();
    cleanup();
    call.mockResolvedValueOnce(answer(view()));
    show(true, 'archived');
    expect(await screen.findByText('No preset applies to this category.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save preset' })).toBeNull();
  });
});
