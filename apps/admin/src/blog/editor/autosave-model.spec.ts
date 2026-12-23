// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  autosaves,
  dropLocal,
  keepLocal,
  localKey,
  offersRestore,
  readLocal,
  restoresOverNewer,
  savedAgo,
  wordCount,
} from './autosave-model.ts';
import type { ApiContent, PostDetail } from './types.ts';

const ME = 'acc-me';
const content: ApiContent = {
  title: 'Eid lunch',
  excerpt: 'A roast.',
  body: [{ type: 'paragraph', text: 'Goes in at nine.' }],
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
const post = (over: Partial<PostDetail> = {}, createdBy = ME): PostDetail => ({
  id: 'p1',
  kind: 'product',
  slug: 'eid-lunch',
  ownerType: 'platform',
  sellerId: null,
  status: 'draft',
  rowVersion: 4,
  open: {
    id: 'v1',
    versionNo: 1,
    state: 'draft',
    content,
    editedByReviewer: false,
    updatedAt: '2026-12-23T10:00:00.000Z',
    decision: null,
    decisionNote: null,
    people: { createdBy, submittedBy: null, decidedBy: null },
  },
  live: null,
  ...over,
});

afterEach(() => window.localStorage.clear());

describe('blog editor autosave model', () => {
  it('autosaves only an open draft this person wrote', () => {
    expect(autosaves(post(), ME, true)).toBe(true);
    expect(autosaves(post(), ME, false)).toBe(false);
    expect(autosaves(post({}, 'acc-other'), ME, true)).toBe(false);
    const open = post().open!;
    expect(autosaves(post({ open: { ...open, state: 'returned' } }), ME, true)).toBe(false);
    expect(autosaves(post({ open: null }), ME, true)).toBe(false);
    expect(autosaves(post({ status: 'archived' }), ME, true)).toBe(false);
  });

  it('says "Saved just now" for the first minute, then whole minutes', () => {
    const at = 1_000_000;
    expect(savedAgo(at, at + 59_000)).toEqual({ key: 'saved.now' });
    expect(savedAgo(at, at + 60_000)).toEqual({ key: 'saved.minutes', n: 1 });
    expect(savedAgo(at, at + 5 * 60_000 + 1)).toEqual({ key: 'saved.minutes', n: 5 });
  });

  it('keeps a copy in this browser and offers it back only when newer and different', () => {
    const copy = {
      content: { ...content, title: 'Eid lunch, longer' },
      slug: 'eid-lunch',
      base: 4,
      at: Date.parse('2026-12-23T10:05:00.000Z'),
    };
    expect(keepLocal('p1', copy)).toBe(true);
    expect(readLocal('p1')).toEqual(copy);
    expect(offersRestore(readLocal('p1'), post())).toBe(true);
    // Text the server never took is offered even when the server's version is newer.
    expect(offersRestore({ ...copy, at: Date.parse('2026-12-23T09:00:00Z') }, post())).toBe(true);
    // The same text: nothing to offer.
    expect(offersRestore({ ...copy, content }, post())).toBe(false);
    expect(restoresOverNewer(copy, copy.base)).toBe(false);
    expect(restoresOverNewer(copy, copy.base + 1)).toBe(true);
    dropLocal('p1');
    expect(readLocal('p1')).toBeNull();
    // A broken copy is ignored.
    window.localStorage.setItem(localKey('p1'), '{"content":1}');
    expect(readLocal('p1')).toBeNull();
  });

  it('counts the words a reader reads, as the API does', () => {
    expect(wordCount([])).toEqual({ words: 0, minutes: 1 });
    const many = Array.from({ length: 401 }, () => 'word').join(' ');
    expect(
      wordCount([
        { type: 'heading', level: 2, text: 'Two words' },
        { type: 'list', ordered: false, items: ['one', 'two three'] },
        { type: 'quote', text: 'Said it', attribution: 'Sara' },
        { type: 'image', imageId: 'i', alt: 'A jar', caption: null },
        { type: 'product_cards', productIds: ['x'] },
        { type: 'paragraph', text: many },
      ]),
    ).toEqual({ words: 2 + 3 + 3 + 2 + 401, minutes: 3 });
  });
});
