import type { CallContext } from '@mondapac/shared-kernel';

/**
 * The languages the users of a panel may choose: English, then every language published on that
 * panel (ADR-0068 decision 4). Bound to the platform's `PANEL_LANGUAGES`; an unreadable store answers
 * English alone.
 */
export interface PanelLanguageChoices {
  published(context: CallContext, panel: 'admin' | 'seller'): Promise<readonly string[]>;
}

export const PANEL_LANGUAGE_CHOICES = Symbol('PANEL_LANGUAGE_CHOICES');
