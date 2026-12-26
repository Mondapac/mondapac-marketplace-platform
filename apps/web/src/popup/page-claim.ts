import { useSyncExternalStore } from 'react';

// Popups win over Google One Tap (guest sign-up PR 4.1c): the popup of the page claims it while it
// is not known yet whether there is one, while one waits to open by itself, and once one was shown,
// also after it was closed. A browser of the comparison group that never sees the sign-up form
// claims the page at the same moments, so One Tap comes alike in both groups.

let claimed = false;
const listeners = new Set<() => void>();

export function claimPage(on: boolean): void {
  if (claimed === on) return;
  claimed = on;
  for (const tell of listeners) tell();
}

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};

/** Whether the page belongs to a popup now. */
export const usePageClaimed = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => claimed,
    () => false,
  );
