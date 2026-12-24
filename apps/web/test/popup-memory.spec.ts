import { describe, expect, it } from 'vitest';
import {
  firstAllowed,
  DEFAULT_REST_DAYS,
  KEEP_DAYS,
  keyOf,
  recordRest,
  REST_KEY,
  resting,
  mayShow,
  pruneMemory,
  readMemory,
  recordClicked,
  recordClosed,
  recordShown,
  type MemoryStore,
} from '../src/popup/popup-memory.ts';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 4);

function fakeStore(): MemoryStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
    get length() {
      return data.size;
    },
    key: (i) => [...data.keys()][i] ?? null,
  };
}

describe('what the browser remembers of a popup', () => {
  const rules = { restDays: 7, maxViews: 3 };

  it('shows a popup never seen', () => {
    expect(mayShow(readMemory(fakeStore(), 'a', NOW), rules, NOW)).toBe(true);
  });

  it('rests after a close and returns after the rest days', () => {
    const store = fakeStore();
    recordShown(store, 'a', NOW);
    recordClosed(store, 'a', NOW);
    expect(mayShow(readMemory(store, 'a', NOW + 6 * DAY), rules, NOW + 6 * DAY)).toBe(false);
    expect(mayShow(readMemory(store, 'a', NOW + 7 * DAY), rules, NOW + 7 * DAY)).toBe(true);
  });

  it('never returns after a close when the rest is "never again", or after the button', () => {
    const closed = fakeStore();
    recordClosed(closed, 'a', NOW);
    expect(
      mayShow(
        readMemory(closed, 'a', NOW + 99 * DAY),
        { ...rules, restDays: null },
        NOW + 99 * DAY,
      ),
    ).toBe(false);
    const clicked = fakeStore();
    recordClicked(clicked, 'a', NOW);
    expect(mayShow(readMemory(clicked, 'a', NOW + 99 * DAY), rules, NOW + 99 * DAY)).toBe(false);
  });

  it('stops at the most views', () => {
    const store = fakeStore();
    for (let i = 0; i < 3; i += 1) recordShown(store, 'a', NOW);
    expect(mayShow(readMemory(store, 'a', NOW), rules, NOW)).toBe(false);
  });

  it('treats a broken value or a missing store as no memory, and prunes past keys only', () => {
    const store = fakeStore();
    store.data.set(keyOf('bad'), '{nope');
    expect(readMemory(store, 'bad', NOW).views).toBe(0);
    expect(readMemory(null, 'a', NOW).views).toBe(0);
    recordShown(store, 'old', NOW - (KEEP_DAYS + 1) * DAY);
    recordShown(store, 'fresh', NOW);
    store.data.set('other-key', 'x');
    pruneMemory(store, NOW);
    expect([...store.data.keys()].sort()).toEqual([keyOf('fresh'), 'other-key']);
  });

  it('survives a store that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
      removeItem: () => undefined,
      length: 0,
      key: () => null,
    } satisfies MemoryStore;
    expect(() => recordShown(broken, 'a', NOW)).not.toThrow();
    expect(readMemory(broken, 'a', NOW).views).toBe(0);
  });
});

describe('the rest after any close and the ranked answer', () => {
  const rules = { restDays: 7, maxViews: 3 };
  const a = { id: 'a', ...rules };
  const b = { id: 'b', ...rules };
  const c = { id: 'c', ...rules };

  it('rests every popup for 2 days after any close, and not before the first close', () => {
    const store = fakeStore();
    expect(DEFAULT_REST_DAYS).toBe(2);
    expect(resting(store, NOW, 2)).toBe(false);
    recordRest(store, NOW);
    expect(resting(store, NOW + 2 * DAY - 1, 2)).toBe(true);
    expect(resting(store, NOW + 2 * DAY, 2)).toBe(false);
    // The Market's setting decides at every look: 0 days ends the rest at once, 30 makes it longer.
    expect(resting(store, NOW, 0)).toBe(false);
    expect(resting(store, NOW + 30 * DAY - 1, 30)).toBe(true);
  });

  it('does not trust a broken or far-future rest key, and survives pruning', () => {
    const store = fakeStore();
    store.setItem(REST_KEY, 'not json');
    expect(resting(store, NOW, 2)).toBe(false);
    store.setItem(REST_KEY, JSON.stringify({ closedAt: NOW + 365 * DAY }));
    expect(resting(store, NOW, 2)).toBe(false);
    recordRest(store, NOW);
    pruneMemory(store, NOW);
    expect(store.getItem(REST_KEY)).not.toBeNull();
    expect(resting(null, NOW, 2)).toBe(false);
  });

  it('takes the first popup the memory allows, in rank order', () => {
    const store = fakeStore();
    expect(firstAllowed([a, b, c], store, NOW, 2)?.id).toBe('a');
    recordClosed(store, 'a', NOW);
    recordClicked(store, 'b', NOW);
    expect(firstAllowed([a, b, c], store, NOW, 2)?.id).toBe('c');
    for (let i = 0; i < 3; i += 1) recordShown(store, 'c', NOW);
    expect(firstAllowed([a, b, c], store, NOW, 2)).toBeNull();
    expect(firstAllowed([], store, NOW, 2)).toBeNull();
  });

  it('takes none during the global rest', () => {
    const store = fakeStore();
    recordRest(store, NOW);
    expect(firstAllowed([a, b], store, NOW + DAY, 2)).toBeNull();
    expect(firstAllowed([a, b], store, NOW + 3 * DAY, 2)?.id).toBe('a');
  });
});
