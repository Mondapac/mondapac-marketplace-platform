import type { CallContext } from '@mondapac/shared-kernel';

/** The languages an email may be written in: the Market's default first, then the others. */
export interface TextLanguages {
  writable(context: CallContext): Promise<readonly string[]>;
}

export const TEXT_LANGUAGES = Symbol('TEXT_LANGUAGES');
