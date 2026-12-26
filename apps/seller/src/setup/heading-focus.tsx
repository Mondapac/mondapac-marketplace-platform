'use client';

import { PageHeader } from '@mondapac/ui';
import { useEffect, useRef } from 'react';

// Set when a setup page is about to be replaced by the next one; read once, by the heading that
// arrives. Kept outside React because the two pages share no parent that stays.
let waiting = false;

/** The next setup heading takes the focus, if nothing else holds it by then. */
export function expectNextHeading(): void {
  waiting = true;
}

/**
 * The heading of a setup page. When the page takes the place of the wait page or of the step before,
 * the control that had the focus is gone and the focus is on the body: it moves to the new h1, so
 * the next page is read out. Someone who is elsewhere by then (the menu, the help) stays there.
 */
export function SetupHeading({ title }: { readonly title: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!waiting) return;
    waiting = false;
    const active = document.activeElement;
    if (active === null || active === document.body) heading.current?.focus();
  }, []);
  return <PageHeader title={title} headingRef={heading} />;
}
