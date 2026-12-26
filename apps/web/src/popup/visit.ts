// What this browser tab remembers of the visit, for the popup and Google One Tap: how many pages it
// had and whether somebody was logged in. Session storage, so it ends with the tab.

const PAGE_COUNT = 'mp-popup-pages';
/** Somebody was logged in during this visit: no sign-up form for the rest of it, also after a log-out. */
const MEMBER_FLAG = 'mp-popup-member';

export const visitStore = (): Storage | null => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

/** Counts this page view in the visit; the first page of a visit is 1. */
export function countPage(): number {
  const store = visitStore();
  try {
    const next = Number(store?.getItem(PAGE_COUNT) ?? '0') + 1;
    store?.setItem(PAGE_COUNT, String(next));
    return next;
  } catch {
    return 1;
  }
}

/** The pages counted so far; 0 where nothing can be remembered. */
export const pagesOfVisit = (): number => Number(visitStore()?.getItem(PAGE_COUNT) ?? '0') || 0;

export const memberThisVisit = (): boolean => visitStore()?.getItem(MEMBER_FLAG) === '1';

export function rememberMember(): void {
  try {
    visitStore()?.setItem(MEMBER_FLAG, '1');
  } catch {
    // Without session storage the visit has no memory.
  }
}
