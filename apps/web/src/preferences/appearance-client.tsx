'use client';

import { createContext, useContext, type ReactNode } from 'react';
import {
  DEFAULT_LOOK,
  PALETTE_TOKEN_NAMES,
  effectivePalette,
  paletteAttribute,
  paletteTokens,
  type Look,
} from './appearance.ts';
import { PALETTE_COOKIE, savePreference, type Palette } from './preferences.ts';

const LookContext = createContext<Look>(DEFAULT_LOOK);

// The look the page was rendered with, for code outside React (the account read in the store
// context). Set while the provider renders, so it is there before any later event.
let registered: Look = DEFAULT_LOOK;

/** Gives the admin's look (Appearance tab) to the buyer pages that offer palettes. */
export function AppearanceProvider({ look, children }: { look: Look; children: ReactNode }) {
  registered = look;
  return <LookContext.Provider value={look}>{children}</LookContext.Provider>;
}

export const useLook = (): Look => useContext(LookContext);

/**
 * Shows palette `code` now (as far as the admin still allows it) and keeps the choice for the next
 * visit. A custom palette writes its tokens on the root; any other choice removes them.
 */
export function applyPalette(code: Palette, look: Look = registered): void {
  const root = document.documentElement;
  const palette = effectivePalette(look, code);
  for (const name of PALETTE_TOKEN_NAMES) root.style.removeProperty(name);
  for (const [name, value] of Object.entries(paletteTokens(palette))) {
    root.style.setProperty(name, value);
  }
  // The cookie keeps what the buyer chose; the server decides again what is still allowed.
  savePreference(PALETTE_COOKIE, 'palette', code);
  const attribute = paletteAttribute(palette);
  if (attribute === undefined) delete root.dataset.palette;
  else root.dataset.palette = attribute;
}
