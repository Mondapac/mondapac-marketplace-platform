// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiFailure, type ApiResult } from '../../api/client.ts';
import { editorProblemOf } from './editor-errors.ts';
import { PostEditor } from './post-editor.tsx';
import type { ApiContent, PostDetail, Taxonomy } from './types.ts';
import { agree } from '../../../test/confirm-question.ts';

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const POST = id(1);

const content: ApiContent = {
  title: 'Spring pantry',
  excerpt: 'Six blends.',
  body: [
    { type: 'paragraph', text: 'Spring is here.' },
    { type: 'image', imageId: id(9), alt: 'Jars', caption: null },
  ],
  coverImageId: null,
  coverAlt: null,
  seoTitle: null,
  seoDescription: null,
  authorDisplay: null,
  categoryId: null,
  tagIds: [],
  links: [],
  event: null,
};
const post = (over: Partial<PostDetail> = {}): PostDetail => ({
  id: POST,
  kind: 'product',
  slug: 'spring-pantry',
  ownerType: 'platform',
  sellerId: null,
  status: 'draft',
  open: {
    id: id(2),
    versionNo: 1,
    state: 'draft',
    content,
    editedByReviewer: false,
    updatedAt: '2026-10-27T03:20:00.000Z',
    decision: null,
    decisionNote: null,
  },
  rowVersion: 3,
  live: null,
  ...over,
});
const taxonomy: Taxonomy = {
  categories: [{ id: id(5), slug: 'pantry', names: { en: 'Pantry' } }],
  tags: [{ id: id(6), slug: 'spices', name: 'Spices' }],
};
const ok = <T,>(body: T): ApiResult<T> => ({ ok: true, status: 200, body });
const failed = (
  status: number,
  code: string,
  details?: ApiFailure['details'],
): ApiResult<never> => ({
  ok: false,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});

function serve(detail: PostDetail = post()) {
  call.mockImplementation((...args: unknown[]) => {
    const path = args[1];
    if (path === `blog/admin/posts/${POST}`) return Promise.resolve(ok(detail) as never);
    if (path === 'blog/admin/taxonomy') return Promise.resolve(ok(taxonomy) as never);
    if (String(path).endsWith('/draft-checks')) {
      return Promise.resolve(ok({ versionNo: 1, findings: [] }) as never);
    }
    if (String(path).startsWith('blog/admin/taxonomy/tags/pick?')) {
      const answer = { matches: [], exact: null, exactMergedFrom: null, similar: [], picked: [] };
      return Promise.resolve(ok(answer) as never);
    }
    return Promise.reject(new Error(`unexpected ${String(path)}`));
  });
}
function show(props: { canEdit?: boolean; canReview?: boolean; canUploadMedia?: boolean } = {}) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PostEditor
        postId={POST}
        canEdit={props.canEdit ?? true}
        canReview={props.canReview ?? false}
        canUploadMedia={props.canUploadMedia ?? true}
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
}
const writes = () => call.mock.calls.filter(([method]) => method !== 'GET');

