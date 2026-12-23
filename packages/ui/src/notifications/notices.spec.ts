import { describe, expect, it } from 'vitest';
import {
  badgeCount,
  HEARD_NONE,
  laterNotice,
  noticeToRing,
  pendingRingOf,
  type RingGroup,
} from './notices.ts';

const URGENT: RingGroup = { id: 'urgent', kinds: new Set(['admin.cap']), onByDefault: true };
const ORDERS: RingGroup = {
  id: 'sound',
  kinds: new Set(['seller.order-paid']),
  onByDefault: true,
};
const GROUPS = [URGENT, ORDERS];
const OLD = '0190a000-0000-7000-8000-000000000001';
const NEW = '0190a000-0000-7000-8000-000000000002';
const NEWEST = '0190a000-0000-7000-8000-000000000003';
const order = (id: string) => ({ id, kind: 'seller.order-paid' });
const rung = (...args: Parameters<typeof noticeToRing>) => noticeToRing(...args)?.notice.id;

describe('badgeCount', () => {
  it('shows nothing at 0, the count up to 99 and "99+" above', () => {
    expect(badgeCount(0)).toBe('');
    expect(badgeCount(-1)).toBe('');
    expect(badgeCount(1)).toBe('1');
    expect(badgeCount(99)).toBe('99');
    expect(badgeCount(100)).toBe('99+');
    expect(badgeCount(4000)).toBe('99+');
  });
});

describe('noticeToRing', () => {
  it('rings for an order newer than the last one heard', () => {
    expect(rung([order(NEW)], OLD, GROUPS)).toBe(NEW);
    expect(rung([order(NEW)], HEARD_NONE, GROUPS)).toBe(NEW);
  });

  it('does not ring twice for the same notice, nor for an older one after a read', () => {
    expect(noticeToRing([order(NEW)], NEW, GROUPS)).toBeNull();
    expect(noticeToRing([order(OLD)], NEW, GROUPS)).toBeNull();
  });

  it('does not ring on the first poll of a device, for nothing, or for a silent kind', () => {
    expect(noticeToRing([order(NEW)], null, GROUPS)).toBeNull();
    expect(noticeToRing([], OLD, GROUPS)).toBeNull();
    expect(noticeToRing([{ id: NEW, kind: 'seller.stock-low' }], OLD, GROUPS)).toBeNull();
    expect(noticeToRing([order(NEW)], OLD, [])).toBeNull();
  });

  it('picks the most urgent group, then the newest notice, whatever the order', () => {
    const cap = { id: NEW, kind: 'admin.cap' };
    expect(rung([order(NEWEST), cap], OLD, GROUPS)).toBe(NEW);
    expect(rung([order(NEW), order(NEWEST)], OLD, GROUPS)).toBe(NEWEST);
    // The urgent one was heard already: the order still rings.
    expect(rung([order(NEWEST), cap], NEW, GROUPS)).toBe(NEWEST);
  });

  it('compares ids without regard to case', () => {
    expect(rung([order(NEW.toUpperCase())], OLD, GROUPS)).toBe(NEW.toUpperCase());
    expect(noticeToRing([order(NEW.toUpperCase())], NEW, GROUPS)).toBeNull();
  });
});

describe('pendingRingOf', () => {
  it('reads back a stored repeat, and takes anything else for none', () => {
    const pending = { id: NEW, kind: 'admin.cap', left: 2, at: 5 };
    expect(pendingRingOf(JSON.stringify(pending))).toEqual(pending);
    for (const bad of [null, '', 'x', 'null', '{}', JSON.stringify({ ...pending, left: 0 })]) {
      expect(pendingRingOf(bad)).toBeNull();
    }
  });
});

describe('laterNotice', () => {
  it('keeps the later id, and a mark that sorts first when nothing was unread', () => {
    expect(laterNotice(NEW, OLD)).toBe(NEW);
    expect(laterNotice(OLD, NEW)).toBe(NEW);
    expect(laterNotice(null, OLD)).toBe(OLD);
    expect(laterNotice(NEW, null)).toBe(NEW);
    expect(laterNotice(null, null)).toBe(HEARD_NONE);
    expect(HEARD_NONE < OLD).toBe(true);
  });
});
