// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('./photo-prepare.ts', () => ({
  preparePhoto: vi.fn(() => Promise.resolve({ kind: 'ready', data: 'QUJD' })),
}));

import { callApi } from '../api/client.ts';
import { FoodFactsCard } from './food-facts-card.tsx';
import type { FormField } from './types.ts';

const words = (en: string) => ({ 'en-AU': en, ...(en === 'Milk' ? { fa: 'شیر' } : {}) });
const option = (code: string, en: string) => ({ code, labels: words(en) });
const ALLERGENS = [option('peanut', 'Peanut'), option('milk', 'Milk')];
const field = (code: string, dataType: string, en: string, options = ALLERGENS): FormField => ({
  code,
  dataType,
  localizable: false,
  required: false,
  isVariantOption: false,
  bounds: {},
  names: words(en),
  options: dataType === 'multi-select' ? options : [],
});
const FIELDS = [
  field('food-contains', 'multi-select', 'Contains'),
  field('food-may-contain', 'multi-select', 'May contain'),
  field('food-allergen-statement-complete', 'boolean', 'Allergen statement complete'),
  field('food-ingredients', 'long-text', 'Ingredients'),
];

const call = vi.mocked(callApi);
const off = { ok: false, failure: { status: 404, code: 'x' } } as const;
const READ = 'catalog/seller/food-facts/label-read';
const VERIFY = 'catalog/seller/products/p1/food-verification';

function answer(routes: Record<string, (method: string, body?: unknown) => unknown>) {
  call.mockImplementation(((method: string, path: string, body?: unknown) => {
    const route = routes[`${method} ${path}`];
    return Promise.resolve(route === undefined ? off : route(method, body));
  }) as never);
}

const onChange = vi.fn();
function ui(
  inputs: Record<string, unknown> = {},
  categoryIds: readonly string[] = [],
  locale = 'en-AU',
) {
  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      <FoodFactsCard
        productId="p1"
        fields={FIELDS}
        inputs={inputs as never}
        defaultLocale={locale}
        refused={[]}
        issues={[]}
        netQuantity={null}
        csrfToken="tok"
        categoryIds={categoryIds}
        categoryName={(id) => `Cat ${id}`}
        onChange={onChange}
      />
    </NextIntlClientProvider>
  );
}

function mount(inputs: Record<string, unknown> = {}, categoryIds: readonly string[] = []) {
  return render(ui(inputs, categoryIds));
}

