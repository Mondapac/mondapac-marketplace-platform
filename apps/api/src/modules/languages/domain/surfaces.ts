import { panelOfKey, type Panel } from '@mondapac/translation-kit';
import type { KeyKind } from './translation';

// The three surfaces a language is published on (ADR-0068 decision 4). `site` is the buyer site with
// its mails and its pages; each panel is on its own. Pure: no I/O.

export const LANGUAGE_SURFACES = ['site', 'seller-panel', 'admin-panel'] as const;
export type LanguageSurface = (typeof LANGUAGE_SURFACES)[number];

/** The surfaces that are a panel: their texts are private. */
export const PANEL_SURFACES = ['seller-panel', 'admin-panel'] as const;
export type PanelSurface = (typeof PANEL_SURFACES)[number];

/** What a panel shows without a published language, whatever the Market's default is (ADR-0068). */
export const PANEL_DEFAULT_LANGUAGE = 'en';

const KINDS: Readonly<Record<LanguageSurface, readonly KeyKind[]>> = {
  site: ['site', 'email', 'page'],
  'seller-panel': ['seller'],
  'admin-panel': ['admin'],
};

/** The kinds of the texts that together are a surface. */
export const kindsOfSurface = (surface: LanguageSurface): readonly KeyKind[] => KINDS[surface];

/** The one kind of a panel's texts. */
export const panelKind = (surface: PanelSurface): Panel =>
  surface === 'seller-panel' ? 'seller' : 'admin';

export const surfaceOfPanel = (panel: Panel): PanelSurface =>
  panel === 'seller' ? 'seller-panel' : 'admin-panel';

/** Where a text is shown. A key's prefix and its kind say the same (CHECK on `translation_keys`). */
export function surfaceOfKey(key: string): LanguageSurface {
  const panel = panelOfKey(key);
  return panel === null ? 'site' : surfaceOfPanel(panel);
}

export const parseSurface = (value: unknown): LanguageSurface | null =>
  LANGUAGE_SURFACES.find((surface) => surface === value) ?? null;

export const parsePanelSurface = (value: unknown): PanelSurface | null =>
  PANEL_SURFACES.find((surface) => surface === value) ?? null;
