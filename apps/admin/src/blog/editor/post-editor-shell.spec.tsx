// @vitest-environment jsdom
// The editor shell of the blog upgrade (PR 3.1): side tabs Post and SEO, the phone bar, the tag
// combobox with inline create, the category path, and the template laid out on a fresh post.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../../api/client.ts';
import { PostEditor } from './post-editor.tsx';
import type { ApiBlock, ApiContent, PostDetail, Taxonomy } from './types.ts';

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const POST = id(1);

const content = (over: Partial<ApiContent> = {}): ApiContent => ({
  title: 'Slow-roast lamb shoulder',
  excerpt: 'A five-hour roast.',
  body: [{ type: 'paragraph', text: 'Eid lunch.' }],
  coverImageId: null,
  coverAlt: null,
  seoTitle: null,
  seoDescription: null,
  authorDisplay: null,
  categoryId: null,
  tagIds: [id(6)],
  links: [],
  event: null,
  ...over,
});
const post = (body: Partial<ApiContent> = {}): PostDetail => ({
  id: POST,
  kind: 'product',
  slug: 'slow-roast-lamb',
  ownerType: 'platform',
  sellerId: null,
  status: 'draft',
  open: {
    id: id(2),
    versionNo: 1,
    state: 'draft',
    content: content(body),
    editedByReviewer: false,
    updatedAt: '2026-12-23T03:20:00.000Z',
    decision: null,
    decisionNote: null,
  },
  rowVersion: 3,
  live: null,
});
const taxonomy: Taxonomy = {
  categories: [
    { id: id(5), slug: 'recipes', position: 1, names: { en: 'Recipes' } },
    { id: id(7), slug: 'ramadan', parentId: id(5), names: { en: 'Ramadan' } },
  ],
  tags: [
    { id: id(6), slug: 'eid', name: 'Eid' },
    { id: id(8), slug: 'lamb', name: 'Lamb' },
    { id: id(9), slug: 'lamb-recipes', name: 'lamb recipes' },
    { id: id(10), slug: 'saffron', name: 'Saffron' },
  ],
};
const ok = <T,>(body: T, status = 200): ApiResult<T> => ({ ok: true, status, body });

/** The Market's tags behind the fake picker route, with their post counts. */
const TAGS = [
  { id: id(6), slug: 'eid', name: 'Eid', posts: 4 },
  { id: id(8), slug: 'lamb', name: 'Lamb', posts: 3 },
  { id: id(9), slug: 'lamb-recipes', name: 'lamb recipes', posts: 1 },
  { id: id(10), slug: 'saffron', name: 'Saffron', posts: 0 },
];
/** Tags the picker never matches: one merged into Lamb, one hidden. */
const MERGED = { id: id(12), slug: 'mutton', name: 'Mutton', mergedIntoId: id(8) };
const HIDDEN = { id: id(13), slug: 'iftar', name: 'Iftar', posts: 0, hidden: true };
const fold = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim();
const stem = (text: string) => {
  const bare = fold(text).replace(/[^\p{L}\p{N}]+/gu, '');
  return bare.length > 3 && bare.endsWith('s') ? bare.slice(0, -1) : bare;
};
/** A small stand-in for the API's picker (the real rules are tested in the API). */
function pickAnswer(path: string) {
  const query = new URLSearchParams(path.split('?')[1] ?? '');
  const text = fold(query.get('q') ?? '');
  const ids = query.get('ids')?.split(',') ?? [];
  const words = text.split(' ').filter(Boolean);
  const matches = TAGS.filter(
    (tag) =>
      !ids.includes(tag.id) &&
      words.every((word) => `${fold(tag.name)} ${tag.slug}`.includes(word)),
  );
  const named =
    text === '' ? null : ([...TAGS, HIDDEN].find((tag) => fold(tag.name) === text) ?? null);
  const viaMerge = text !== '' && fold(MERGED.name) === text;
  const exact = viaMerge ? TAGS[1]! : named;
  const mine = stem(text);
  const similar =
    exact !== null || text === ''
      ? []
      : TAGS.filter((tag) => {
          const theirs = stem(tag.name);
          if (theirs === mine) return true;
          if (Math.min(theirs.length, mine.length) < 3) return false;
          return theirs.includes(mine) || mine.includes(theirs);
        }).slice(0, 3);
  const picked = ids.flatMap((tagId) => TAGS.filter((tag) => tag.id === tagId));
  return { matches, exact, exactMergedFrom: viaMerge ? MERGED.name : null, similar, picked };
}
/** What the next tag create answers; set by a test. */
let createAnswer: ApiResult<unknown> | null = null;