beforeEach(() => {
  vi.clearAllMocks();
  call.mockResolvedValue(off);
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('Read from label photo', () => {
  it('is not offered while the API says it is off', async () => {
    answer({
      [`GET ${READ}`]: () => ({ ok: true, status: 200, body: { available: false, reason: 'off' } }),
    });
    mount();
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /Read from label photo/ })).toBeNull();
  });

  it('reads a photo, shows it, and puts the values on the form marked until changed', async () => {
    answer({
      [`GET ${READ}`]: () => ({ ok: true, status: 200, body: { available: true, reason: null } }),
      [`POST ${READ}`]: () => ({
        ok: true,
        status: 200,
        body: {
          contains: ['milk'],
          mayContain: [],
          ingredients: 'Milk',
          basis: null,
          nutrition: {},
          servingSize: null,
        },
      }),
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /Read from label photo/ }));
    const file = new File(['x'], 'label.jpg', { type: 'image/jpeg' });
    fireEvent.change(document.getElementById('food-label-photo')!, { target: { files: [file] } });
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('This is what was read from the photo.');
    expect(call).toHaveBeenCalledWith('POST', READ, { data: 'QUJD' }, 'tok');
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use these values' }));
    const codes = (onChange.mock.calls[0]![0] as { code: string }[]).map((c) => c.code);
    expect(codes).toEqual(['food-contains', 'food-may-contain', 'food-ingredients']);
    expect(codes).not.toContain('food-allergen-statement-complete');
    expect(screen.getAllByText('Read from label').length).toBeGreaterThan(0);
  });

  const readWith = async (body: object, inputs: Record<string, never> = {}) => {
    answer({
      [`GET ${READ}`]: () => ({ ok: true, status: 200, body: { available: true, reason: null } }),
      [`POST ${READ}`]: () => ({ ok: true, status: 200, body }),
    });
    mount(inputs);
    fireEvent.click(await screen.findByRole('button', { name: /Read from label photo/ }));
    fireEvent.change(document.getElementById('food-label-photo')!, {
      target: { files: [new File(['x'], 'l.jpg', { type: 'image/jpeg' })] },
    });
    return within(await screen.findByRole('dialog'));
  };
  const EMPTY = {
    contains: [],
    mayContain: [],
    ingredients: null,
    basis: null,
    nutrition: {},
    servingSize: null,
  };

  it('lists only what will be applied, never an allergen the form does not offer', async () => {
    mount();
    const dialog = await readWith({
      ...EMPTY,
      contains: ['milk', 'lupin'],
      mayContain: ['peanut'],
    });
    await dialog.findByText('This is what was read from the photo.');
    expect(dialog.getByText('Milk')).toBeTruthy();
    expect(dialog.queryByText(/lupin/i)).toBeNull();
  });

  it('says which allergens it replaces, and that it keeps them when none was read', async () => {
    let dialog = await readWith({ ...EMPTY, contains: ['milk'] }, {
      'food-may-contain': ['peanut'],
    } as never);
    await dialog.findByText(/These replace the allergens now on this form/);
    expect(dialog.getByText(/May contain Peanut/)).toBeTruthy();
    cleanup();
    dialog = await readWith({ ...EMPTY, ingredients: 'Salt' }, {
      'food-may-contain': ['peanut'],
    } as never);
    await dialog.findByText(/allergen marks on this form stay as they are/);
    fireEvent.click(dialog.getByRole('button', { name: 'Use these values' }));
    const codes = (onChange.mock.calls.at(-1)![0] as { code: string }[]).map((c) => c.code);
    expect(codes).toEqual(['food-ingredients']);
  });

  it('drops the mark of a value the seller changes afterwards', async () => {
    const dialog = await readWith({ ...EMPTY, ingredients: 'Salt' });
    fireEvent.click(await dialog.findByRole('button', { name: 'Use these values' }));
    expect(screen.getByText(/Read from the label photo/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Ingredients/), { target: { value: 'Salt, oil' } });
    expect(screen.queryByText(/Read from the label photo/)).toBeNull();
  });

  it('tells a photo with nothing to read in words and keeps the form untouched', async () => {
    answer({
      [`GET ${READ}`]: () => ({ ok: true, status: 200, body: { available: true, reason: null } }),
      [`POST ${READ}`]: () => ({
        ok: false,
        failure: { status: 422, code: 'food-label.nothing-read' },
      }),
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /Read from label photo/ }));
    fireEvent.change(document.getElementById('food-label-photo')!, {
      target: { files: [new File(['x'], 'l.jpg', { type: 'image/jpeg' })] },
    });
    await screen.findByText(/No food facts could be read/);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('Still correct?', () => {
  const view = (over: object = {}) => ({
    ok: true,
    status: 200,
    body: {
      factsHash: 'h1',
      verifiedAt: '2025-12-01T00:00:00Z',
      source: 'publish',
      dueAt: '2026-12-01T00:00:00Z',
      due: true,
      ...over,
    },
  });

  it('confirms the facts shown now with the hash it read', async () => {
    answer({
      [`GET ${VERIFY}`]: () => view(),
      [`POST ${VERIFY}/confirm`]: () => view({ verifiedAt: '2026-12-22T00:00:00Z', due: false }),
    });
    mount();
    await screen.findByText(/Yearly check/);
    fireEvent.click(screen.getByRole('button', { name: 'Still correct?' }));
    await waitFor(() => expect(screen.queryByText(/Yearly check/)).toBeNull());
    expect(call).toHaveBeenCalledWith('POST', `${VERIFY}/confirm`, { factsHash: 'h1' }, 'tok');
    expect(screen.getByText(/last confirmed on 22 Dec 2026/)).toBeTruthy();
  });

  it('reads again and says so when the facts changed since the page opened', async () => {
    let hash = 'h1';
    answer({
      [`GET ${VERIFY}`]: () => view({ factsHash: hash }),
      [`POST ${VERIFY}/confirm`]: () => {
        hash = 'h2';
        return { ok: false, failure: { status: 409, code: 'catalog.food-facts-changed' } };
      },
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Still correct?' }));
    await screen.findByText(/changed since this page opened/);
    fireEvent.click(screen.getByRole('button', { name: 'Still correct?' }));
    await waitFor(() =>
      expect(call).toHaveBeenLastCalledWith(
        'POST',
        `${VERIFY}/confirm`,
        { factsHash: 'h2' },
        'tok',
      ),
    );
  });

  it('keeps the line when the re-read after a 409 fails', async () => {
    let reads = 0;
    answer({
      [`GET ${VERIFY}`]: () =>
        ++reads === 1 ? view() : { ok: false, failure: { status: 503, code: 'x' } },
      [`POST ${VERIFY}/confirm`]: () => ({
        ok: false,
        failure: { status: 409, code: 'catalog.food-facts-changed' },
      }),
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Still correct?' }));
    await screen.findByText(/changed since this page opened/);
    expect(screen.getByRole('button', { name: 'Still correct?' })).toBeTruthy();
  });

  it('shows nothing for a product without published food facts', async () => {
    answer({});
    mount();
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Still correct?' })).toBeNull();
  });

  describe('category starting point', () => {
    const PRESETS = 'catalog/seller/food-facts/category-presets?categoryIds=c1';
    const body = (contains: string[], mayContain: string[]) => ({
      ok: true,
      status: 200,
      body: {
        presets: [{ categoryId: 'c1', sourceCategoryId: 'c0', contains, mayContain }],
      },
    });

    it('asks for the presets of the product categories and applies only the two allergen lists', async () => {
      answer({ [`GET ${PRESETS}`]: () => body(['milk'], ['peanut']) });
      const view = mount({}, ['c1']);
      await screen.findByText('Cat c1: Contains Milk. May contain Peanut.');
      fireEvent.click(screen.getByRole('button', { name: 'Use as starting point' }));
      expect(onChange).toHaveBeenCalledWith([
        { code: 'food-contains', value: ['milk'] },
        { code: 'food-may-contain', value: ['peanut'] },
      ]);
      // The note shows while the form holds what was applied, and goes once the seller edits.
      view.rerender(ui({ 'food-contains': ['milk'], 'food-may-contain': ['peanut'] }, ['c1']));
      expect(screen.getByText(/Category starting point applied/)).toBeTruthy();
      view.rerender(ui({ 'food-contains': ['milk'] }, ['c1']));
      expect(screen.queryByText(/Category starting point applied/)).toBeNull();
    });

    it('names the allergens in the language of the page, and in English without a name in it', async () => {
      answer({ [`GET ${PRESETS}`]: () => body(['milk'], ['peanut']) });
      render(ui({}, ['c1'], 'fa-AU'));
      await screen.findByText('Cat c1: Contains شیر. May contain Peanut.');
      expect(screen.getAllByText('شیر').length).toBeGreaterThan(0);
    });

    it('says it replaces the allergens already on the form', async () => {
      answer({ [`GET ${PRESETS}`]: () => body(['milk'], []) });
      mount({ 'food-contains': ['peanut'] }, ['c1']);
      fireEvent.click(await screen.findByRole('button', { name: 'Replace allergens' }));
      expect(screen.getByText('This replaces the allergens now on the form.')).toBeTruthy();
      expect(onChange).toHaveBeenCalledWith([
        { code: 'food-contains', value: ['milk'] },
        { code: 'food-may-contain', value: undefined },
      ]);
    });

    it('offers nothing for an allergen this form does not offer, or a failed read', async () => {
      answer({ [`GET ${PRESETS}`]: () => body(['gluten'], []) });
      mount({}, ['c1']);
      await waitFor(() => expect(call).toHaveBeenCalledWith('GET', PRESETS));
      expect(screen.queryByText('Category starting point')).toBeNull();
      cleanup();
      answer({});
      mount({}, ['c1']);
      await waitFor(() => expect(call).toHaveBeenCalled());
      expect(screen.queryByText('Category starting point')).toBeNull();
    });

    it('does not ask when the product has no category yet', async () => {
      answer({});
      mount({}, []);
      await waitFor(() => expect(call).toHaveBeenCalled());
      expect(call).not.toHaveBeenCalledWith('GET', expect.stringContaining('category-presets'));
    });
  });
});
