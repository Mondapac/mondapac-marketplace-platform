// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { SiteSearchPanel } from './site-search-panel.tsx';
import {
  categoryPaths,
  keyOf,
  searchSettingsAnswerOf,
  wordOf,
  type PopularEntry,
  type SearchSettingsAnswer,
} from './types.ts';
import { agree } from '../../test/confirm-question.ts';

const call = vi.mocked(callApi);
const FOOD = '01990000-0000-7000-8000-0000000000c1';
const BAKERY = '01990000-0000-7000-8000-0000000000c2';
const SEASONAL = '01990000-0000-7000-8000-0000000000c3';
const GONE = '01990000-0000-7000-8000-0000000000c9';
const word = (text: string): PopularEntry => ({ kind: 'word', text });
const category = (id: string): PopularEntry => ({ kind: 'category', id });
const TREE = [
  { id: FOOD, parentId: null, name: 'Fresh food', inMenu: true },
  { id: BAKERY, parentId: FOOD, name: 'Bakery', inMenu: true },
  { id: SEASONAL, parentId: null, name: 'Seasonal', inMenu: false },
];
const body = (popular: readonly PopularEntry[], version = 3, over: object = {}) => ({
  version,
  changedAt: '2026-12-23T02:00:00Z',
  document: { popular },
  blockedFields: [],
  categories: TREE,
  limits: { popular: 12, wordMin: 2, wordMax: 40 },
  ...over,
});
const answer = (...args: Parameters<typeof body>): SearchSettingsAnswer =>
  searchSettingsAnswerOf(body(...args))!;
const LIST = [word('lamb'), category(BAKERY), category(SEASONAL)];

const mount = (initial = answer(LIST), canManage = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SiteSearchPanel initial={initial} canManage={canManage} csrfToken="csrf" />
    </NextIntlClientProvider>,
  );
const rows = () => [...document.querySelectorAll('ol > li')].map((row) => row.textContent);
const box = () => screen.getByLabelText<HTMLInputElement>('Add a word');
const add = (text: string) => {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.keyDown(box(), { key: 'Enter' });
};
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
const sent = () => call.mock.calls.filter(([method]) => method === 'PUT').map((args) => args[2]);