function serve(detail: PostDetail = post()) {
  call.mockImplementation((...args: unknown[]) => {
    const [method, path] = args;
    if (method === 'GET' && path === `blog/admin/posts/${POST}`) {
      return Promise.resolve(ok(detail) as never);
    }
    if (method === 'GET' && path === 'blog/admin/taxonomy') {
      return Promise.resolve(ok(taxonomy) as never);
    }
    if (String(path).endsWith('/draft-checks')) {
      return Promise.resolve(ok({ versionNo: 1, findings: [] }) as never);
    }
    if (method === 'GET' && String(path).startsWith('blog/admin/taxonomy/tags/pick?')) {
      return Promise.resolve(ok(pickAnswer(String(path))) as never);
    }
    if (method === 'POST' && path === 'blog/admin/taxonomy/tags/inline' && createAnswer !== null) {
      return Promise.resolve(createAnswer as never);
    }
    return Promise.reject(new Error(`unexpected ${String(method)} ${String(path)}`));
  });
}
function show(props: { canCreateTag?: boolean; start?: 'recipe' } = {}) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PostEditor
        postId={POST}
        canEdit
        canReview={false}
        canUploadMedia
        canCreateTag={props.canCreateTag ?? false}
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
        start={props.start}
      />
    </NextIntlClientProvider>,
  );
}
const tagsBox = () => screen.getByRole('combobox', { name: /^Tags \(/u });
/** The names of the picker's rows, once the server's answer for the text is shown. */
const rowNames = async (count: number) => {
  const list = await screen.findByRole('listbox', { name: 'Tags' });
  await waitFor(() => expect(within(list).getAllByRole('option')).toHaveLength(count));
  return within(list)
    .getAllByRole('option')
    .map((option) => option.querySelector('span')?.textContent ?? option.textContent);
};

describe('blog post editor shell', () => {
  beforeEach(() => {
    call.mockReset();
    createAnswer = null;
  });
  afterEach(cleanup);

  it('has a top bar, the text, and side tabs Post, SEO, Links and History', async () => {
    serve();
    show();
    await screen.findByLabelText('Title');
    const bar = screen.getByRole('banner', { name: 'Post actions' });
    expect(within(bar).getByRole('link', { name: /Blog/u })).toBeTruthy();
    expect(within(bar).getByRole('button', { name: 'Send for review' })).toBeTruthy();
    const tabs = screen.getByRole('tablist', { name: 'Post settings' });
    expect(
      within(tabs)
        .getAllByRole('tab')
        .map((tab) => tab.textContent),
    ).toEqual(['Post', 'SEO', 'Links', 'History']);
    expect(screen.getByRole('tabpanel', { name: 'Post' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: /^Search title/u })).toBeNull();
    fireEvent.click(within(tabs).getByRole('tab', { name: 'SEO' }));
    expect(screen.getByRole('tabpanel', { name: 'SEO' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: /^Search title/u })).toBeTruthy();
  });

  it('shows the SEO previews from the title and excerpt until search text is typed', async () => {
    serve();
    show();
    await screen.findByLabelText('Title');
    fireEvent.click(screen.getByRole('tab', { name: 'SEO' }));
    const google = screen.getByRole('region', { name: 'In Google search' });
    expect(within(google).getByText('Slow-roast lamb shoulder')).toBeTruthy();
    expect(within(google).getByText('mondapac.com.au › blog › slow-roast-lamb')).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: /^Search title/u }), {
      target: { value: 'Lamb for Eid' },
    });
    expect(within(google).getByText('Lamb for Eid')).toBeTruthy();
    const share = screen.getByRole('region', { name: 'When shared' });
    expect(within(share).getByText('No cover image yet')).toBeTruthy();
  });

  it('has a phone bar with Write, Post and SEO that shows one pane at a time', async () => {
    serve();
    show();
    await screen.findByLabelText('Title');
    const bar = screen.getByRole('navigation', { name: 'Editor sections' });
    const write = within(bar).getByRole('button', { name: 'Write' });
    expect(write.getAttribute('aria-pressed')).toBe('true');
    window.scrollTo = vi.fn();
    fireEvent.click(within(bar).getByRole('button', { name: 'SEO' }));
    expect(within(bar).getByRole('button', { name: 'SEO' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    // The text pane is hidden on a phone (md:flex keeps it beside the tabs on wider screens).
    const text = screen.getByRole('region', { name: 'Write' });
    expect(text.className).toMatch(/\bhidden\b/u);
    expect(screen.getByRole('tabpanel', { name: 'SEO' })).toBeTruthy();
  });

  it('names categories by their path', async () => {
    serve();
    show();
    await screen.findByLabelText('Title');
    const select = screen.getByLabelText('Category');
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['None', 'Recipes', 'Recipes › Ramadan']);
  });

  it('picks tags by typing and the keyboard, and removes them as chips', async () => {
    serve();
    show();
    await screen.findByLabelText('Title');
    expect(await screen.findByRole('button', { name: 'Remove tag Eid' })).toBeTruthy();
    const box = tagsBox();
    expect(box.getAttribute('aria-label') ?? box.id).toBeTruthy();
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'lam' } });
    expect(await rowNames(2)).toEqual(['Lamb', 'lamb recipes']);
    const list = screen.getByRole('listbox', { name: 'Tags' });
    // Each row says how many posts carry the tag.
    expect(within(list).getAllByRole('option')[0]!.textContent).toBe('Lamb3 posts');
    expect(call).toHaveBeenCalledWith('GET', `blog/admin/taxonomy/tags/pick?q=lam&ids=${id(6)}`);
    // Without the create permission there is no Create row.
    expect(within(list).queryByText(/Create tag/u)).toBeNull();
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(box.getAttribute('aria-activedescendant')).toBe(
      within(list).getAllByRole('option')[0]!.id,
    );
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByRole('button', { name: 'Remove tag Lamb' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Tags (2 of 10)' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Unsaved changes' })).toBeTruthy();
    // Escape closes the list and keeps the text.
    fireEvent.change(box, { target: { value: 'saf' } });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect((box as HTMLInputElement).value).toBe('saf');
    // Backspace in an empty field removes the last chip.
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.keyDown(box, { key: 'Backspace' });
    expect(screen.queryByRole('button', { name: 'Remove tag Lamb' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag Eid' }));
    expect(screen.getByRole('combobox', { name: 'Tags (0 of 10)' })).toBeTruthy();
  });

  it('creates a new tag inline and adds it to the post', async () => {
    serve();
    show({ canCreateTag: true });
    await screen.findByLabelText('Title');
    const box = tagsBox();
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'Mint' } });
    const create = await within(await screen.findByRole('listbox')).findByRole('option', {
      name: /Create tag “Mint”/u,
    });
    createAnswer = ok({ id: id(11), slug: 'mint', name: 'Mint' }, 201);
    fireEvent.click(create);
    expect(await screen.findByRole('button', { name: 'Remove tag Mint' })).toBeTruthy();
    expect(call).toHaveBeenCalledWith(
      'POST',
      'blog/admin/taxonomy/tags/inline',
      { name: 'Mint' },
      'csrf-1',
    );
  });

  it('warns about a similar tag first and offers it instead', async () => {
    serve();
    show({ canCreateTag: true });
    await screen.findByLabelText('Title');
    const box = tagsBox();
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'lambs' } });
    await within(await screen.findByRole('listbox')).findByRole('option', { name: /Create tag/u });
    fireEvent.keyDown(box, { key: 'Enter' });
    const similar = screen.getByRole('group', { name: 'Similar tags' });
    expect(within(similar).getByRole('status').textContent).toMatch(/Lamb, lamb recipes/u);
    expect(call.mock.calls.filter(([method]) => method === 'POST')).toHaveLength(0);
    fireEvent.click(within(similar).getByRole('button', { name: 'Use Lamb instead' }));
    expect(await screen.findByRole('button', { name: 'Remove tag Lamb' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Similar tags' })).toBeNull();
    expect(call.mock.calls.filter(([method]) => method === 'POST')).toHaveLength(0);
  });

  it('offers the target of a merged name as a row, and says a hidden tag is hidden', async () => {
    serve(post({ tagIds: [] }));
    show({ canCreateTag: true });
    await screen.findByLabelText('Title');
    const box = tagsBox();
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'Mutton' } });
    const row = await within(await screen.findByRole('listbox')).findByRole('option', {
      name: /Lamb \(merged from Mutton\)/u,
    });
    expect(within(screen.getByRole('listbox')).queryByText(/Create tag/u)).toBeNull();
    fireEvent.click(row);
    expect(await screen.findByRole('button', { name: 'Remove tag Lamb' })).toBeTruthy();

    fireEvent.change(box, { target: { value: 'Iftar' } });
    expect(
      await within(screen.getByRole('listbox')).findByText(
        '“Iftar” is hidden. An editor can show it again on the Tags page.',
      ),
    ).toBeTruthy();
    expect(within(screen.getByRole('listbox')).queryByRole('option')).toBeNull();
    // Enter does not add a hidden tag.
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.queryByRole('button', { name: 'Remove tag Iftar' })).toBeNull();
  });

  it('says why a tag could not be created and keeps the text', async () => {
    serve();
    show({ canCreateTag: true });
    await screen.findByLabelText('Title');
    const box = tagsBox();
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'Mint' } });
    await within(await screen.findByRole('listbox')).findByRole('option', { name: /Create tag/u });
    createAnswer = { ok: false, failure: { status: 409, code: 'blog.tag-slug-taken' } } as never;
    fireEvent.keyDown(box, { key: 'Enter' });
    expect((await screen.findByRole('alert')).textContent).toMatch(/already exists/u);
    expect((box as HTMLInputElement).value).toBe('Mint');
  });

  it('lays out the template’s empty blocks with hints on a fresh post, still clean', async () => {
    const saved: ApiBlock[] = [
      { type: 'heading', level: 2, text: 'Ingredients' },
      { type: 'heading', level: 2, text: 'Method' },
    ];
    serve(post({ body: saved }));
    const replace = vi.spyOn(window.history, 'replaceState');
    show({ start: 'recipe' });
    await screen.findByLabelText('Title');
    const blocks = screen
      .getAllByRole('listitem')
      .filter((li) => li.getAttribute('aria-label')?.startsWith('Block'));
    expect(blocks.map((li) => li.getAttribute('aria-label'))).toEqual([
      'Block 1: Paragraph',
      'Block 2: Heading',
      'Block 3: List',
      'Block 4: Heading',
      'Block 5: List',
      'Block 6: Product cards',
      'Block 7: Tip',
    ]);
    expect(
      screen.getByPlaceholderText(
        'Introduce the dish: when it is made and why it is worth trying.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    // The address loses ?start=, so a reload opens the post as saved.
    expect(replace.mock.calls.at(-1)?.slice(1)).toEqual(['', `/content/blog/${POST}`]);
    replace.mockRestore();
  });

  it('keeps the template’s empty blocks on screen after a save', async () => {
    const headings: ApiBlock[] = [
      { type: 'heading', level: 2, text: 'Ingredients' },
      { type: 'heading', level: 2, text: 'Method' },
    ];
    serve(post({ body: headings }));
    show({ start: 'recipe' });
    const intro = await screen.findByPlaceholderText(/Introduce the dish/u);
    fireEvent.change(intro, { target: { value: 'Eid lunch.' } });
    const savedBody: ApiBlock[] = [{ type: 'paragraph', text: 'Eid lunch.' }, ...headings];
    call.mockResolvedValueOnce(ok(post({ body: savedBody })));
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull(),
    );
    const blocks = screen
      .getAllByRole('listitem')
      .filter((li) => li.getAttribute('aria-label')?.startsWith('Block'));
    expect(blocks).toHaveLength(7);
    expect(screen.getByPlaceholderText('One ingredient per line, with its amount.')).toBeTruthy();
    expect(screen.getByPlaceholderText(/A short tip/u)).toBeTruthy();
  });

  it('opens the tab of a refused field, marks it, and focuses the field', async () => {
    serve();
    show();
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Changed' } });
    fireEvent.click(screen.getByRole('tab', { name: 'SEO' }));
    call.mockResolvedValueOnce({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'slug', code: 'format' }] },
      },
    } as never);
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    const address = await screen.findByLabelText('Address');
    await waitFor(() => expect(document.activeElement).toBe(address));
    expect(screen.getByRole('tabpanel', { name: /^Post/u })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Post, has fields to fix' })).toBeTruthy();
    const bar = screen.getByRole('navigation', { name: 'Editor sections' });
    expect(within(bar).getByRole('button', { name: 'Post, has fields to fix' })).toBeTruthy();
  });

  it('focuses the refused field only once Send for review is no longer busy', async () => {
    serve();
    show();
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Changed' } });
    // The refusal comes late, after other work of the page: the field is enabled only then.
    call.mockImplementationOnce(
      () =>
        new Promise((done) =>
          setTimeout(
            () =>
              done({
                ok: false,
                failure: {
                  status: 400,
                  code: 'validation.failed',
                  details: { fields: [{ path: 'slug', code: 'format' }] },
                },
              } as never),
            30,
          ),
        ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Send for review' }));
    const address = await screen.findByLabelText('Address');
    await waitFor(() => expect(document.activeElement).toBe(address));
    expect((address as HTMLInputElement).disabled).toBe(false);
  });

  it('opens SEO for a refused search title', async () => {
    serve();
    show();
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Changed' } });
    call.mockResolvedValueOnce({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'content.seoTitle', code: 'length' }] },
      },
    } as never);
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    const seoTitle = await screen.findByRole('textbox', { name: /^Search title/u });
    await waitFor(() => expect(document.activeElement).toBe(seoTitle));
    expect(screen.getByRole('tab', { name: 'SEO, has fields to fix' })).toBeTruthy();
  });

  it('says when a similar or the same tag is already on the post', async () => {
    serve(post({ tagIds: [id(8)] }));
    show({ canCreateTag: true });
    await screen.findByLabelText('Title');
    const box = tagsBox();
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'Lamb' } });
    expect(
      await within(await screen.findByRole('listbox')).findByText(
        '“Lamb” is already on this post.',
      ),
    ).toBeTruthy();
    expect(within(screen.getByRole('listbox')).queryByText(/Create tag/u)).toBeNull();
    fireEvent.change(box, { target: { value: 'lambs' } });
    await within(screen.getByRole('listbox')).findByRole('option', { name: /Create tag/u });
    fireEvent.keyDown(box, { key: 'Enter' });
    const similar = screen.getByRole('group', { name: 'Similar tags' });
    const said = within(similar).getByRole('status').textContent ?? '';
    expect(said).toMatch(/lamb recipes/u);
    expect(said).toMatch(/Already on this post: Lamb\./u);
    expect(within(similar).queryByRole('button', { name: 'Use Lamb instead' })).toBeNull();
  });

  it('keeps its top bar under the panel’s own sticky bar', async () => {
    serve();
    show();
    await screen.findByLabelText('Title');
    const bar = screen.getByRole('banner', { name: 'Post actions' });
    expect(bar.className).toMatch(/top-\(--mp-size-topbar-phone\)/u);
    expect(bar.className).toMatch(/md:top-\(--mp-size-topbar\)/u);
  });

  it('leaves a post that was written in as it is, whatever the link says', async () => {
    serve(post({ body: [{ type: 'paragraph', text: 'Written.' }] }));
    show({ start: 'recipe' });
    await screen.findByLabelText('Title');
    await waitFor(() => expect(screen.getByDisplayValue('Written.')).toBeTruthy());
    expect(screen.queryByText('Block 2: Heading')).toBeNull();
  });
});
