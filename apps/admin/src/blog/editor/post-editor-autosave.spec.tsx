// @vitest-environment jsdom
// Blog upgrade PR 3.3: autosave with every state of sample 6b, the row version on every save, the
// copy kept in this browser, the live "Before review" list, the word count, and the Links and
// History tabs.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiFailure, type ApiResult } from '../../api/client.ts';
import { keepLocal, localKey } from './autosave-model.ts';
import { linkCount, withLinks } from './links-tab.tsx';
import { PostEditor } from './post-editor.tsx';
import type { ApiContent, Finding, PostDetail, Taxonomy } from './types.ts';
import { agree } from '../../../test/confirm-question.ts';

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const POST = id(1);
const ME = id(50);

const content: ApiContent = {
  title: 'Spring pantry',
  excerpt: 'Six blends.',
  body: [
    { type: 'paragraph', text: 'Spring is here.' },
    { type: 'image', imageId: id(9), alt: '', caption: null },
  ],
  coverImageId: null,
  coverAlt: null,
  seoTitle: null,
  seoDescription: null,
  authorDisplay: null,
  categoryId: null,
  tagIds: [],
  links: [{ type: 'page', id: id(30) }],
  event: null,
};
const post = (over: Partial<PostDetail> = {}, writer = ME): PostDetail => ({
  id: POST,
  kind: 'product',
  slug: 'spring-pantry',
  ownerType: 'platform',
  sellerId: null,
  status: 'draft',
  rowVersion: 7,
  open: {
    id: id(2),
    versionNo: 2,
    state: 'draft',
    content,
    editedByReviewer: false,
    updatedAt: '2026-12-23T03:20:00.000Z',
    decision: null,
    decisionNote: null,
    people: { createdBy: writer, submittedBy: null, decidedBy: null },
  },
  live: null,
  versions: [
    {
      id: id(2),
      versionNo: 2,
      state: 'draft',
      createdAt: '2026-12-23T03:00:00.000Z',
      createdBy: ME,
      editedByReviewer: false,
      submittedAt: null,
      decidedAt: null,
      decision: null,
      decidedBy: null,
      decisionNote: null,
      publishedAt: null,
    },
    {
      id: id(3),
      versionNo: 1,
      state: 'retired',
      createdAt: '2026-12-22T03:00:00.000Z',
      createdBy: id(51),
      editedByReviewer: false,
      submittedAt: '2026-12-22T04:00:00.000Z',
      decidedAt: '2026-12-22T05:00:00.000Z',
      decision: 'changes_requested',
      decidedBy: id(52),
      decisionNote: 'Shorten the intro.',
      publishedAt: null,
    },
  ],
  ...over,
});
const taxonomy: Taxonomy = { categories: [], tags: [] };
const ok = <T,>(body: T): ApiResult<T> => ({ ok: true, status: 200, body });
const failed = (status: number, code: string, details?: ApiFailure['details']) =>
  ({
    ok: false,
    failure: { status, code, ...(details === undefined ? {} : { details }) },
  }) as ApiResult<never>;

let findings: readonly Finding[] = [];
/**
 * Answers for the next saves, post reads and duplicates, in call order. Other reads (checks, tag
 * picks) keep their own answers, so a read the editor adds never takes an answer meant for a save.
 */