beforeEach(() => {
  vi.resetAllMocks();
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

describe('site search answers', () => {
  it('reads the document, the tree and which words are blocked', () => {
    const read = answer([word('lamb'), word('bad')], 2, {
      blockedFields: ['popular[1].text'],
    });
    expect(read).toMatchObject({ version: 2, popular: [word('lamb'), word('bad')] });
    expect(read.blockedPlaces).toEqual([2]);
    expect(categoryPaths(read.categories!).get(BAKERY)).toEqual(['Fresh food', 'Bakery']);
  });

  it('is no answer when an entry cannot be read, so a save never drops it', () => {
    expect(searchSettingsAnswerOf(null)).toBeNull();
    expect(searchSettingsAnswerOf({ version: 1, document: {} })).toBeNull();
    expect(searchSettingsAnswerOf(body([{ kind: 'link' } as unknown as PopularEntry]))).toBeNull();
  });

  it('checks a word the way the API does', () => {
    const list = [word('Lamb')];
    expect(wordOf('  basmati   rice ', list)).toEqual({ word: 'basmati rice' });
    expect(wordOf('گوشت', list)).toEqual({ word: 'گوشت' });
    expect(wordOf('نان\u200cها', list)).toEqual({ word: 'نان\u200cها' });
    expect(wordOf('۲۴\u200cساعته', list)).toEqual({ word: '۲۴\u200cساعته' });
    for (const [typed, problem] of [
      [' ', 'required'],
      ['a', 'short'],
      ['x'.repeat(41), 'long'],
      ['<b>', 'characters'],
      ['--', 'characters'],
      ['LAMB', 'duplicate'],
      ['la\u200emb', 'characters'],
      ['\u200cنان', 'characters'],
    ] as const) {
      expect(wordOf(typed, list), typed).toMatchObject({ problem });
    }
    const full = Array.from({ length: 12 }, (_, n) => word(`word ${n}`));
    expect(wordOf('one more', full)).toMatchObject({ problem: 'full' });
    expect(keyOf(word('a "b", c'))).toBe('word:a%20%22b%22%2C%20c');
    // With and without its half-space, one word: the API refuses the second as a duplicate.
    expect(wordOf('میخواهم', [word('می\u200cخواهم')])).toMatchObject({ problem: 'duplicate' });
  });
});

describe('SiteSearchPanel', () => {
  it('shows words and categories in one order and tags a category buyers do not see', () => {
    mount(answer([...LIST, category(GONE)]));
    expect(screen.getByRole('heading', { level: 1, name: 'Site search' })).toBeTruthy();
    expect(screen.getByText('4 of 12 · Drag to reorder')).toBeTruthy();
    const [first, second, third, fourth] = rows();
    expect(first).toContain('lamb');
    expect(second).toContain('Category: Fresh food › Bakery');
    expect(second).not.toContain('Hidden on site');
    expect(third).toContain('Hidden on site');
    expect(fourth).toMatch(/Unknown category .*Hidden on site/);
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });

  it('does not call a category hidden when the categories could not be read', () => {
    mount(answer(LIST, 3, { categories: null }));
    expect(screen.queryByText('Hidden on site')).toBeNull();
  });

  it('adds a word with Enter, moves it, and saves the whole list with its version', async () => {
    const next = [word('lamb'), category(BAKERY), word('dates'), category(SEASONAL)];
    call.mockResolvedValueOnce({ ok: true, status: 200, body: body(next, 4) });
    mount();
    add(' dates ');
    expect(box().value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Move dates up' }));
    expect(call).not.toHaveBeenCalled();
    save();
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'PUT',
        'storefront/admin/search-settings',
        { expectedVersion: 3, document: { popular: next } },
        'csrf',
      ),
    );
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull(),
    );
  });

  it('says under the field that a word is already in the list', () => {
    mount();
    add('Lamb');
    expect(screen.getByText('“lamb” is already in the list.')).toBeTruthy();
    expect(box().getAttribute('aria-invalid')).toBe('true');
    expect(rows()).toHaveLength(3);
    fireEvent.change(box(), { target: { value: 'Lamb c' } });
    expect(screen.queryByText('“lamb” is already in the list.')).toBeNull();
  });

  it('saves a word still in the box too, and does not save when it cannot be added', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: body([category(BAKERY), category(SEASONAL), word('dates')], 4),
    });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Remove lamb' }));
    await agree();
    fireEvent.change(box(), { target: { value: 'x' } });
    save();
    expect(screen.getByText('Use at least 2 characters.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(box(), { target: { value: 'dates' } });
    save();
    await waitFor(() =>
      expect(sent()).toEqual([
        {
          expectedVersion: 3,
          document: { popular: [category(BAKERY), category(SEASONAL), word('dates')] },
        },
      ]),
    );
  });

  it('adds and removes categories from the search list, keeping the words', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: body([], 4) });
    mount();
    fireEvent.click(screen.getByRole('combobox', { name: 'Add categories' }));
    fireEvent.click(screen.getByRole('option', { name: /^Fresh food/ }));
    fireEvent.click(screen.getByRole('option', { name: /Seasonal/ }));
    save();
    await waitFor(() =>
      expect(sent()).toEqual([
        {
          expectedVersion: 3,
          document: { popular: [word('lamb'), category(BAKERY), category(FOOD)] },
        },
      ]),
    );
  });

  it('takes no more than 12 entries', async () => {
    mount(answer(Array.from({ length: 12 }, (_, n) => word(`word ${n}`))));
    expect(box().disabled).toBe(true);
    expect(screen.getByText('The list is full (12). Remove one to add another.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove word 3' }));
    await agree();
    expect(box().disabled).toBe(false);
  });

  it('keeps the list after a conflict and sends the newest version next', async () => {
    const mine = [...LIST, word('dates')];
    call
      .mockResolvedValueOnce({
        ok: false,
        failure: { status: 409, code: 'storefront.conflict' },
      } as never)
      .mockResolvedValueOnce({ ok: true, status: 200, body: body([word('beef')], 5) })
      .mockResolvedValueOnce({ ok: true, status: 200, body: body(mine, 6) });
    mount();
    add('dates');
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(rows()).toHaveLength(4));
    save();
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]).toEqual({ expectedVersion: 5, document: { popular: mine } });
  });

  it('warns of a blocked word by its place, and shows a refusal', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 503, code: 'access.unavailable' },
    } as never);
    mount(answer(LIST, 3, { blockedFields: ['popular[0].text'] }));
    expect(screen.getByText('Popular searches, number 1')).toBeTruthy();
    add('dates');
    save();
    expect(
      await screen.findByText("The service isn't available right now. Try again."),
    ).toBeTruthy();
    expect(rows()).toHaveLength(4);
  });

  it('is read-only without the manage key', () => {
    mount(answer(LIST), false);
    expect(screen.getByText('You can view these settings but not change them.')).toBeTruthy();
    expect(screen.queryByLabelText('Add a word')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Drag/ })).toBeNull();
    for (const button of screen.getAllByRole<HTMLButtonElement>('button', { name: /^Remove/ }))
      expect(button.disabled).toBe(true);
  });
});
