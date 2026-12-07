import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type {
  BlockedContentHit,
  BlockedContentScanSources,
  BlockedTextCheck,
} from '../../../platform/content-filter/blocked-content-scan';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { ContentFilter } from '../../../platform/content-filter/content-filter';
import type { LiveBlockedWords } from '../../../platform/content-filter/live-blocked-words';

// "Scan existing content" (unified blocked words phase 6): reads the records that already hold a
// word of the live list, one page of one source at a time. Nothing is changed or stored, and no
// text or word leaves the matcher: a hit names the record, the field and the categories.

/** Records read per page of one source. */
export const SCAN_PAGE_SIZE = 200;

export interface BlockedContentScanDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sources: BlockedContentScanSources;
  readonly filter: ContentFilter;
  readonly live: LiveBlockedWords;
}

export interface ScanHitView {
  readonly kind: string;
  readonly recordId: string;
  readonly sellerId: string | null;
  readonly field: string;
  readonly categories: readonly { readonly id: string; readonly name: string }[];
}

export interface ScanResult {
  readonly sources: readonly { readonly kind: string; readonly label: string }[];
  /** Present when a source was asked for. */
  readonly page: {
    readonly source: string;
    readonly scanned: number;
    readonly hits: readonly ScanHitView[];
    readonly next: string | null;
  } | null;
}

export type ScanFailure = {
  readonly code: 'validation.failed';
  readonly fields: readonly { readonly path: string; readonly code: string }[];
};

const CURSOR = /^[0-9A-Za-z:_-]{1,100}$/;

export async function scanBlockedContent(
  deps: BlockedContentScanDependencies,
  context: CallContext,
  input: { readonly source?: unknown; readonly after?: unknown },
): Promise<Result<ScanResult, ScanFailure>> {
  const sources = deps.sources.list().map(({ kind, label }) => ({ kind, label }));
  if (input.source === undefined || input.source === null) {
    return ok({ sources, page: null });
  }
  const source = typeof input.source === 'string' ? deps.sources.get(input.source) : undefined;
  if (source === undefined) {
    return err({ code: 'validation.failed', fields: [{ path: 'source', code: 'unknown' }] });
  }
  const after = input.after ?? null;
  if (after !== null && (typeof after !== 'string' || !CURSOR.test(after))) {
    return err({ code: 'validation.failed', fields: [{ path: 'after', code: 'format' }] });
  }
  const market = context.market;
  // The area of catalogue and shop texts: the words a form refuses today.
  const check: BlockedTextCheck = (text) =>
    deps.filter.isBlocked(market, text) ? deps.live.categoriesIn(market, 'catalogue', text) : null;
  // One read-only unit per page: the sources read their own module's tables through it.
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await source.scan(market, check, after, SCAN_PAGE_SIZE)),
    { readOnly: true },
  );
  if (!read.ok) throw new Error('settings.scan-blocked-content: the read failed');
  const page = read.value;
  const view = (hit: BlockedContentHit): ScanHitView => ({
    kind: hit.kind,
    recordId: hit.recordId,
    sellerId: hit.sellerId ?? null,
    field: hit.field,
    categories: hit.categoryIds.flatMap((id) => {
      const name = deps.live.categoryName(market, id, 'en');
      return name === null ? [] : [{ id, name }];
    }),
  });
  return ok({
    sources,
    page: {
      source: source.kind,
      scanned: page.scanned,
      hits: page.hits.map(view),
      next: page.next,
    },
  });
}
