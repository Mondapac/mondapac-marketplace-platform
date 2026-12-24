import type { ShowcaseConfig, ShowcaseItems } from './showcases';
import type { SliderDocument } from './sliders';

// Which brands the site's content names by id, and what they become when brands are merged or a
// merge is undone (brands upgrade PR 2.2, design section 6). Pure.
//
// A reference is never "moved" step by step: storefront keeps, for each place it changed, the brand
// an admin chose (`base`) and what it wrote there (`written`). The value of a place is always
// `base` followed through the merges that are open now. So merge and Undo events may arrive in any
// order, and more than once, and still end the same; and a place an admin has changed since
// (its value is no longer `written`) is theirs and is left alone.

/** One merge of a brand into another in this Market, as catalog's events told it. */
export interface BrandMergeFact {
  readonly runId: string;
  readonly sourceBrandId: string;
  readonly targetBrandId: string;
  /** Epoch milliseconds of the merge event; of two open merges of a source the newer one counts. */
  readonly at: number;
}

/** Where a brand leads through the open merges; a brand of no open merge is itself. */
export function brandResolver(open: readonly BrandMergeFact[]): (brandId: string) => string {
  const next = new Map<string, BrandMergeFact>();
  for (const merge of open) {
    const other = next.get(merge.sourceBrandId);
    if (
      other === undefined ||
      other.at < merge.at ||
      (other.at === merge.at && other.runId < merge.runId)
    ) {
      next.set(merge.sourceBrandId, merge);
    }
  }
  return (brandId) => {
    const seen = new Set([brandId]);
    let current = brandId;
    for (;;) {
      const merge = next.get(current);
      // A loop is only seen while an Undo is still on its way: it stops at the last new brand.
      if (merge === undefined || seen.has(merge.targetBrandId)) return current;
      current = merge.targetBrandId;
      seen.add(current);
    }
  };
}

/** The brands of one named place of a document, in order (a single choice holds one). */
export type BrandSlots = ReadonlyMap<string, readonly string[]>;

/** A place storefront changed: in which stored version, what was chosen and what was written. */
export interface TrackedBrandPlace {
  /** The version of the document the value was written in. */
  readonly version: string;
  /** Whether that version was the working copy, which later versions are made from. */
  readonly working: boolean;
  readonly slot: string;
  readonly base: readonly string[];
  readonly written: readonly string[];
}

/** One stored copy of a document: what buyers see, or the draft. */
export interface BrandCopy {
  readonly version: string;
  readonly working: boolean;
  readonly slots: BrandSlots;
}

const same = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index]);

/**
 * What the admin chose for `current` in `copy`; null when storefront keeps no note of it. A version
 * storefront wrote is matched by its number; one saved since was made from the working copy.
 */
function baseOf(
  tracked: readonly TrackedBrandPlace[],
  copy: BrandCopy,
  slot: string,
  current: readonly string[],
): readonly string[] | null {
  const ofSlot = tracked.filter((place) => place.slot === slot);
  const place =
    ofSlot.find((entry) => entry.version === copy.version) ?? ofSlot.find((entry) => entry.working);
  return place !== undefined && same(place.written, current) ? place.base : null;
}

export interface SettledCopy {
  /** The slots whose brands change, with the new ones. */
  readonly changes: BrandSlots;
  /** What to keep of each noted slot; `version` is still the version that was read. */
  readonly places: readonly TrackedBrandPlace[];
}

/**
 * The new brands of each copy of one document. `source`: the brand a merge just took away, so its
 * places are noted from now on; null for an Undo, which only returns what was noted.
 */
export function settleBrands(
  copies: readonly BrandCopy[],
  tracked: readonly TrackedBrandPlace[],
  resolve: (brandId: string) => string,
  source: string | null,
): readonly SettledCopy[] {
  const noted = copies.map((copy) => {
    const bases = new Map<string, readonly string[]>();
    for (const [slot, current] of copy.slots) {
      const base = baseOf(tracked, copy, slot, current);
      if (base !== null) bases.set(slot, base);
      else if (source !== null && current.includes(source)) bases.set(slot, current);
    }
    return bases;
  });
  return copies.map((copy, index) => {
    const changes = new Map<string, readonly string[]>();
    const places: TrackedBrandPlace[] = [];
    for (const [slot, current] of copy.slots) {
      const base = noted[index]!.get(slot);
      const written = base === undefined ? current : [...new Set(base.map(resolve))];
      if (!same(written, current)) changes.set(slot, written);
      if (base !== undefined && !same(written, base)) {
        places.push({ version: copy.version, working: copy.working, slot, base, written });
      }
    }
    return { changes, places };
  });
}

