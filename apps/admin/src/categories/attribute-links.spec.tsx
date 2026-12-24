// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import { expectToast } from '../../test/toast-spy.ts';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import {
  AttributeLinksTab,
  linksErrorKey,
  shifted,
  type LinksBody,
} from './attribute-links-tab.tsx';
import { agree } from '../../test/confirm-question.ts';

const call = vi.mocked(callApi);
const CAT = '0190a000-0000-7000-8000-000000000001';

describe('link helpers', () => {
  it('moves entries one place and stops at the ends', () => {
    expect(shifted(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(shifted(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
    expect(shifted(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c']);
  });
  it('maps refusals to message keys', () => {
    expect(linksErrorKey('category-links.stale', 409)).toBe('stale');
    expect(linksErrorKey('category-links.feature-set-archived', 422)).toBe('feature-set');
    expect(linksErrorKey('category-links.filter-type', 422)).toBe('filter');
    expect(linksErrorKey('category-links.too-many-filters', 422)).toBe('too-many-filters');
    expect(linksErrorKey('x', 503)).toBe('unavailable');
  });
});

describe.each([
  { name: 'AU', locale: 'en-AU' },
  { name: 'ZZ', locale: 'ja-JP' },
])('attribute links tab in market $name', ({ locale }) => {
  const links = (over: Partial<LinksBody> = {}): LinksBody => ({
    own: { featureSetId: null, filters: [], version: 3 },
    effective: {
      featureSet: { id: 'fs1', code: 'pantry', fromCategoryId: 'parent', inherited: true },
      filters: [
        { code: 'colour', inherited: true, names: { [locale]: 'Colour' }, dataType: 'select' },
      ],
    },
    ...over,
  });
  const lists = {
    sets: { items: [{ id: 'fs2', code: 'dairy', status: 'active' }], truncated: false },
    attrs: {
      locales: { default: locale, supported: [locale] },
      items: [
        { code: 'size', names: { [locale]: 'Size' }, dataType: 'select' },
        { code: 'notes', names: {}, dataType: 'text' },
      ],
    },
  };

  beforeEach(() => {
    call.mockReset();
    call.mockImplementation((method, path) => {
      if (method === 'GET' && path.includes('attribute-links'))
        return Promise.resolve({ ok: true, status: 200, body: links() });
      if (method === 'GET' && path.includes('feature-sets'))
        return Promise.resolve({ ok: true, status: 200, body: lists.sets });
      if (method === 'GET') return Promise.resolve({ ok: true, status: 200, body: lists.attrs });
      return Promise.resolve({ ok: true, status: 200, body: {} });
    });
  });
  afterEach(cleanup);

  const show = (canEdit = true) =>
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <AttributeLinksTab categoryId={CAT} canEdit={canEdit} csrfToken="csrf" />
      </NextIntlClientProvider>,
    );

  it('shows the inherited attribute set and filters, read only without edit rights', async () => {
    show(false);
    expect(await screen.findByText('pantry')).toBeTruthy();
    expect(screen.getAllByText('Inherited').length).toBe(2);
    expect(screen.queryByRole('button', { name: 'Edit attribute links' })).toBeNull();
  });

  it('saves its own attribute set and a filter with the version read', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit attribute links' }));
    fireEvent.click(screen.getByLabelText('Use own attribute set'));
    fireEvent.change(await screen.findByLabelText('Attribute set', { selector: 'select' }), {
      target: { value: 'fs2' },
    });
    expect(screen.getByText('Products move at their next submit')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Inherit filters from the parent'));
    await waitFor(() => expect(screen.getByRole('option', { name: 'Size (size)' })).toBeTruthy());
    expect(screen.queryByRole('option', { name: /notes/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('Add a filter'), { target: { value: 'size' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add filter' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(call.mock.calls.some(([method]) => method === 'PUT')).toBe(true));
    const put = call.mock.calls.find(([method]) => method === 'PUT');
    expect(put?.[1]).toBe(`catalog/admin/categories/${CAT}/attribute-links`);
    expect(put?.[2]).toEqual({ version: 3, featureSetId: 'fs2', filters: ['size'] });
  });

  it('shows a filter as a row with arrow buttons and a menu, and removes it from the menu', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit attribute links' }));
    fireEvent.click(screen.getByLabelText('Inherit filters from the parent'));
    await waitFor(() => expect(screen.getByRole('option', { name: 'Size (size)' })).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Add a filter'), { target: { value: 'size' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add filter' }));
    const up = screen.getByRole('button', { name: 'Move size up' });
    expect(up.getAttribute('aria-disabled')).toBe('true');
    expect(up.getAttribute('title')).toBe('Already first');
    expect(screen.queryByRole('button', { name: 'Remove size' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for size' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove filter' }));
    await agree();
    expect(screen.queryByRole('button', { name: 'Move size up' })).toBeNull();
  });

  describe('review note', () => {
    const serveReview = (review: LinksBody['review'], put: unknown = {}) => {
      call.mockImplementation((method, path) => {
        if (method === 'GET' && path.includes('attribute-links'))
          return Promise.resolve({ ok: true, status: 200, body: links({ review }) });
        if (method === 'GET' && path.includes('feature-sets'))
          return Promise.resolve({ ok: true, status: 200, body: lists.sets });
        if (method === 'GET') return Promise.resolve({ ok: true, status: 200, body: lists.attrs });
        return Promise.resolve(put as never);
      });
    };
    const edit = async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Edit attribute links' }));
      fireEvent.click(screen.getByLabelText('Use own attribute set'));
      fireEvent.change(await screen.findByLabelText('Attribute set', { selector: 'select' }), {
        target: { value: 'fs2' },
      });
    };
    const puts = () => call.mock.calls.filter(([method]) => method === 'PUT');

    it('shows no note field and sends none when the save is not reviewed', async () => {
      serveReview({ reviewed: false, risk: 'low' }, { ok: true, status: 200, body: {} });
      show();
      await edit();
      expect(screen.queryByLabelText('Note for reviewers')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(puts()).toHaveLength(1));
      expect('note' in (puts()[0]![2] as object)).toBe(false);
    });

    it('requires a trimmed note when reviewed, and says the change was sent for review', async () => {
      serveReview(
        { reviewed: true, risk: 'medium' },
        { ok: true, status: 200, body: { request: { id: 'r1', number: 52 } } },
      );
      show();
      await edit();
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      expect(puts()).toHaveLength(0);
      fireEvent.change(screen.getByLabelText('Note for reviewers'), {
        target: { value: '  Colour first  ' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(puts()).toHaveLength(1));
      expect(puts()[0]![2]).toMatchObject({ note: 'Colour first' });
      await expectToast('Sent for review (SR-52)', 'info');
    });

    it('shows a 400 on note on the note field', async () => {
      serveReview(
        { reviewed: true, risk: 'medium' },
        {
          ok: false,
          failure: {
            status: 400,
            code: 'validation.failed',
            details: { fields: [{ path: 'note', code: 'required' }] },
          },
        },
      );
      show();
      await edit();
      fireEvent.change(screen.getByLabelText('Note for reviewers'), { target: { value: 'Why' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      expect(await screen.findByText(/The note was refused/)).toBeTruthy();
    });
  });

  it('reads the attribute list in pages the API accepts', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit attribute links' }));
    await waitFor(() =>
      expect(call.mock.calls.some(([, path]) => path.startsWith('catalog/admin/attributes?'))).toBe(
        true,
      ),
    );
    const path = call.mock.calls
      .map(([, p]) => p)
      .find((p) => p.startsWith('catalog/admin/attributes?'));
    const query = new URLSearchParams(path?.split('?')[1]);
    expect(query.get('status')).toBe('active');
    expect(Number(query.get('limit'))).toBeLessThanOrEqual(50);
  });

  it('says so when the attributes cannot be loaded', async () => {
    call.mockImplementation((method, path) =>
      Promise.resolve(
        method === 'GET' && path.startsWith('catalog/admin/attributes?')
          ? { ok: false, failure: { status: 400, code: 'validation.failed' } }
          : method === 'GET' && path.includes('attribute-links')
            ? { ok: true, status: 200, body: links() }
            : { ok: true, status: 200, body: lists.sets },
      ),
    );
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit attribute links' }));
    expect(await screen.findByText(/We could not load the attributes to choose from/)).toBeTruthy();
  });

  it('shows the save bar only with a change, and Discard puts the saved links back', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit attribute links' }));
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    fireEvent.click(screen.getByLabelText('Use own attribute set'));
    fireEvent.change(await screen.findByLabelText('Attribute set', { selector: 'select' }), {
      target: { value: 'fs2' },
    });
    const bar = screen.getByRole('region', { name: 'Unsaved changes' });
    expect(within(bar).getByText(/1 unsaved change/)).toBeTruthy();
    fireEvent.click(within(bar).getByRole('button', { name: 'Discard' }));
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    expect(screen.queryByLabelText('Attribute set', { selector: 'select' })).toBeNull();
  });

  it('shows a stale save as a message', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit attribute links' }));
    call.mockImplementation((method) =>
      Promise.resolve(
        method === 'PUT'
          ? { ok: false, failure: { status: 409, code: 'category-links.stale' } }
          : { ok: true, status: 200, body: lists.sets },
      ),
    );
    fireEvent.click(screen.getByLabelText('Inherit filters from the parent'));
    fireEvent.change(await screen.findByLabelText('Add a filter'), { target: { value: 'size' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add filter' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/Someone else changed these links/)).toBeTruthy();
  });
});
