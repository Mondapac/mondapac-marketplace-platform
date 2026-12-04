// The groups of the Shipments views bar (display only: every group is a list of the existing
// tabs, so the API, the saved filters and the export are unchanged). A group opens the tab the
// admin used last in it, else its first tab that has rows, else its first tab.

import type { PrefsStore } from '@mondapac/ui';
import { tabCount, type ShipmentCounts, type Tab } from './shipments-types.ts';

export const GROUPS = [
  {
    id: 'needs-action',
    tabs: ['awaiting-acceptance', 'pickup-waiting', 'attention', 'cost-over-cap'],
    chips: true,
  },
  { id: 'in-progress', tabs: ['to-prepare', 'ready', 'shipped'], chips: true },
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

/** The sum of a group's tabs. The sums need not match All: Pickup waiting is inside Ready. */
export function groupCount(counts: ShipmentCounts, id: GroupId): number {
  const group = GROUPS.find((value) => value.id === id);
  return (group?.tabs ?? []).reduce((sum, tab) => sum + tabCount(counts, tab), 0);
}

/** The tab a group opens. */
export function tabForGroup(id: GroupId, counts: ShipmentCounts | null, last: Tab | null): Tab {
  const group = GROUPS.find((value) => value.id === id) ?? GROUPS[0];
  const tabs = group.tabs as readonly Tab[];
  if (last !== null && tabs.includes(last)) return last;
  const busy = counts === null ? undefined : tabs.find((tab) => tabCount(counts, tab) > 0);
  return busy ?? tabs[0] ?? 'all';
}

/** Where the page opens with no link: Needs action, or All when its three queues are empty. */
export function startTab(counts: ShipmentCounts, last: Tab | null): Tab {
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
