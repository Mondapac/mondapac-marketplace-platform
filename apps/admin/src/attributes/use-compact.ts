'use client';

import { useEffect, useState } from 'react';

/** Below 1024 px a row of the attribute table becomes a card (the panel's side menu takes room). */
const COMPACT_QUERY = '(max-width: 1023.98px)';

/** True on a phone or tablet width. False on the server and where `matchMedia` is missing. */
export function useCompact(): boolean {
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(COMPACT_QUERY);
    const update = () => setCompact(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return compact;
}
