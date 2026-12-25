import type { CallContext } from '@mondapac/shared-kernel';

/**
 * The languages of a panel, for a module that may not import `languages` (identity imports no module,
 * ADR-0018 decision 4), bound by the `languages` module (ADR-0068 decision 4). English first, then
 * the languages published on that panel; English alone when they cannot be read, never an error.
 */
export interface PanelLanguages {
  publishedOn(context: CallContext, panel: 'admin' | 'seller'): Promise<readonly string[]>;
}

export const PANEL_LANGUAGES = Symbol('PANEL_LANGUAGES');
