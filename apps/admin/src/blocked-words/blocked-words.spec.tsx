// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/settings/blocked-words',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { BlockedWordsView } from './blocked-words-view.tsx';
import { CategoriesDialog } from './categories-dialog.tsx';
import { problemOf } from './problem.ts';
import { ImportDialog, MoveDialog, RemoveDialog, TestDialog, typedWords } from './word-dialogs.tsx';
import {
  CONTENT_MANAGE_PERMISSION,
  CONTENT_VIEW_PERMISSION,
  categoryLabel,
  languageOf,
  type BlockedWordCategory,
  type BlockedWordRow,
} from './types.ts';

const call = vi.mocked(callApi);

const category = (
  id: string,
  code: string,
  name: string,
  over: Partial<BlockedWordCategory> = {},
) =>
  ({
    id,
    code,
    names: { en: name, fa: `${name}-fa` },
    actions: { catalogue: 'refuse', reviews: 'hold', assistant: 'refuse' },
    archived: false,
    version: 1,
    words: 0,
    ...over,
  }) satisfies BlockedWordCategory;

const PROFANITY = category('c0000000-0000-4000-8000-000000000001', 'profanity', 'Profanity', {
  words: 2,
});
const HATE = category('c0000000-0000-4000-8000-000000000002', 'hate', 'Hate');
const OLD = category('c0000000-0000-4000-8000-000000000003', 'other', 'Other', { archived: true });
const CATEGORIES = [PROFANITY, HATE, OLD];

const row = (id: string, word: string, over: Partial<BlockedWordRow> = {}): BlockedWordRow => ({
  id,
  word,
  categoryId: PROFANITY.id,
  source: 'admin',
  note: null,
  addedAt: '2026-12-01T01:00:00Z',
  removedAt: null,
  ...over,
});
const ROWS = [
  row('w0000000-0000-4000-8000-000000000001', 'alpha'),
  row('w0000000-0000-4000-8000-000000000002', 'bravo', { source: 'base', note: 'seen' }),
];

function mount(keys: string[]) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <BlockedWordsView
        languages={[languageOf('en', 'English'), languageOf('fa', 'Persian')]}
        initialLanguage="en"
        initialCategories={CATEGORIES}
        permissionKeys={keys}
        csrfToken="csrf-1"
        paging="pages"
        accountId="acc-1"
        marketId="AU"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  call.mockImplementation((method, path) => {
    const p = String(path);
    if (method === 'POST') {
      return Promise.resolve({
        ok: true,
        status: 200,
        body: { added: [{}], alreadyListed: 0, removed: 1, moved: 1 },
      } as never);
    }
    if (p.includes('/counts')) {
      return Promise.resolve({
        ok: true,
        status: 200,
        body: { counts: { live: 2, removed: 1, all: 3 } },
      } as never);
    }
    if (p.includes('/categories')) {
      return Promise.resolve({ ok: true, status: 200, body: { categories: CATEGORIES } } as never);
    }
    return Promise.resolve({
      ok: true,
      status: 200,
      body: {
        language: p.includes('language=fa') ? 'fa' : 'en',
        items: ROWS,
        total: 2,
        page: 1,
        pageSize: 25,
        paging: 'pages',
        hasNext: false,
        counts: { live: 2, removed: 1, all: 3 },
        live: 2,
        limit: 500,
        languages: [{ code: 'en', englishName: 'English', live: 2 }],
      },
    } as never);
  });
});
afterEach(cleanup);

const click = (element: HTMLElement) => fireEvent.click(element);
const type = (element: HTMLElement, value: string) =>
  fireEvent.change(element, { target: { value } });
const posts = () => call.mock.calls.filter((args) => args[0] === 'POST');

describe('helpers', () => {
  it('splits typed words by line and comma, Persian comma included', () => {
    expect(typedWords('a\n b ,c،d,, ')).toEqual(['a', 'b', 'c', 'd']);
  });

  it('names a category in the panel language, else English', () => {
    expect(categoryLabel(PROFANITY, 'fa')).toBe('Profanity-fa');
    expect(categoryLabel(PROFANITY, 'de')).toBe('Profanity');
  });

  it('names a refused call without the word', () => {
    const fail = (code: string, status: number, fields?: { path: string; code: string }[]) =>
      problemOf({ status, code, ...(fields === undefined ? {} : { details: { fields } }) });
    expect(fail('file.too-large', 413)).toBe('too-large');
    expect(fail('file.sheet-not-found', 422)).toBe('sheet-missing');
    expect(fail('blocked-words.category-not-empty', 409)).toBe('not-empty');
    expect(fail('settings.conflict', 409)).toBe('conflict');
    expect(fail('validation.failed', 400, [{ path: 'words', code: 'too-many' }])).toBe('limit');
    expect(fail('validation.failed', 400)).toBe('invalid');
    expect(fail('x', 500)).toBe('generic');
  });
});

