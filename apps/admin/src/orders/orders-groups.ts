// The groups of the Orders views bar (display only: every group is a list of the stage chips, so
// the API, the saved filters and the export are unchanged). A group opens the chip the admin used
// last in it, else its first chip that has orders, else its first chip. The same pattern as the
// Shipments bar (shipments-groups.ts); the counts are orders, from the API's `stages`.

import type { PrefsStore } from '@mondapac/ui';
import type { Tab } from './orders-query.ts';
import type { OrderStageCounts } from './types.ts';

export const GROUPS = [
  {
    id: 'needs-action',
    tabs: ['awaiting-acceptance', 'pickup-waiting', 'courier-problems', 'cost-over-cap'],
    chips: true,
  },
  { id: 'in-progress', tabs: ['awaiting-payment', 'to-prepare', 'ready', 'shipped'], chips: true },
  { id: 'closed', tabs: ['delivered', 'cancelled', 'refunded'], chips: true },
  { id: 'all', tabs: ['all'], chips: false },
] as const satisfies readonly {
  readonly id: string;
  readonly tabs: readonly Tab[];
  readonly chips: boolean;
}[];

export type GroupId = (typeof GROUPS)[number]['id'];

export const groupOfTab = (tab: Tab): GroupId | null =>
  GROUPS.find((group) => (group.tabs as readonly Tab[]).includes(tab))?.id ?? null;

/** The count of a chip, or of All (every order of the Market). */
export const tabCount = (counts: OrderStageCounts, tab: Tab): number => counts[tab];

/** The count the API gives a group (orders with a part in any of its chips). */
export const groupCount = (counts: OrderStageCounts, id: GroupId): number => counts[id];

/** The tab a group opens. */
export function tabForGroup(id: GroupId, counts: OrderStageCounts | null, last: Tab | null): Tab {
  const group = GROUPS.find((value) => value.id === id) ?? GROUPS[0];
  const tabs = group.tabs as readonly Tab[];
  if (last !== null && tabs.includes(last)) return last;
  const busy = counts === null ? undefined : tabs.find((tab) => tabCount(counts, tab) > 0);
  return busy ?? tabs[0] ?? 'all';
}

/** Where the page opens with no link: Needs action, or All when it has no orders. */
export function startTab(counts: OrderStageCounts, last: Tab | null): Tab {
  return groupCount(counts, 'needs-action') > 0 ? tabForGroup('needs-action', counts, last) : 'all';
}

/** The tab last used in each group, by group id (this browser; storage may be missing). */
export function readLastTabs(store: PrefsStore | null, key: string): Partial<Record<GroupId, Tab>> {
  try {
    const raw = store?.getItem(key) ?? null;
    const value: unknown = raw === null ? null : JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return {};
    const out: Partial<Record<GroupId, Tab>> = {};
    for (const group of GROUPS) {
      const tab = (value as Record<string, unknown>)[group.id];
      if ((group.tabs as readonly unknown[]).includes(tab)) out[group.id] = tab as Tab;
    }
    return out;
  } catch {
    return {};
  }
}

export function writeLastTab(store: PrefsStore | null, key: string, tab: Tab): void {
  const id = groupOfTab(tab);
  if (id === null) return;
  try {
    store?.setItem(key, JSON.stringify({ ...readLastTabs(store, key), [id]: tab }));
  } catch {
    // A convenience only.
  }
}
