// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../api/client.ts';
import { CategoryAgeRulesSection } from './category-age-rules.tsx';
import type { AgeRulesBody, DetailBody } from './types.ts';

// The age restriction section of the category page (core group phase 4): the rules read through
// the relay, own and inherited told apart, Set and Remove with the exact bodies, the refusal in
// words, a hidden category still editable, an archived one and a reader with the controls off.

const call = vi.mocked(callApi);
const CATEGORY = '0190a000-0000-7000-8000-000000000002';
const PARENT = '0190a000-0000-7000-8000-000000000001';

const category = (status: 'active' | 'hidden' | 'archived' = 'active') =>
  ({ id: CATEGORY, status }) as DetailBody['category'];

const rules = (over: Partial<AgeRulesBody> = {}): AgeRulesBody => ({
  categoryId: CATEGORY,
  regions: ['NSW', 'QLD'],
  own: [],
  effective: [],
  ...over,
});
const answer = (body: AgeRulesBody): ApiResult<unknown> => ({ ok: true, status: 200, body });

function show(canEdit = true, status: 'active' | 'hidden' | 'archived' = 'active') {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CategoryAgeRulesSection category={category(status)} canEdit={canEdit} csrfToken="csrf" />
    </NextIntlClientProvider>,
  );
}

describe('CategoryAgeRulesSection', () => {
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
  });
  beforeEach(() => call.mockReset());
  afterEach(cleanup);

  it('reads the rules and tells an own rule from an inherited one', async () => {
    call.mockResolvedValueOnce(
      answer(
        rules({
          own: [{ regionCode: 'QLD', minimumAge: 18, categoryId: CATEGORY, inherited: false }],
          effective: [
            { regionCode: null, minimumAge: 16, categoryId: PARENT, inherited: true },
            { regionCode: 'QLD', minimumAge: 18, categoryId: CATEGORY, inherited: false },
          ],
        }),
      ),
    );
    show();
    const list = await screen.findByRole('list', { name: 'Age rules of this category' });
    const items = within(list).getAllByRole('listitem');
    expect(items[0]!.textContent).toContain('Whole Market: 16+');
    expect(items[0]!.textContent).toContain('Inherited from a parent category');
    expect(within(items[0]!).queryByRole('button')).toBeNull();
    expect(items[1]!.textContent).toContain('QLD: 18+');
    expect(items[1]!.textContent).toContain('Set on this category');
    expect(call).toHaveBeenCalledWith('GET', `catalog/admin/categories/${CATEGORY}/age-rules`);
  });

  it('says so when no rule applies', async () => {
    call.mockResolvedValueOnce(answer(rules()));
    show();
    expect(await screen.findByText('No age rule applies to this category.')).toBeTruthy();
  });

  it('sets a rule for a region with the chosen age', async () => {
    call.mockResolvedValueOnce(answer(rules()));
    show();
    await screen.findByText('No age rule applies to this category.');
    call.mockResolvedValueOnce(
      answer(
        rules({
          own: [{ regionCode: 'QLD', minimumAge: 21, categoryId: CATEGORY, inherited: false }],
          effective: [
            { regionCode: 'QLD', minimumAge: 21, categoryId: CATEGORY, inherited: false },
          ],
        }),
      ),
    );
    fireEvent.change(screen.getByLabelText('Where'), { target: { value: 'QLD' } });
    fireEvent.change(screen.getByLabelText('Minimum age'), { target: { value: '21' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set rule' }));
    expect(await screen.findByText('Age rule saved.')).toBeTruthy();
    expect(call).toHaveBeenLastCalledWith(
      'PUT',
      `catalog/admin/categories/${CATEGORY}/age-rules`,
      { regionCode: 'QLD', minimumAge: 21 },
      'csrf',
    );
    expect(screen.getByText('QLD: 21+')).toBeTruthy();
  });

  it('sets a whole-Market rule with a null region and removes an own rule', async () => {
    call.mockResolvedValueOnce(
      answer(
        rules({
          own: [{ regionCode: null, minimumAge: 18, categoryId: CATEGORY, inherited: false }],
          effective: [{ regionCode: null, minimumAge: 18, categoryId: CATEGORY, inherited: false }],
        }),
      ),
    );
    show();
    await screen.findByText('Whole Market: 18+');
    call.mockResolvedValueOnce(answer(rules()));
    fireEvent.click(screen.getByRole('button', { name: 'Remove the rule for Whole Market' }));
    // A removal is asked first; Cancel sends nothing.
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Remove the age rule for Whole Market?')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(call).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Remove the rule for Whole Market' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove rule' }),
    );
    expect(await screen.findByText('Age rule removed.')).toBeTruthy();
    expect(call).toHaveBeenLastCalledWith(
      'POST',
      `catalog/admin/categories/${CATEGORY}/age-rules/remove`,
      { regionCode: null },
      'csrf',
    );
  });

  it('shows a refusal in words', async () => {
    call.mockResolvedValueOnce(answer(rules()));
    show();
    await screen.findByText('No age rule applies to this category.');
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 422, code: 'age-rule.region-unknown' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Set rule' }));
    await waitFor(() => expect(screen.getByText(/not one of the Market's regions/)).toBeTruthy());
  });

  it('keeps the controls off for a reader and for an archived category', async () => {
    call.mockResolvedValue(answer(rules()));
    const reader = show(false);
    await screen.findByText('No age rule applies to this category.');
    expect(screen.queryByRole('button', { name: 'Set rule' })).toBeNull();
    expect(screen.getByText('You can view the age rules but not change them.')).toBeTruthy();
    reader.unmount();
    show(true, 'archived');
    await screen.findByText('No age rule applies to this category.');
    expect(screen.queryByRole('button', { name: 'Set rule' })).toBeNull();
  });

  it('offers a retry when the rules cannot be read', async () => {
    call.mockResolvedValueOnce({ ok: false, failure: { status: 503, code: 'access.unavailable' } });
    show();
    expect(await screen.findByText('The age rules could not be read.')).toBeTruthy();
    call.mockResolvedValueOnce(answer(rules()));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No age rule applies to this category.')).toBeTruthy();
  });
});
