import type { CallContext } from '@mondapac/shared-kernel';

/**
 * The languages a service area name may be written in (ADR-0057; design section 8, "Draft and
 * Published to write"): the Market's default language first, then every Draft and Published
 * language. Bound to the languages facade; an unreadable store answers the default alone.
 */
export interface AreaNameLanguages {
  writable(context: CallContext): Promise<readonly string[]>;
}

export const AREA_NAME_LANGUAGES = Symbol('AREA_NAME_LANGUAGES');