let queued: unknown[] = [];
const next = (...answers: unknown[]) => {
  queued.push(...answers);
};
function serve(detail: PostDetail = post()) {
  call.mockImplementation((...args: unknown[]) => {
    const [method, path] = args;
    const queuedCall =
      (method === 'PUT' && path === `blog/admin/posts/${POST}/draft`) ||
      (method === 'GET' && path === `blog/admin/posts/${POST}`) ||
      (method === 'POST' && path === `blog/admin/posts/${POST}/duplicate`);
    if (queuedCall && queued.length > 0) return Promise.resolve(queued.shift() as never);
    if (method === 'GET' && path === `blog/admin/posts/${POST}`) {
      return Promise.resolve(ok(detail) as never);
    }
    if (method === 'GET' && String(path).startsWith('blog/admin/taxonomy/tags/pick?')) {
      const answer = { matches: [], exact: null, exactMergedFrom: null, similar: [], picked: [] };
      return Promise.resolve(ok(answer) as never);
    }
    if (path === 'blog/admin/taxonomy') return Promise.resolve(ok(taxonomy) as never);
    if (path === `blog/admin/posts/${POST}/draft-checks`) {
      return Promise.resolve(ok({ versionNo: 2, findings }) as never);
    }
    if (method === 'POST' && path === `blog/admin/posts/${POST}/submit`) {
      return Promise.resolve(ok(post({ rowVersion: 9, status: 'in_review' })) as never);
    }
    return Promise.reject(new Error(`unexpected ${String(method)} ${String(path)}`));
  });
}
function show() {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PostEditor
        postId={POST}
        canEdit
        canReview={false}
        canUploadMedia
        canPickProducts={false}
        canPickStores={false}
        canPickCategories={false}
        accountId={ME}
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
}
const saves = () => call.mock.calls.filter(([method]) => method === 'PUT');
const status = () => document.querySelector('[data-save-state]')?.getAttribute('data-save-state');
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('blog editor autosave', () => {
  beforeEach(() => {
    call.mockReset();
    queued = [];
    findings = [];
    window.localStorage.clear();
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("saves this person's own draft 10 s after typing stops, with the row version it read", async () => {
    serve();
    show();
    const title = await screen.findByLabelText('Title');
    // No save bar: the top bar says where the saving stands.
    fireEvent.change(title, { target: { value: 'Spring pantry, again' } });
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    await wait(9_000);
    fireEvent.change(title, { target: { value: 'Spring pantry, again and again' } });
    await wait(9_000);
    expect(saves()).toHaveLength(0);
    next(ok(post({ rowVersion: 8 })));
    await wait(1_500);
    expect(saves()).toHaveLength(1);
    expect(saves()[0]![2]).toMatchObject({
      baseRowVersion: 7,
      autosave: true,
      content: { title: 'Spring pantry, again and again' },
    });
    await waitFor(() => expect(status()).toBe('saved'));
    expect(screen.getByText('Saved just now')).toBeTruthy();
    // The next save names the row version the server answered.
    fireEvent.change(title, { target: { value: 'Third' } });
    // Typing again: no longer "Saved" until the next save.
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    next(ok(post({ rowVersion: 9 })));
    await wait(10_500);
    expect(saves()[1]![2]).toMatchObject({ baseRowVersion: 8 });
    // Updated once a minute.
    await wait(61_000);
    expect(screen.getByText('Saved 1 min ago')).toBeTruthy();
  });

  it("keeps the manual save bar for someone else's draft", async () => {
    serve(post({}, id(51)));
    show();
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Mine' } });
    expect(screen.getByRole('region', { name: 'Unsaved changes' })).toBeTruthy();
    await wait(11_000);
    expect(saves()).toHaveLength(0);
  });

  it('says Not saved with Try again, and tries again', async () => {
    serve();
    show();
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Mine' } });
    next(failed(503, 'blog.unavailable'));
    await wait(10_500);
    await waitFor(() => expect(status()).toBe('failed'));
    // A refused text is not sent again by itself.
    await wait(11_000);
    expect(saves()).toHaveLength(1);
    next(ok(post({ rowVersion: 8 })));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(status()).toBe('saved'));
    expect(saves()).toHaveLength(2);
  });

  it('keeps the text in this browser while offline and saves when the connection is back', async () => {
    serve();
    show();
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Offline words' } });
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    next(failed(0, 'network'));
    await wait(10_500);
    await waitFor(() => expect(status()).toBe('offline'));
    expect(screen.getAllByText('Offline · Saved in this browser').length).toBeGreaterThan(0);
    expect(window.localStorage.getItem(localKey(POST))).toContain('Offline words');
    online.mockReturnValue(true);
    next(ok(post({ rowVersion: 8 })));
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(status()).toBe('saved'));
    expect(saves()).toHaveLength(2);
    // Saved: the browser's copy is gone.
    expect(window.localStorage.getItem(localKey(POST))).toBeNull();
    online.mockRestore();
  });

  it('stops on a conflict and keeps the text as a new draft when asked', async () => {
    serve();
    show();
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Mine' } });
    next(failed(409, 'conflict.stale'));
    await wait(10_500);
    await waitFor(() => expect(status()).toBe('conflict'));
    expect(screen.getAllByText('Changed in another tab or by someone else').length).toBeGreaterThan(
      0,
    );
    // Autosave has stopped.
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Mine, more' } });
    await wait(11_000);
    expect(saves()).toHaveLength(1);
    next(ok(post({ rowVersion: 12 })), ok(post({ rowVersion: 13 })));
    fireEvent.click(screen.getByRole('button', { name: 'Keep mine as a new draft' }));
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(saves()[1]![2]).toMatchObject({
      baseRowVersion: 12,
      newDraft: true,
      content: { title: 'Mine, more' },
    });
    await waitFor(() => expect(status()).toBe('saved'));
  });

  it('names the fields to fix and moves to the first one', async () => {
    serve();
    show();
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'x' } });
    next(failed(400, 'validation.failed', { fields: [{ path: 'content.title', code: 'length' }] }));
    await wait(10_500);
    const fix = await screen.findByRole('button', { name: 'Fix 1 field to save' });
    fireEvent.click(fix);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Title')));
  });

  it('offers back newer text this browser holds, on open', async () => {
    keepLocal(POST, {
      content: { ...content, title: 'Typed before the crash' },
      slug: 'spring-pantry',
      base: 7,
      at: Date.parse('2026-12-23T04:00:00.000Z'),
    });
    serve();
    show();
    expect(await screen.findByText('Restore unsaved text?')).toBeTruthy();
    expect(screen.getByDisplayValue('Spring pantry')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    expect(screen.getByDisplayValue('Typed before the crash')).toBeTruthy();
    expect(screen.queryByText('Restore unsaved text?')).toBeNull();
  });

  it('drops the browser copy when the person discards it', async () => {
    keepLocal(POST, {
      content: { ...content, title: 'Old typing' },
      slug: 'spring-pantry',
      base: 7,
      at: Date.parse('2026-12-23T04:00:00.000Z'),
    });
    serve();
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    await agree('Discard');
    expect(window.localStorage.getItem(localKey(POST))).toBeNull();
    expect(screen.getByDisplayValue('Spring pantry')).toBeTruthy();
  });

  it('restores text written on an older version only through the conflict choice', async () => {
    keepLocal(POST, {
      content: { ...content, title: 'Typed on version 5' },
      slug: 'spring-pantry',
      base: 5,
      // Kept before the server's working version was saved: still offered, never dropped unasked.
      at: Date.parse('2026-12-23T03:00:00.000Z'),
    });
    serve();
    show();
    expect(
      await screen.findByText(
        'This browser holds text that was not saved. The post has changed since.',
      ),
    ).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    expect(screen.getByDisplayValue('Typed on version 5')).toBeTruthy();
    expect(status()).toBe('conflict');
    expect(screen.getByRole('button', { name: 'Keep mine as a new draft' })).toBeTruthy();
    // Autosave does not send it over the newer version.
    await wait(11_000);
    expect(saves()).toHaveLength(0);
  });

  it('tries "Keep mine" again, as a new draft, when it did not get through', async () => {
    serve();
    show();
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Mine' } });
    next(failed(409, 'conflict.stale'));
    await wait(10_500);
    await waitFor(() => expect(status()).toBe('conflict'));
    next(ok(post({ rowVersion: 12 })), failed(503, 'blog.unavailable'));
    fireEvent.click(screen.getByRole('button', { name: 'Keep mine as a new draft' }));
    await waitFor(() => expect(status()).toBe('failed'));
    // No autosave in place meanwhile.
    await wait(11_000);
    expect(saves()).toHaveLength(2);
    next(ok(post({ rowVersion: 13 })), ok(post({ rowVersion: 14 })));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(saves()).toHaveLength(3));
    expect(saves()[2]![2]).toMatchObject({ baseRowVersion: 13, newDraft: true });
    await waitFor(() => expect(status()).toBe('saved'));
  });

  it('repeats a refused "Keep mine" as a new draft once the field is fixed', async () => {
    serve();
    show();
    const title = await screen.findByLabelText('Title');
    fireEvent.change(title, { target: { value: 'x' } });
    next(failed(409, 'conflict.stale'));
    await wait(10_500);
    await waitFor(() => expect(status()).toBe('conflict'));
    next(
      ok(post({ rowVersion: 12 })),
      failed(400, 'validation.failed', { fields: [{ path: 'content.title', code: 'length' }] }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Keep mine as a new draft' }));
    await screen.findByRole('button', { name: 'Fix 1 field to save' });
    // Not sent again while the text is the same.
    await wait(11_000);
    expect(saves()).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'A proper title' } });
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    next(ok(post({ rowVersion: 13 })), ok(post({ rowVersion: 14 })));
    await wait(10_500);
    await waitFor(() => expect(saves()).toHaveLength(3));
    expect(saves()[2]![2]).toMatchObject({
      baseRowVersion: 13,
      newDraft: true,
      content: { title: 'A proper title' },
    });
    await waitFor(() => expect(status()).toBe('saved'));
  });

  it("says when a manual save finds the browser offline, and does not autosave someone else's draft when back", async () => {
    serve(post({}, id(51)));
    show();
    fireEvent.change(await screen.findByLabelText('Title'), {
      target: { value: 'Theirs, edited' },
    });
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    next(failed(0, 'network'));
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(status()).toBe('offline'));
    online.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await wait(11_000);
    expect(saves()).toHaveLength(1);
    expect(saves()[0]![2]).not.toHaveProperty('autosave');
    online.mockRestore();
  });

  it('waits for an autosave on its way before Send for review', async () => {
    serve();
    show();
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Ready' } });
    let finish: (value: ApiResult<PostDetail>) => void = () => undefined;
    next(
      new Promise<ApiResult<PostDetail>>((resolve) => {
        finish = resolve;
      }),
    );
    await wait(10_500);
    await waitFor(() => expect(status()).toBe('saving'));
    fireEvent.click(screen.getByRole('button', { name: 'Send for review' }));
    await act(async () => {
      finish(ok(post({ rowVersion: 8 })));
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(call.mock.calls.some(([m, p]) => m === 'POST' && String(p).endsWith('/submit'))).toBe(
        true,
      ),
    );
    // Nothing was left unsaved, so no second save went first.
    expect(saves()).toHaveLength(1);
  });
});