describe('Blocked words page', () => {
  it('lists the words of the language with category, source and the status line', async () => {
    mount([CONTENT_VIEW_PERMISSION, CONTENT_MANAGE_PERMISSION]);
    expect((await screen.findAllByText('alpha')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Profanity').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^Live/).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getByText('2 of 500 words')).toBeTruthy());
    const paths = call.mock.calls.map((args) => String(args[1]));
    expect(
      paths.some(
        (p) => p.startsWith('settings/admin/content/blocked-words?') && p.includes('language=en'),
      ),
    ).toBe(true);
  });

  it('switches language from the menu, with the language own name, and remembers it', async () => {
    mount([CONTENT_VIEW_PERMISSION]);
    await screen.findAllByText('alpha');
    click(screen.getByRole('button', { name: /Language/ }));
    click(await screen.findByText(/فارسی/));
    await waitFor(() =>
      expect(
        call.mock.calls.some(
          (args) =>
            String(args[1]).includes('blocked-words?') && String(args[1]).includes('language=fa'),
        ),
      ).toBe(true),
    );
    expect(document.cookie).toContain('blocked-words-language=fa');
  });

  it('shows no write buttons to a viewer', async () => {
    mount([CONTENT_VIEW_PERMISSION]);
    await screen.findAllByText('alpha');
    expect(screen.queryByRole('button', { name: 'Add words' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Test a text' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Categories' })).toBeTruthy();
  });

  it('adds words to the current language and category, once', async () => {
    mount([CONTENT_VIEW_PERMISSION, CONTENT_MANAGE_PERMISSION]);
    await screen.findAllByText('alpha');
    click(screen.getByRole('button', { name: 'Add words' }));
    const dialog = await screen.findByRole('dialog');
    type(within(dialog).getByRole('textbox', { name: /Words or phrases/ }), 'one\ntwo, three');
    type(within(dialog).getByRole('combobox', { name: 'Category' }), HATE.id);
    click(within(dialog).getByRole('button', { name: 'Add words' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toEqual([
      'POST',
      'settings/admin/content/blocked-words',
      { language: 'en', categoryId: HATE.id, words: ['one', 'two', 'three'] },
      'csrf-1',
    ]);
  });

  it('offers the scan of existing content after words are added, and opens it', async () => {
    mount([CONTENT_VIEW_PERMISSION, CONTENT_MANAGE_PERMISSION]);
    await screen.findAllByText('alpha');
    expect(screen.queryByText(/Words were added\. Scan existing content/)).toBeNull();
    click(screen.getByRole('button', { name: 'Add words' }));
    const dialog = await screen.findByRole('dialog');
    type(within(dialog).getByRole('textbox', { name: /Words or phrases/ }), 'one');
    click(within(dialog).getByRole('button', { name: 'Add words' }));
    expect(await screen.findByText(/Words were added\. Scan existing content/)).toBeTruthy();
    const offer = screen
      .getAllByRole('button', { name: 'Scan existing content' })
      .find((button) => button.closest('[role=status]') !== null);
    click(offer!);
    expect(await screen.findByRole('button', { name: 'Start scan' })).toBeTruthy();
    expect(screen.queryByText(/Words were added\. Scan existing content/)).toBeNull();
  });

  it('refuses an empty add without calling the API', async () => {
    mount([CONTENT_VIEW_PERMISSION, CONTENT_MANAGE_PERMISSION]);
    await screen.findAllByText('alpha');
    click(screen.getByRole('button', { name: 'Add words' }));
    const dialog = await screen.findByRole('dialog');
    click(within(dialog).getByRole('button', { name: 'Add words' }));
    expect(await within(dialog).findByText(/Enter 1 to 50 words/)).toBeTruthy();
    expect(posts()).toHaveLength(0);
  });
});

describe('Dialogs', () => {
  const mountDialog = (node: React.ReactNode) =>
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        {node}
      </NextIntlClientProvider>,
    );

  it('removes the chosen words by id', async () => {
    const closed = vi.fn();
    const changed = vi.fn();
    mountDialog(
      <RemoveDialog rows={ROWS} csrfToken="csrf-1" onClose={closed} onChanged={changed} />,
    );
    click(screen.getByRole('button', { name: 'Remove 2 words' }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      'settings/admin/content/blocked-words/remove',
      { ids: ROWS.map((each) => each.id) },
      'csrf-1',
    );
  });

  it('moves the chosen words to an active category only', async () => {
    mountDialog(
      <MoveDialog
        rows={ROWS}
        categories={CATEGORIES}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    const select = screen.getByRole('combobox', { name: 'New category' });
    expect(within(select).queryByText('Other')).toBeNull();
    type(select, HATE.id);
    click(screen.getByRole('button', { name: 'Move 2 words' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]?.[2]).toEqual({ ids: ROWS.map((each) => each.id), categoryId: HATE.id });
  });

  it('tests a text and shows what each area does and which listed word it hit', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: {
        outcome: { catalogue: 'refuse', reviews: 'hold', assistant: 'clear' },
        hits: [{ id: 'h1', language: 'en', word: 'alpha', categoryId: PROFANITY.id }],
      },
    } as never);
    mountDialog(<TestDialog categories={CATEGORIES} csrfToken="csrf-1" onClose={vi.fn()} />);
    type(screen.getByRole('textbox', { name: /Text to test/ }), 'an alpha text');
    click(screen.getByRole('button', { name: 'Test' }));
    expect(await screen.findByText('Refused')).toBeTruthy();
    expect(screen.getByText('Held for a person')).toBeTruthy();
    expect(screen.getByText('Passes')).toBeTruthy();
    expect(screen.getByText('alpha')).toBeTruthy();
    expect(call).toHaveBeenCalledWith(
      'POST',
      'settings/admin/content/blocked-words/test',
      { text: 'an alpha text' },
      'csrf-1',
    );
  });

  it('checks an import file first, saves nothing, then imports on confirm', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: {
        dryRun: true,
        rowsRead: 4,
        toAdd: 2,
        added: 0,
        alreadyListed: 1,
        refused: 1,
        refusedRows: [{ row: 4, reason: 'word' }],
      },
    } as never);
    const changed = vi.fn();
    const { container } = mountDialog(
      <ImportDialog
        language={languageOf('fa', 'Persian')}
        categories={CATEGORIES}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onChanged={changed}
      />,
    );
    const input = container.ownerDocument.querySelector('input[type=file]') as HTMLInputElement;
    const file = new File([new Uint8Array([1, 2, 3])], 'words.xlsx');
    fireEvent.change(input, { target: { files: [file] } });
    expect(
      await screen.findByText(/4 rows read: 2 to add, 1 already listed, 1 refused/),
    ).toBeTruthy();
    expect(screen.getByText('Row 4: not a usable word')).toBeTruthy();
    expect(call.mock.calls[0]?.[1]).toBe('settings/admin/content/blocked-words/import/check');
    expect(call.mock.calls[0]?.[2]).toMatchObject({ language: 'fa', dryRun: true, data: 'AQID' });
    expect(posts()).toHaveLength(1);
    click(screen.getByRole('button', { name: 'Import 2 words' }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(call.mock.calls[1]?.[1]).toBe('settings/admin/content/blocked-words/import');
    expect(call.mock.calls[1]?.[2]).toEqual({
      language: 'fa',
      categoryId: PROFANITY.id,
      data: 'AQID',
    });
  });

  it('refuses a file over 45 KB before sending it', async () => {
    const { container } = mountDialog(
      <ImportDialog
        language={languageOf('en', 'English')}
        categories={CATEGORIES}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    const input = container.ownerDocument.querySelector('input[type=file]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File([new Uint8Array(45_001)], 'big.xlsx')] },
    });
    expect(await screen.findByText(/The file is too large/)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });
});

describe('Categories dialog', () => {
  const mountCategories = (canManage: boolean, onChanged = vi.fn()) =>
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <CategoriesDialog
          categories={CATEGORIES}
          canManage={canManage}
          csrfToken="csrf-1"
          onClose={vi.fn()}
          onChanged={onChanged}
        />
      </NextIntlClientProvider>,
    );

  it('shows what each area does and hides editing from a viewer', () => {
    mountCategories(false);
    expect(screen.getAllByText('Reviews and replies:').length).toBe(3);
    expect(screen.getAllByText('Hold for a person').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'New category' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('makes a category with three names and an action per area', async () => {
    const changed = vi.fn();
    mountCategories(true, changed);
    click(screen.getByRole('button', { name: 'New category' }));
    type(screen.getByRole('textbox', { name: 'English name' }), 'Gambling');
    type(screen.getByRole('textbox', { name: /Persian name/ }), 'قمار');
    type(screen.getByRole('combobox', { name: 'Reviews and replies' }), 'off');
    click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(posts()[0]).toEqual([
      'POST',
      'settings/admin/content/blocked-words/categories',
      {
        names: { en: 'Gambling', fa: 'قمار' },
        actions: { catalogue: 'refuse', reviews: 'off', assistant: 'refuse' },
      },
      'csrf-1',
    ]);
  });

  it('needs an English name', () => {
    mountCategories(true);
    click(screen.getByRole('button', { name: 'New category' }));
    click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText(/Enter an English name/)).toBeTruthy();
    expect(posts()).toHaveLength(0);
  });

  it('archives only an empty category and sends the version it saw', async () => {
    const changed = vi.fn();
    mountCategories(true, changed);
    const edit = screen.getAllByRole('button', { name: 'Edit' });
    // Profanity holds 2 live words: archive is off and says why.
    click(edit[0] as HTMLElement);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Archive' }).disabled).toBe(true);
    expect(screen.getByText(/2 live words are still in this category/)).toBeTruthy();
    click(screen.getByRole('button', { name: 'Back' }));
    click(screen.getAllByRole('button', { name: 'Edit' })[1] as HTMLElement);
    click(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(posts()[0]?.[1]).toBe(`settings/admin/content/blocked-words/categories/${HATE.id}`);
    expect(posts()[0]?.[2]).toMatchObject({ archived: true, expectedVersion: 1 });
  });
});
