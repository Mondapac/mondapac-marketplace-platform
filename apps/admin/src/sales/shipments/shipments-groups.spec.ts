import { describe, expect, it } from 'vitest';
import {
  groupCount,
  groupOfTab,
  readLastTabs,
  startTab,
  tabForGroup,
  writeLastTab,
} from './shipments-groups.ts';
import type { ShipmentCounts } from './shipments-types.ts';

const counts = (over: Partial<ShipmentCounts> = {}): ShipmentCounts => ({
  awaitingAcceptance: 0,
  costOverCap: 0,
  toPrepare: 0,
  ready: 0,
  pickupWaiting: 0,
  shipped: 0,
  delivered: 0,
  cancelled: 0,
  refunded: 0,
  attention: 0,
  ...over,
});

const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
};

describe('Shipments groups', () => {
  it('places every tab in one group', () => {
    expect(groupOfTab('attention')).toBe('needs-action');
    expect(groupOfTab('ready')).toBe('in-progress');
    expect(groupOfTab('refunded')).toBe('closed');
    expect(groupOfTab('all')).toBe('all');
  });

  it('sums the stages of a group, pickups waiting and courier problems included', () => {
    const c = counts({ awaitingAcceptance: 2, pickupWaiting: 3, attention: 4, ready: 5 });
    expect(groupCount(c, 'needs-action')).toBe(9);
    expect(groupCount(c, 'in-progress')).toBe(5);
  });

  it('opens the last tab, else the first with rows, else the first', () => {
    const c = counts({ cancelled: 1 });
    expect(tabForGroup('closed', c, 'refunded')).toBe('refunded');
    expect(tabForGroup('closed', c, null)).toBe('cancelled');
    expect(tabForGroup('closed', counts(), null)).toBe('delivered');
    expect(tabForGroup('closed', c, 'ready')).toBe('cancelled');
    expect(tabForGroup('all', c, null)).toBe('all');
  });

  it('starts on Needs action, or All when its three queues are empty', () => {
    expect(startTab(counts({ pickupWaiting: 1 }), null)).toBe('pickup-waiting');
    expect(startTab(counts({ ready: 9 }), null)).toBe('all');
    expect(startTab(counts({ attention: 1, awaitingAcceptance: 1 }), 'attention')).toBe(
      'attention',
    );
  });

  it('keeps the last tab per group, and ignores a bad or missing store', () => {
    const store = memory();
    writeLastTab(store, 'k', 'cancelled');
    writeLastTab(store, 'k', 'ready');
    expect(readLastTabs(store, 'k')).toEqual({ closed: 'cancelled', 'in-progress': 'ready' });
    store.setItem('k', '{"closed":"ready"}');
    expect(readLastTabs(store, 'k')).toEqual({});
    store.setItem('k', 'not json');
    expect(readLastTabs(store, 'k')).toEqual({});
    expect(readLastTabs(null, 'k')).toEqual({});
    expect(() => writeLastTab(null, 'k', 'ready')).not.toThrow();
  });
});