describe('blog editor side column', () => {
  beforeEach(() => {
    call.mockReset();
    queued = [];
    findings = [];
    window.localStorage.clear();
  });
  afterEach(cleanup);

  it('lists the checks of the saved draft beside the text and moves to the block a line names', async () => {
    findings = [{ severity: 'error', code: 'image-alt-missing', path: 'body[1]' }];
    serve();
    show();
    const list = await screen.findByRole('region', { name: 'Before review' });
    await waitFor(() => expect(within(list).getByText('Done: Title and excerpt')).toBeTruthy());
    expect(within(list).getByText('Done: Cover with alt text')).toBeTruthy();
    expect(within(list).getByText('3 words · 1 min read')).toBeTruthy();
    fireEvent.click(
      within(list).getByRole('button', { name: /Needs attention: An image has no alt text/u }),
    );
    await waitFor(() =>
      expect(
        (document.activeElement as HTMLElement | null)
          ?.closest('[data-block]')
          ?.getAttribute('aria-label'),
      ).toBe('Block 2: Image'),
    );
  });

  it("shows every version with the reviewer's decision and note in History", async () => {
    serve();
    show();
    await screen.findByLabelText('Title');
    fireEvent.click(screen.getByRole('tab', { name: 'History' }));
    expect(screen.getByRole('button', { name: /Version 2/u }).getAttribute('aria-expanded')).toBe(
      'true',
    );
    expect(screen.getByText(/by you/u)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Version 1/u }));
    expect(screen.getByText(/Changes requested 2[23] Dec 2026/u)).toBeTruthy();
    expect(screen.getByText('Shorten the intro.')).toBeTruthy();
    expect(screen.getByText(/by another team member/u)).toBeTruthy();
  });

  it('keeps page links and says what is linked in Links', async () => {
    serve();
    show();
    await screen.findByLabelText('Title');
    fireEvent.click(screen.getByRole('tab', { name: 'Links' }));
    expect(screen.getByText('1 of 30 links')).toBeTruthy();
    expect(screen.getByText(/1 page link kept as they are/u)).toBeTruthy();
  });

  it('duplicates the post from the More menu and opens the copy', async () => {
    serve();
    show();
    await screen.findByLabelText('Title');
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    next(ok({ id: id(70) }));
    const bar = screen.getByRole('banner', { name: 'Post actions' });
    fireEvent.click(within(bar).getAllByRole('button', { name: 'More actions' }).at(-1)!);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Duplicate' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/content/blog/${id(70)}`));
    expect(call.mock.calls.filter(([m]) => m === 'POST')[0]!.slice(0, 2)).toEqual([
      'POST',
      `blog/admin/posts/${POST}/duplicate`,
    ]);
    vi.unstubAllGlobals();
  });

  it("replaces the picks of one link type and leaves the cards' own links", () => {
    const links = [
      { type: 'product', id: 'p1' },
      { type: 'brand', id: 'b1' },
      { type: 'product', id: 'card' },
    ];
    expect(withLinks(links, 'product', ['p2'], new Set(['card']))).toEqual([
      { type: 'brand', id: 'b1' },
      { type: 'product', id: 'card' },
      { type: 'product', id: 'p2' },
    ]);
    expect(
      linkCount(links, [{ key: 'k', type: 'product_cards', productIds: ['card', 'c2'] }]),
    ).toBe(4);
  });
});
