'use client';

import { useEffect, useState } from 'react';

/** The tab on show, kept in the address (`?tab=`) so a direct link and the browser's Back work. */
export function useTab<Tab extends string>(
  initial: string | null,
  parse: (value: string | null) => Tab,
): readonly [Tab, (next: Tab) => void] {
  const [tab, setTab] = useState<Tab>(() => parse(initial));
  useEffect(() => {
    const onPop = () => setTab(parse(new URL(window.location.href).searchParams.get('tab')));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [parse]);
  const choose = (next: Tab) => {
    if (next === tab) return;
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', next);
    window.history.pushState(window.history.state, '', `${url.pathname}${url.search}`);
  };
  return [tab, choose];
}
