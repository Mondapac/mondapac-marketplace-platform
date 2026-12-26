import type { CallContext } from '@mondapac/shared-kernel';
import type { LegalPageEnglish } from '../../../../platform/languages/legal-page-english';
import type { LegalPage } from '../../domain/publish-gate';

export type { LegalPageEnglish };

/** What each legal page shows now; null for one that is not published. */
export type LegalPagesNow = Readonly<Record<LegalPage, LegalPageEnglish | null>>;

/**
 * The published English of the Market's legal pages, read from their owner at the moment of the
 * question, never from a copy. Null when the owner is not bound or a page could not be read: the
 * gate then stays closed. Called outside any unit.
 */
export interface LegalPagesReader {
  read(context: CallContext): Promise<LegalPagesNow | null>;
}

export const LEGAL_PAGES_READER = Symbol('LEGAL_PAGES_READER');
