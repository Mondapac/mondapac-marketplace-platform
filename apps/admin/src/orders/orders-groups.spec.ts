import { describe, expect, it } from 'vitest';
import {
  GROUPS,
  groupCount,
  readLastTabs,
  startTab,
  tabForGroup,
  writeLastTab,
} from './orders-groups.ts';
import { TABS } from './orders-query.ts';
import { STAGE_CHIPS, STAGE_GROUPS, type OrderStageCounts } from './types.ts';

const COUNTS: OrderStageCounts = {
  all: 10,
  'needs-action': 0,
  'in-progress': 0,
  closed: 0,
  'awaiting-acceptance': 0,
  'pickup-waiting': 0,
  'courier-problems': 0,
  'cost-over-cap': 0,
  'awaiting-payment': 0,
  'to-prepare': 0,
  ready: 0,
  shipped: 0,
  delivered: 0,
  cancelled: 0,
  refunded: 0,
};

function store() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

describe('the groups of the Orders views bar', () => {
  it('hold exactly the API groups and chips, each chip once', () => {
    expect(GROUPS.map((group) => group.id)).toEqual([...STAGE_GROUPS, 'all']);
    const chips = GROUPS.flatMap((group) => group.tabs).filter((tab) => tab !== 'all');
    expect([...chips].sort()).toEqual([...STAGE_CHIPS].sort());
    expect([...TABS].sort()).toEqual(['all', ...STAGE_CHIPS].sort());
  });

  it('read a group count from the API and open the busiest chip', () => {
    const counts = { ...COUNTS, 'needs-action': 3, 'courier-problems': 3 };
    expect(groupCount(counts, 'needs-action')).toBe(3);
    expect(tabForGroup('needs-action', counts, null)).toBe('courier-problems');
    expect(tabForGroup('needs-action', counts, 'cost-over-cap')).toBe('cost-over-cap');
    // A last chip from another group is ignored; with nothing busy the first chip opens.
    expect(tabForGroup('closed', COUNTS, 'shipped')).toBe('delivered');
    expect(tabForGroup('all', null, null)).toBe('all');
  });

  it('start on Needs action only when it has orders', () => {
    expect(startTab(COUNTS, null)).toBe('all');
    expect(startTab({ ...COUNTS, 'needs-action': 1, 'awaiting-acceptance': 1 }, null)).toBe(
      'awaiting-acceptance',
    );
  });

  it('remember the chip last used in each group, and cope with bad storage', () => {
    const prefs = store();
    writeLastTab(prefs, 'k', 'refunded');
    writeLastTab(prefs, 'k', 'ready');
    expect(readLastTabs(prefs, 'k')).toEqual({ closed: 'refunded', 'in-progress': 'ready' });
    prefs.setItem('k', '{"closed":"nope","all":"all"}');
    expect(readLastTabs(prefs, 'k')).toEqual({ all: 'all' });
    prefs.setItem('k', 'not json');
    expect(readLastTabs(prefs, 'k')).toEqual({});
    expect(readLastTabs(null, 'k')).toEqual({});
  });
});
