'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CHECKOUT_PATH, menuPathOf } from '../storefront/mega-menu-path.ts';
import {
  noMegaMenu,
  unknownMegaMenu,
  type MegaMenu,
  type MegaMenuAnswer,
} from '../storefront/mega-menu.ts';

const NONE = noMegaMenu('/');

/**
 * The mega menu of the page on screen. The server's answer serves the first page, and every page
 * while no page has a choice of its own. Otherwise the browser asks for each page it moves to and
 * keeps the menu it shows until the answer is there, so the bar never empties in between; an answer
 * for a page already left is dropped. A failed read draws no bar and is asked again on the next page.
 */
export function useMegaMenu(initial: MegaMenuAnswer = NONE): MegaMenu | null {
  const path = menuPathOf(usePathname());
  const [held, setHeld] = useState({ from: initial, answer: initial });
  // The root layout was rendered again (a refresh, another language): its answer is the newest.
  if (held.from !== initial) setHeld({ from: initial, answer: initial });
  const { answer } = held;
  const checkout = path === CHECKOUT_PATH;
  const ask = !checkout && answer.varies && answer.path !== path;

  useEffect(() => {
    if (!ask) return;
    const controller = new AbortController();
    const show = (next: MegaMenuAnswer) => {
      if (!controller.signal.aborted) setHeld((current) => ({ ...current, answer: next }));
    };
    void (async () => {
      try {
        const response = await fetch(`/api/mega-menu?path=${encodeURIComponent(path)}`, {
          signal: controller.signal,
          headers: { accept: 'application/json' },
        });
        show(response.ok ? ((await response.json()) as MegaMenuAnswer) : unknownMegaMenu(path));
      } catch {
        show(unknownMegaMenu(path));
      }
    })();
    return () => controller.abort();
  }, [ask, path]);

  return checkout ? null : answer.menu;
}