/**
 * The places to keep for a document: those of every copy, and a plain note (`base` = `written`)
 * for a copy that names other brands in a slot noted in the other copy. Without it a later version
 * made from the working copy would be taken for one storefront wrote.
 */
export function placesToKeep(
  copies: readonly BrandCopy[],
  settled: readonly SettledCopy[],
): readonly TrackedBrandPlace[] {
  const slots = new Set(settled.flatMap((copy) => copy.places.map((place) => place.slot)));
  return copies.flatMap((copy, index) => {
    const own = settled[index]!.places;
    const plain = [...slots].flatMap((slot): TrackedBrandPlace[] => {
      if (own.some((place) => place.slot === slot)) return [];
      const value = settled[index]!.changes.get(slot) ?? copy.slots.get(slot);
      return value === undefined
        ? []
        : [{ version: copy.version, working: copy.working, slot, base: value, written: value }];
    });
    return [...own, ...plain];
  });
}

// ---- sliders ----

const SEE_ALL = 'see-all';

/** The brands a slider's slides and its "See all" link lead to, by slide id. */
export function sliderBrands(document: SliderDocument): BrandSlots {
  const slots = new Map<string, readonly string[]>();
  for (const slide of document.slides) {
    if (slide.target?.kind === 'brand') slots.set(slide.id, [slide.target.id]);
  }
  const { seeAll } = document.display;
  if (seeAll?.kind === 'brand') slots.set(SEE_ALL, [seeAll.id]);
  return slots;
}

export function withSliderBrands(document: SliderDocument, changes: BrandSlots): SliderDocument {
  const seeAll = changes.get(SEE_ALL)?.[0];
  return {
    ...document,
    display:
      seeAll === undefined
        ? document.display
        : { ...document.display, seeAll: { kind: 'brand', id: seeAll } },
    slides: document.slides.map((slide) => {
      const brand = changes.get(slide.id)?.[0];
      return brand === undefined ? slide : { ...slide, target: { kind: 'brand', id: brand } };
    }),
  };
}

// ---- showcases ----

/** The settings and item lists of one showcase version. */
export interface ShowcaseBody {
  readonly config: ShowcaseConfig;
  readonly items: ShowcaseItems;
}

const brandOf = (source: ShowcaseConfig['source'] | undefined): readonly string[] | null =>
  source?.kind === 'brand' ? [source.brandId] : null;

/**
 * The brands a showcase names: its source, its filter, its fallback, and its hand-picked list. Not
 * the brands it leaves out: an admin who left out the merged brand did not leave out the target.
 */
export function showcaseBrands(
  content: 'product' | 'brand' | 'category',
  { config, items }: ShowcaseBody,
): BrandSlots {
  const slots = new Map<string, readonly string[]>();
  const put = (slot: string, brands: readonly string[] | null) => {
    if (brands !== null && brands.length > 0) slots.set(slot, brands);
  };
  put('source', brandOf(config.source));
  const filter = config.filters?.brandId ?? null;
  put('filter', filter === null ? null : [filter]);
  put('fallback', brandOf(config.fallback?.source));
  if (content === 'brand') put('chosen', items.chosen);
  return slots;
}

export function withShowcaseBrands(
  { config, items }: ShowcaseBody,
  changes: BrandSlots,
): ShowcaseBody {
  const [source] = changes.get('source') ?? [];
  const [filter] = changes.get('filter') ?? [];
  const [fallback] = changes.get('fallback') ?? [];
  return {
    config: {
      ...config,
      ...(source === undefined ? {} : { source: { kind: 'brand', brandId: source } }),
      ...(filter === undefined || config.filters === null
        ? {}
        : { filters: { ...config.filters, brandId: filter } }),
      ...(fallback === undefined || config.fallback === null
        ? {}
        : { fallback: { ...config.fallback, source: { kind: 'brand', brandId: fallback } } }),
    },
    items: {
      ...items,
      chosen: changes.get('chosen') ?? items.chosen,
    },
  };
}
