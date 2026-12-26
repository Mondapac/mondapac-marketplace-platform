import { createHash } from 'node:crypto';
import type { ContentHash, Temporal } from '@mondapac/shared-kernel';
import type { LegalPageEnglish, LegalPagesNow, LegalPagesReader } from '../ports/legal-pages';
import { LEGAL_PAGES, type LegalPage } from '../../domain/publish-gate';

/** The published legal pages of a test: what each shows now. */
export class InMemoryLegalPages implements LegalPagesReader {
  readonly pages = new Map<LegalPage, LegalPageEnglish>();
  unavailable = false;

  publish(page: LegalPage, english: string, publishedAt: Temporal.Instant): void {
    const hash = createHash('sha256').update(english).digest('hex');
    this.pages.set(page, {
      versionNo: (this.pages.get(page)?.versionNo ?? 0) + 1,
      publishedAt,
      textHash: `sha256:${hash}` as ContentHash,
    });
  }

  read(): Promise<LegalPagesNow | null> {
    if (this.unavailable) return Promise.resolve(null);
    const now = LEGAL_PAGES.map((page) => [page, this.pages.get(page) ?? null] as const);
    return Promise.resolve(Object.fromEntries(now) as LegalPagesNow);
  }
}
