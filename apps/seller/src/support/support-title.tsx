'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

const Title = createContext<{
  readonly title: string | null;
  readonly setTitle: (title: string | null) => void;
}>({ title: null, setTitle: () => undefined });

export function SupportTitleProvider({ children }: { readonly children: ReactNode }) {
  const [title, setTitle] = useState<string | null>(null);
  return <Title.Provider value={{ title, setTitle }}>{children}</Title.Provider>;
}

/** The heading of the page (its h1): `first`, until the page is in a state with its own title. */
export function SupportTitle({ first }: { readonly first: string }) {
  const { title } = useContext(Title);
  const ref = useRef<HTMLSpanElement>(null);
  // A state reached without a page load: focus on its title says it to assistive technology. The
  // title the page came with needs none.
  useEffect(() => {
    if (title !== null && title !== first) ref.current?.focus();
  }, [title, first]);
  return (
    <span ref={ref} tabIndex={-1} className="outline-none">
      {title ?? first}
    </span>
  );
}

/** Gives the page the title of the state it is in, or its own title again (null). */
export function useSupportTitle(title: string | null): void {
  const { setTitle } = useContext(Title);
  useEffect(() => setTitle(title), [title, setTitle]);
}
