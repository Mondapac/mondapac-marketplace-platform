import {
  modulePath,
  slotModulesPath,
  slotOrderPath,
  type PageDetail,
  type Placement,
} from './page-types.ts';
import type { usePageCommand } from './use-page-command.ts';

// The page half of a conversion (Convert to showcase, Convert to slider): the new module takes the
// old one's place in the page draft and the old one leaves it. Each step is one write; if one fails
// the earlier ones stay, and another try carries on from what `progress` says was done.

export type SwapStep = 'place' | 'order' | 'remove';

/** What the tries so far have done; kept by the dialog across tries. */
export interface SwapProgress {
  /** The slot's module ids before the first try, so the new module takes the old one's place. */
  order: string[] | null;
  ordered: boolean;
}

export const newSwapProgress = (): SwapProgress => ({ order: null, ordered: false });

/**
 * Puts `body` into the slot in place of `placement`. `holds` finds the new module once it is there
 * (a retry never adds it twice). Answers the step that failed, or null when the swap is done.
 */
export async function swapModule({
  page,
  pageRef,
  slot,
  placement,
  body,
  holds,
  command,
  onPage,
  progress,
}: {
  /** The page as the last answer left it. */
  readonly page: PageDetail;
  readonly pageRef: string;
  readonly slot: string;
  readonly placement: Placement;
  readonly body: { readonly module: string; readonly config: Record<string, unknown> };
  readonly holds: (entry: Placement) => boolean;
  readonly command: ReturnType<typeof usePageCommand>;
  readonly onPage: (page: PageDetail) => void;
  readonly progress: SwapProgress;
}): Promise<SwapStep | null> {
  let current = page;
  const slotOf = (from: PageDetail) => from.draft.placements[slot] ?? [];
  if (progress.order === null) progress.order = slotOf(current).map((entry) => entry.id);
  const room = page.slots.find((entry) => entry.key === slot)?.max ?? Number.POSITIVE_INFINITY;
  const oldHere = () => slotOf(current).some((entry) => entry.id === placement.id);
  const removeOld = async (): Promise<boolean> => {
    const removed = await command.run('DELETE', modulePath(pageRef, slot, placement.id));
    if (removed === null || !removed.ok) return false;
    onPage(removed.page);
    current = removed.page;
    return true;
  };
  let added = slotOf(current).find(holds);
  if (added === undefined) {
    // A place that holds as many as it takes (the home category strip takes one) has no room for
    // the new module beside the old one: the old one goes first.
    if (slotOf(current).length >= room && oldHere() && !(await removeOld())) return 'remove';
    const before = slotOf(current).map((entry) => entry.id);
    // The new module keeps the old one's switch: a row the admin turned off stays off.
    const placed = await command.run('POST', slotModulesPath(pageRef, slot), {
      ...body,
      enabled: placement.enabled,
    });
    if (placed === null || !placed.ok) return 'place';
    onPage(placed.page);
    current = placed.page;
    added = slotOf(current).find((entry) => !before.includes(entry.id));
  }
  if (added === undefined) return 'place';
  const addedId = added.id;
  if (!progress.ordered) {
    const wanted = progress.order
      .map((id) => (id === placement.id ? addedId : id))
      .filter((id) => slotOf(current).some((entry) => entry.id === id));
    const rest = slotOf(current)
      .map((entry) => entry.id)
      .filter((id) => !wanted.includes(id));
    const ids = [...wanted, ...rest];
    if (ids.length > 1) {
      const ordered = await command.run('PUT', slotOrderPath(pageRef, slot), {
        placementIds: ids,
      });
      if (ordered === null || !ordered.ok) return 'order';
      onPage(ordered.page);
      current = ordered.page;
    }
    progress.ordered = true;
  }
  if (oldHere() && !(await removeOld())) return 'remove';
  return null;
}
