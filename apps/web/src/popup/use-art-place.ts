import { useLayoutEffect, useState } from 'react';

/** Where the picture of a sign-up form stands: beside it, above it, or nowhere (the text look). */
export type ArtPlace = 'side' | 'top' | null;

/** Two columns from 760 by 560 pixels; a picture above the form only on a screen 700 high. */
const SIDE = [760, 560] as const;
const TOP_HIGH = 700;
const PX_PER_EM = 16;

/**
 * The place the window has room for. In `em`, so a larger default text of the browser counts like a
 * smaller window, as the site's own text scale does: the form comes first, and the picture only
 * where it leaves room. A phone held sideways or a page at 200% has the room for neither, and above the
 * form the buyer's own "Large" text comes before a picture, as on the other popups. Null until it is known, and in a browser without `matchMedia`.
 */
export function useArtPlace(wanted: boolean): ArtPlace {
  const [place, setPlace] = useState<ArtPlace>(null);
  // Before the first paint, so the window never opens in one look and turns into the other.
  useLayoutEffect(() => {
    if (!wanted || typeof window.matchMedia !== 'function') return;
    const root = document.documentElement;
    const scale = Number(getComputedStyle(root).getPropertyValue('--sf-text-scale')) || 1;
    const em = (px: number) => `${(px * scale) / PX_PER_EM}em`;
    const side = window.matchMedia(`(min-width: ${em(SIDE[0])}) and (min-height: ${em(SIDE[1])})`);
    const wide = window.matchMedia(`(min-width: ${em(SIDE[0])})`);
    const high = window.matchMedia(`(min-height: ${em(TOP_HIGH)})`);
    const all = [side, wide, high];
    const read = () => {
      const above = !wide.matches && high.matches && root.dataset.textSize !== 'large';
      setPlace(side.matches ? 'side' : above ? 'top' : null);
    };
    read();
    for (const each of all) each.addEventListener('change', read);
    return () => {
      for (const each of all) each.removeEventListener('change', read);
    };
  }, [wanted]);
  return wanted ? place : null;
}