describe('admin blog post editor', () => {
  beforeEach(() => {
    call.mockReset();
  });
  afterEach(cleanup);

  it('loads the working version and the taxonomy and shows them', async () => {
    serve();
    show();
    expect(await screen.findByDisplayValue('Spring pantry')).toBeTruthy();
    expect(screen.getByDisplayValue('spring-pantry')).toBeTruthy();
    expect(screen.getByText('All changes saved')).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Pantry' })).toBeTruthy();
    // Tags are a combobox: the picked ones as chips, the rest found by typing.
    expect(screen.getByRole('combobox', { name: 'Tags (0 of 10)' })).toBeTruthy();
    // The image block is edited: its picture, alt text and caption.
    expect(screen.getByDisplayValue('Jars')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Replace image, Block 2: Image' })).toBeTruthy();
  });

  it('saves the whole content and the address with PUT, and keeps the image block', async () => {
    serve();
    show();
    const title = await screen.findByLabelText('Title');
    fireEvent.change(title, { target: { value: 'Spring pantry 2' } });
    expect(screen.getByRole('region', { name: 'Unsaved changes' })).toBeTruthy();
    call.mockResolvedValueOnce(ok(post()));
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    const [method, path, body, csrf] = writes()[0]!;
    expect(method).toBe('PUT');
    expect(path).toBe(`blog/admin/posts/${POST}/draft`);
    expect(csrf).toBe('csrf-1');
    const sent = body as { content: ApiContent; slug: string };
    expect(sent.slug).toBe('spring-pantry');
    expect(sent.content.title).toBe('Spring pantry 2');
    expect(sent.content.body[1]).toEqual(content.body[1]);
    expect(sent.content.coverImageId).toBeNull();
  });

  it('shows the save bar only with a change; Discard puts the saved text back', async () => {
    serve();
    show();
    const title = await screen.findByLabelText<HTMLInputElement>('Title');
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    expect(screen.getByText('All changes saved')).toBeTruthy();
    fireEvent.change(title, { target: { value: 'Spring pantry 2' } });
    const asks = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(asks()).toBe(true);
    const bar = within(screen.getByRole('region', { name: 'Unsaved changes' }));
    fireEvent.click(bar.getByRole('button', { name: 'Discard' }));
    expect(title.value).not.toBe('Spring pantry 2');
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    expect(asks()).toBe(false);
    expect(writes()).toHaveLength(0);
  });

  it('adds, edits, moves and deletes text blocks', async () => {
    serve();
    show();
    await screen.findByLabelText('Title');
    fireEvent.click(screen.getByRole('button', { name: 'Add block at the end' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Heading' }));
    const heading = screen.getAllByLabelText('Text').at(-1)!;
    fireEvent.change(heading, { target: { value: 'Baharat' } });
    fireEvent.click(screen.getByRole('button', { name: 'More for block 3' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move block 3 up' }));
    const items = screen.getAllByRole('listitem').filter((li) => li.getAttribute('aria-label'));
    expect(items.map((li) => li.getAttribute('aria-label'))).toEqual([
      'Block 1: Paragraph',
      'Block 2: Heading',
      'Block 3: Image',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete block 2' }));
    await agree();
    expect(screen.queryByDisplayValue('Baharat')).toBeNull();
  });

  it('sends for review: saves first when there are changes, then submits', async () => {
    serve();
    show();
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'New title' } });
    call.mockResolvedValueOnce(ok(post())).mockResolvedValueOnce(ok(post({ status: 'in_review' })));
    fireEvent.click(screen.getByRole('button', { name: 'Send for review' }));
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes().map(([m, p]) => `${m} ${p}`)).toEqual([
      `PUT blog/admin/posts/${POST}/draft`,
      `POST blog/admin/posts/${POST}/submit`,
    ]);
  });

  it('shows the findings of a refused submit', async () => {
    serve();
    show();
    await screen.findByLabelText('Title');
    call.mockResolvedValueOnce(
      failed(422, 'blog.checks-failed', {
        findings: [
          { severity: 'error', code: 'cover-missing', path: 'coverImageId' },
          { severity: 'warning', code: 'price-in-text', path: 'body[0].text' },
        ],
      } as never),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Send for review' }));
    expect(await screen.findByText('Add a cover image. (coverImageId)')).toBeTruthy();
    expect(screen.getByText(/A price is typed into the text/u)).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/checks found problems/u);
  });

  it('marks the refused field and says a taken address is taken', async () => {
    serve();
    show();
    fireEvent.change(await screen.findByLabelText('Address'), { target: { value: 'taken-one' } });
    call.mockResolvedValueOnce(
      failed(400, 'validation.failed', { fields: [{ path: 'slug', code: 'taken' }] }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByLabelText('Address').getAttribute('aria-invalid')).toBe('true');
  });

  it('keeps the text after a conflict until the person reloads their version', async () => {
    serve();
    show();
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Mine' } });
    call.mockResolvedValueOnce(failed(409, 'conflict.stale'));
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(
      await screen.findByText(/changed in another tab or by someone else since/u),
    ).toBeTruthy();
    // Nothing is reloaded by itself: the text on screen stays.
    expect(screen.getByDisplayValue('Mine')).toBeTruthy();
    expect(writes()).toHaveLength(1);
    expect(writes()[0]![2]).toMatchObject({ baseRowVersion: 3 });
    fireEvent.click(screen.getByRole('button', { name: 'Reload their version' }));
    expect(await screen.findByDisplayValue('Spring pantry')).toBeTruthy();
    expect(writes()).toHaveLength(1);
  });

  it('maps a too-large refusal to its own message', () => {
    expect(editorProblemOf({ status: 413, code: 'request.too-large' }).key).toBe(
      'blog.editor.error.too-large',
    );
  });

  it('is read-only for a role without blog.post.edit, and for a post in review', async () => {
    serve();
    show({ canEdit: false });
    expect(await screen.findByText(/can read this post but not change it/u)).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Title').disabled).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Send for review' }).disabled,
    ).toBe(true);
    cleanup();
    serve(post({ status: 'in_review' }));
    show();
    expect(await screen.findByText(/in review and cannot be changed/u)).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Title').disabled).toBe(true);
  });

  it('runs the checks for a reviewer and lists the findings', async () => {
    serve();
    show({ canReview: true });
    await screen.findByLabelText('Title');
    call.mockResolvedValueOnce(
      ok({
        versionNo: 1,
        findings: [{ severity: 'error', code: 'category-missing', path: 'categoryId' }],
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Run checks' }));
    expect(await screen.findByText('Choose a category. (categoryId)')).toBeTruthy();
    expect(call).toHaveBeenCalledWith('GET', `blog/admin/posts/${POST}/checks`);
  });

  it('hides Run checks from a role that cannot review', async () => {
    serve();
    show({ canReview: false });
    await screen.findByLabelText('Title');
    expect(screen.queryByRole('button', { name: 'Run checks' })).toBeNull();
  });

  it('edits the live version when no new draft is open, and says a reviewer edited a draft', async () => {
    serve(post({ status: 'published', open: null, live: post().open }));
    show();
    expect(await screen.findByDisplayValue('Spring pantry')).toBeTruthy();
    cleanup();
    const detail = post();
    serve({ ...detail, open: { ...detail.open!, editedByReviewer: true } });
    show();
    expect(await screen.findByText(/A reviewer edited this version/u)).toBeTruthy();
  });

  it('shows a load error with a retry, and sends a rejected session to sign-in', async () => {
    call.mockResolvedValue(failed(500, 'x'));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(4));
    cleanup();
    const assign = vi.fn();
    vi.stubGlobal('location', { assign });
    call.mockReset();
    call.mockResolvedValue(failed(401, 'x'));
    show();
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
    vi.unstubAllGlobals();
  });

  it('renders text as plain text, never as markup', async () => {
    serve(
      post({
        open: { ...post().open!, content: { ...content, title: '<img src=x onerror=alert(1)>' } },
      }),
    );
    const { container } = show();
    await screen.findByDisplayValue('<img src=x onerror=alert(1)>');
    // The typed markup is text: no image element is made from it (the block's own thumbnail is).
    expect(container.querySelector('img[src="x"]')).toBeNull();
  });

  const eventPost = (live: boolean): PostDetail => {
    const event = {
      startsAt: '2026-11-15T07:00:00.000Z',
      endsAt: '2026-11-15T09:00:00.000Z',
      timeZone: 'Australia/Brisbane',
      attendance: 'offline',
      venueName: 'Hall',
      address: null,
      registrationUrl: null,
      eventStatus: 'scheduled',
      statusMessage: null,
    };
    const version = { ...post().open!, content: { ...content, event } };
    return post({
      kind: 'event',
      status: live ? 'published' : 'draft',
      open: live ? null : version,
      live: live ? { ...version, state: 'published' } : null,
    });
  };

  it('edits the event details on the clock of the event zone and saves them as typed', async () => {
    serve(eventPost(false));
    show();
    const starts = await screen.findByLabelText<HTMLInputElement>('Starts');
    expect(starts.value).toBe('2026-11-15T17:00');
    fireEvent.change(starts, { target: { value: '2026-11-15T18:30' } });
    fireEvent.change(screen.getByLabelText('Venue name'), { target: { value: ' Big hall ' } });
    call.mockResolvedValueOnce(ok(eventPost(false)));
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    const sent = writes()[0]![2] as { content: ApiContent };
    expect(sent.content.event).toEqual({
      startsAt: '2026-11-15T18:30',
      endsAt: '2026-11-15T19:00',
      timeZone: 'Australia/Brisbane',
      attendance: 'offline',
      venueName: 'Big hall',
      address: null,
      registrationUrl: null,
    });
  });

  it('starts an event post that has no details with the Market zone, and says which field failed', async () => {
    const empty = eventPost(false);
    serve({
      ...empty,
      open: { ...empty.open!, content: { ...content, event: null } },
    });
    show();
    const zoneField = await screen.findByLabelText<HTMLInputElement>('Time zone');
    expect(zoneField.value).toBe('Australia/Brisbane');
    expect(screen.getByText('All changes saved')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Venue name'), { target: { value: 'Hall' } });
    call.mockResolvedValueOnce(
      failed(400, 'validation.failed', {
        fields: [{ path: 'content.event.endsAt', code: 'before-start' }],
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('The end must be after the start.')).toBeTruthy();
  });

  it('shows no event form on a product post', async () => {
    serve();
    show();
    await screen.findByDisplayValue('Spring pantry');
    expect(screen.queryByLabelText('Starts')).toBeNull();
    expect(screen.queryByText('Event status')).toBeNull();
  });

  it('changes the status of a live event at once, with its note, and reads the post again', async () => {
    serve(eventPost(true));
    show();
    fireEvent.change(await screen.findByLabelText('Status'), { target: { value: 'cancelled' } });
    fireEvent.change(screen.getByLabelText(/Note for readers/u), { target: { value: ' Rain ' } });
    call.mockResolvedValueOnce(ok({}));
    fireEvent.click(screen.getByRole('button', { name: 'Change status' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    const [method, path, body, csrf] = writes()[0]!;
    expect(method).toBe('PUT');
    expect(path).toBe(`blog/admin/posts/${POST}/event-status`);
    expect(body).toEqual({ status: 'cancelled', message: 'Rain' });
    expect(csrf).toBe('csrf-1');
  });

  it('shows the reason when the note is refused, and offers no status change to a reader', async () => {
    serve(eventPost(true));
    show();
    fireEvent.change(await screen.findByLabelText('Status'), { target: { value: 'postponed' } });
    call.mockResolvedValueOnce(failed(422, 'blog.checks-failed'));
    fireEvent.click(screen.getByRole('button', { name: 'Change status' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    cleanup();
    serve(eventPost(true));
    show({ canEdit: false });
    await screen.findByLabelText('Status');
    expect(screen.queryByRole('button', { name: 'Change status' })).toBeNull();
  });

  it('shows the refusal text of a status note and keeps an unsaved draft when the status changes', async () => {
    serve(eventPost(true));
    show();
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Changed' } });
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'postponed' } });
    call.mockResolvedValueOnce(failed(422, 'blog.checks-failed'));
    fireEvent.click(screen.getByRole('button', { name: 'Change status' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/checks/iu);
    call.mockResolvedValueOnce(ok({}));
    call.mockResolvedValueOnce(ok(eventPost(true)));
    fireEvent.click(screen.getByRole('button', { name: 'Change status' }));
    await waitFor(() =>
      expect(call.mock.calls.filter(([m]) => m === 'GET').length).toBeGreaterThan(2),
    );
    expect(screen.getByDisplayValue('Changed')).toBeTruthy();
  });

  it('marks the venue optional only for an online event and shows a server reason under it', async () => {
    serve(eventPost(false));
    show();
    expect(await screen.findByLabelText('Venue name')).toBeTruthy();
    expect(screen.queryByLabelText(/Venue name \(optional\)/u)).toBeNull();
    fireEvent.change(screen.getByLabelText('Venue name'), { target: { value: '' } });
    call.mockResolvedValueOnce(
      failed(400, 'validation.failed', {
        fields: [{ path: 'content.event.venueName', code: 'required' }],
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('This is required.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('How people attend'), { target: { value: 'online' } });
    expect(screen.getByLabelText(/Venue name \(optional\)/u)).toBeTruthy();
  });

  it('disables the event form while the post is in review', async () => {
    const detail = eventPost(false);
    serve({ ...detail, status: 'in_review' });
    show();
    expect((await screen.findByLabelText<HTMLInputElement>('Starts')).disabled).toBe(true);
  });

  it('offers no status change on an archived event', async () => {
    serve({ ...eventPost(true), status: 'archived' });
    show();
    expect((await screen.findByLabelText<HTMLSelectElement>('Status')).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Change status' })).toBeNull();
  });
});
