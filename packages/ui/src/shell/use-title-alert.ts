'use client';

import { useEffect } from 'react';

/**
 * Puts `alert` in front of the browser tab's title while it is not null ("(1) New order · Orders"),
 * so that a tab in the background shows it. The page's own title stays behind it, also after
 * moving to another page, and comes back when the alert ends.
 */
export function useTitleAlert(alert: string | null): void {
  useEffect(() => {
    if (alert === null) return undefined;
    const prefix = `${alert} · `;
    const show = () => {
      if (!document.title.startsWith(prefix)) document.title = `${prefix}${document.title}`;
    };
    show();
    // A new page replaces the title.
    const observer = new MutationObserver(show);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      if (document.title.startsWith(prefix)) document.title = document.title.slice(prefix.length);
    };
  }, [alert]);
}
