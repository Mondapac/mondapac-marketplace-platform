// @vitest-environment jsdom
import { cleanup, fireEvent, within, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { FeatureSetEditor } from './feature-set-editor.tsx';
import type { AttributePage, FeatureSetDetail, MarketLocales } from './types.ts';
import { agree } from '../../test/confirm-question.ts';

const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-000000000001';

const MARKETS: readonly { readonly name: string; readonly locales: MarketLocales }[] = [
  { name: 'AU', locales: { default: 'en-AU', supported: ['en-AU'] } },
  { name: 'ZZ', locales: { default: 'ja-JP', supported: ['ja-JP', 'fa-IR'] } },
];

describe.each(MARKETS)('attribute set editor in market $name', ({ locales }) => {
  const entry = (code: string, level: 'required' | 'optional', material = false) => ({
    code,
    required: level === 'required',
    level,
    isVariantOption: false,
    attributeId: null,
    names: { [locales.default]: code.toUpperCase() },
    dataType: 'text' as const,
    status: 'active',
    material,
  });
  const detail: FeatureSetDetail = {
    id: ID,
    code: 'pantry',
    status: 'active',
    revisionNo: 2,
    version: 5,
    names: { [locales.default]: 'Pantry' },
    createdAt: '2026-11-01T00:00:00Z',
    productCount: 3,
    locales,
    groups: [
      {
        groupCode: 'core',
        names: { [locales.default]: 'Core' },
        attributes: [entry('brand', 'required'), entry('country-of-origin', 'optional')],
      },
      {
        groupCode: 'storage',
        names: { [locales.default]: 'Storage' },
        attributes: [entry('seal', 'required', true), entry('shelf', 'optional')],
      },
    ],
  };
  const candidates = {
    items: [
      {
        id: 'a1',
        code: 'brand',
        names: {},
        dataType: 'text',
        isVariantOption: false,
        material: false,
      },
      {
        id: 'a2',
        code: 'size',
        names: { [locales.default]: 'Size' },
        dataType: 'text',
        isVariantOption: false,
        material: false,
      },
    ],
  } as unknown as AttributePage;
  const onSaved = vi.fn();

  beforeEach(() => {
    // jsdom has no matchMedia: the select and the row read it to tell a phone from a desktop.
    window.matchMedia = (query: string) =>
      ({
        matches: false,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList;
    call.mockReset();
    onSaved.mockReset();
    call.mockImplementation((method) =>
      Promise.resolve(
        method === 'GET'
          ? { ok: true, status: 200, body: candidates }
          : { ok: true, status: 200, body: {} },
      ),
    );
  });
  afterEach(cleanup);

  const pickRequired = (code: string) =>
    fireEvent.click(
      within(screen.getByRole('radiogroup', { name: `Requirement for ${code}` })).getByRole(
        'radio',
        { name: 'Required' },
      ),
    );
  const show = () =>
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <FeatureSetEditor detail={detail} csrfToken="csrf" onSaved={onSaved} />
      </NextIntlClientProvider>,
    );

  it('offers a drag handle on movable rows and groups, never in the core group', () => {
    show();
    expect(screen.getByRole('button', { name: 'Drag shelf to move it' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Drag seal to move it' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Drag (brand|country-of-origin)/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Drag group Storage to move it' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Drag group Core/ })).toBeNull();
    // The arrows and the menu stay as the other way to move a row.
    expect(screen.getByRole('button', { name: 'Move shelf up' })).toBeTruthy();
  });

  it('saves a changed level with the version read', async () => {
    show();
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    pickRequired('shelf');
    expect(screen.getByText('Sellers will be asked for more')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const put = call.mock.calls.find(([method]) => method === 'PUT');
    expect(put?.[1]).toBe(`catalog/admin/feature-sets/${ID}`);
    expect(put?.[2]).toMatchObject({
      version: 5,
      groups: [
        {
          groupCode: 'core',
          attributes: [
            { code: 'brand', level: 'required' },
            { code: 'country-of-origin', level: 'optional' },
          ],
        },
        {
          groupCode: 'storage',
          attributes: [
            { code: 'seal', level: 'required' },
            { code: 'shelf', level: 'required' },
          ],
        },
      ],
    });
  });

  it('previews the seller form with the unsaved level, and saves nothing', async () => {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
    show();
    pickRequired('shelf');
    fireEvent.click(screen.getByRole('button', { name: 'Preview seller form' }));
    expect(await screen.findByRole('dialog', { name: 'Seller form preview' })).toBeTruthy();
    expect(screen.getByLabelText('SHELF *')).toBeTruthy();
    expect(call.mock.calls.some(([method]) => method === 'PUT')).toBe(false);
  });

  it('reads the attribute list in pages the API accepts', async () => {
    show();
    await waitFor(() =>
      expect(call.mock.calls.some(([, path]) => path.startsWith('catalog/admin/attributes?'))).toBe(
        true,
      ),
    );
    const path = call.mock.calls
      .map(([, p]) => p)
      .find((p) => p.startsWith('catalog/admin/attributes?'));
    expect(Number(new URLSearchParams(path?.split('?')[1]).get('limit'))).toBeLessThanOrEqual(50);
  });

  it('adds an attribute the set does not hold yet, as Optional, and marks the ones it holds', async () => {
    show();
    const box = await screen.findByRole('combobox', { name: 'Add attribute to storage' });
    fireEvent.click(box);
    await waitFor(() => expect(screen.getByRole('option', { name: /Size/ })).toBeTruthy());
    expect(screen.getByRole('option', { name: /brand.*In Core/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('option', { name: /Size/ }));
    const group = screen.getByRole('radiogroup', { name: 'Requirement for size' });
    expect(
      within(group).getByRole('radio', { name: 'Optional' }).getAttribute('aria-checked'),
    ).toBe('true');
  });

  it('moves a row with the arrows, keeps focus on the button and says where it went', () => {
    show();
    const storage = () => within(screen.getByRole('region', { name: 'Group: storage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move seal down' }));
    const rows = storage().getAllByRole('listitem');
    expect(rows[0]?.getAttribute('data-row')).toBe('shelf');
    expect(rows[1]?.getAttribute('data-row')).toBe('seal');
    expect(screen.getByText('SEAL moved to place 2 of 2')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move seal down' }));
    // The last row cannot go further: the button stays but says why and does nothing.
    const last = screen.getByRole('button', { name: 'Move seal down' });
    expect(last.getAttribute('aria-disabled')).toBe('true');
    expect(last.getAttribute('title')).toBe('Already last');
    fireEvent.click(last);
    expect(storage().getAllByRole('listitem')[1]?.getAttribute('data-row')).toBe('seal');
  });

  it('on a phone shows the requirement as a chip and opens the actions in a sheet', () => {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    show();
    expect(screen.queryByRole('radiogroup', { name: 'Requirement for shelf' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Move shelf up' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for shelf' }));
    const sheet = screen.getByRole('radiogroup', { name: 'Requirement for shelf' });
    fireEvent.click(within(sheet).getByRole('radio', { name: 'Required' }));
    expect(screen.getByText('Sellers will be asked for more')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Move to top' }));
    expect(
      within(screen.getByRole('region', { name: 'Group: storage' }))
        .getAllByRole('listitem')[0]
        ?.getAttribute('data-row'),
    ).toBe('shelf');
  });

  it('moves a row to the top from its menu', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for shelf' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to top' }));
    expect(
      within(screen.getByRole('region', { name: 'Group: storage' }))
        .getAllByRole('listitem')[0]
        ?.getAttribute('data-row'),
    ).toBe('shelf');
  });

  it('shows the save bar only with a change, and Discard puts the saved set back', () => {
    show();
    pickRequired('shelf');
    const bar = screen.getByRole('region', { name: 'Unsaved changes' });
    fireEvent.click(within(bar).getByRole('button', { name: 'Discard' }));
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    expect(
      within(screen.getByRole('radiogroup', { name: 'Requirement for shelf' }))
        .getByRole('radio', { name: 'Required' })
        .getAttribute('aria-checked'),
    ).toBe('false');
  });

  it('will not save while a Material attribute is taken out', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for seal' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from set' }));
    await agree();
    expect(screen.getByText('Material attribute removed')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save changes' }).disabled).toBe(
      true,
    );
  });

  it('keeps the core group fixed, with the brand always Required, and adds a new group', () => {
    show();
    expect(screen.getByText('Core group (fixed)')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Actions for group core' })).toBeNull();
    // Core members stay where they are: no arrows, no add, no way out; only the origin's level is free.
    expect(screen.queryByRole('button', { name: 'Move brand down' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Actions for brand' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Add attribute to core' })).toBeNull();
    const brand = screen.getByRole('radiogroup', { name: 'Requirement for brand' });
    expect(brand.getAttribute('title')).toBe('Always required');
    // The reason is also on the page as text, not only in a tooltip.
    expect(screen.getByText('Always required')).toBeTruthy();
    expect(within(brand).getByRole<HTMLButtonElement>('radio', { name: 'Optional' }).disabled).toBe(
      true,
    );
    const origin = screen.getByRole('radiogroup', { name: 'Requirement for country-of-origin' });
    expect(
      within(origin).getByRole<HTMLButtonElement>('radio', { name: 'Optional' }).disabled,
    ).toBe(false);
    // The origin's level can change.
    fireEvent.click(within(origin).getByRole('radio', { name: 'Recommended' }));
    expect(
      within(origin).getByRole('radio', { name: 'Recommended' }).getAttribute('aria-checked'),
    ).toBe('true');
    // Another group's row cannot be moved into Core.
    fireEvent.click(screen.getByRole('button', { name: 'Actions for shelf' }));
    expect(screen.queryByRole('menuitem', { name: /Move to group Core/ })).toBeNull();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.change(screen.getByLabelText(/^New group name/), { target: { value: 'Care' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add group' }));
    fireEvent.click(screen.getByRole('button', { name: 'Actions for group care' }));
    expect(screen.getByRole('menuitem', { name: 'Remove group' })).toBeTruthy();
  });

  it('adds the group on Enter in the new group field and does not save the set', () => {
    show();
    pickRequired('shelf');
    const input = screen.getByLabelText(/^New group name/);
    fireEvent.change(input, { target: { value: 'Care' } });
    // fireEvent returns false when the handler prevented the default (the form submit).
    expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false);
    expect(screen.getByRole('button', { name: 'Actions for group care' })).toBeTruthy();
    expect(call.mock.calls.some(([method]) => method === 'PUT')).toBe(false);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('shows a stale save as a message and keeps the edit', async () => {
    call.mockImplementation((method) =>
      Promise.resolve(
        method === 'GET'
          ? { ok: true, status: 200, body: candidates }
          : { ok: false, failure: { status: 409, code: 'feature-set.stale' } },
      ),
    );
    show();
    pickRequired('shelf');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/Someone else changed this attribute set/)).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('shows a missing default-language name before saving', () => {
    show();
    fireEvent.change(screen.getByLabelText(/^Name in/), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByText(/Add a name in the Market's default language/)).toBeTruthy();
    expect(call.mock.calls.some(([method]) => method === 'PUT')).toBe(false);
  });
});
