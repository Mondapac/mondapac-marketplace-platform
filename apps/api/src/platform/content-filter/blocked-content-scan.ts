import type { MarketContext } from '@mondapac/shared-kernel';

// "Scan existing content" (unified blocked words, phase 6; design section 7). A read-only look at
// the records that already hold a word of the live list: nothing is changed, nothing is stored.
// Each module that keeps free text the public reads registers one source here (a table it owns);
// settings asks every source, one page at a time, and shows the records with a link.
//
// A hit names the record (kind and id), the field's path and the categories of the words it
// holds, never the text or the word.

/** One record's field that holds a word of the list. */
export interface BlockedContentHit {
  /** The source's kind (for example `offer`); the admin builds the record link from it. */
  readonly kind: string;
  readonly recordId: string;
  /** The record's seller, where the admin page of the record is the seller's page. */
  readonly sellerId?: string;
  /** The field's path, as a form refuses it (`description.en`, `storeName`). */
  readonly field: string;
  /** The categories of the words the text holds; empty when none is known. */
  readonly categoryIds: readonly string[];
}

/** The list's check of one text: null when clean, else the categories of the words it holds. */
export type BlockedTextCheck = (text: string) => readonly string[] | null;

export interface BlockedContentScanPage {
  /** Records read in this page (the progress). */
  readonly scanned: number;
  readonly hits: readonly BlockedContentHit[];
  /** The cursor for the next page; null at the end. */
  readonly next: string | null;
}

/** A module's records the scan reads, one page at a time in a stable order. */
export interface BlockedContentScanSource {
  /** A short code: lower-case words joined by hyphens. */
  readonly kind: string;
  /** English label for the admin page. */
  readonly label: string;
  /** Reads at most `limit` records after `after` (null = the start) and checks their texts. */
  scan(
    market: MarketContext,
    check: BlockedTextCheck,
    after: string | null,
    limit: number,
  ): Promise<BlockedContentScanPage>;
}

/** The sources of this server; one instance. Modules register theirs when they are built. */
export class BlockedContentScanSources {
  private readonly sources = new Map<string, BlockedContentScanSource>();

  register(source: BlockedContentScanSource): void {
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(source.kind)) {
      throw new Error(`blocked-content scan: "${source.kind}" is not a source kind`);
    }
    if (this.sources.has(source.kind)) {
      throw new Error(`blocked-content scan: source "${source.kind}" is registered twice`);
    }
    this.sources.set(source.kind, source);
  }

  list(): readonly BlockedContentScanSource[] {
    return [...this.sources.values()];
  }

  get(kind: string): BlockedContentScanSource | undefined {
    return this.sources.get(kind);
  }
}
