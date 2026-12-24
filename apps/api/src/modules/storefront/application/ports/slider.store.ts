import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SliderDocument } from '../../domain/sliders';

export type SliderVersionKind = 'draft' | 'published';

/** One slider of a Market that is not archived. */
export interface SliderRecord {
  readonly id: Id<'StorefrontSlider'>;
  readonly name: string;
  /** The newest version: the working copy. */
  readonly version: number;
  /** The newest published version, what buyers see; null before the first publish. */
  readonly publishedVersion: number | null;
  /** Set while the whole slider is paused: no page shows it. */
  readonly pausedAt: Temporal.Instant | null;
  /** The version an editor sent for approval; it counts only while it is the newest one. */
  readonly submittedVersion: number | null;
  readonly submittedAt: Temporal.Instant | null;
  readonly submittedBy: Id<'Account'> | null;
  readonly updatedAt: Temporal.Instant;
  readonly updatedBy: Id<'Account'>;
}

/** One stored version of a slider's document. */
export interface SliderVersionRecord {
  readonly version: number;
  readonly kind: SliderVersionKind;
  /** Null when the stored JSON no longer passes the checks: never served. */
  readonly document: SliderDocument | null;
  /** The published version a restore copied into this draft; null otherwise. */
  readonly restoredFrom: number | null;
  readonly changedAt: Temporal.Instant;
  readonly changedBy: Id<'Account'>;
}

export type NewSliderVersion = Omit<SliderVersionRecord, 'document'> & {
  readonly document: SliderDocument;
};

/** One `slider` module of a page's draft or published version. */
export interface SliderPlacementRow {
  readonly sliderId: Id<'StorefrontSlider'>;
  readonly pageVersionId: Id<'StorefrontPageVersion'>;
  readonly versionState: 'draft' | 'published';
  readonly slotKey: string;
  readonly placementId: string;
  /** 0-based position in the slot. */
  readonly sortOrder: number;
  readonly enabled: boolean;
}

/** A `slider` module as the slider's side reads it: with the page that holds it. */
export interface SliderPagePlacement extends SliderPlacementRow {
  readonly pageId: Id<'StorefrontPage'>;
}

export interface SliderStamp {
  readonly at: Temporal.Instant;
  readonly by: Id<'Account'>;
}

/** The move of today's slides into sliders, done once per Market (PR 1.4). */
export interface SliderMoveRecord {
  /** Null when the Market had nothing for the top of its home page. */
  readonly homeSliderId: Id<'StorefrontSlider'> | null;
  /** The home version the move published; null when the home page had none. */
  readonly homeVersionNo: number | null;
  readonly sliderCount: number;
  readonly slideCount: number;
  readonly skippedCount: number;
  readonly movedAt: Temporal.Instant;
}

/** What the hourly health check remembers of one slider (PR 4.2). */
export interface SliderHealthRecord {
  /** The warnings that already rang the bell, by `warningKey`. */
  readonly rungKeys: readonly string[];
  /** Alerts recorded so far: the version of the slider's next alert event is one more. */
  readonly alertCount: number;
  readonly checkedAt: Temporal.Instant;
}

/** One version, named by its slider. */
export interface SliderVersionRef {
  readonly sliderId: Id<'StorefrontSlider'>;
  readonly version: number;
}

/**
 * The sliders of one Market (`storefront.sliders`, `slider_versions`, `slider_slide_states`,
 * `slider_images`, `slider_placements`). Every method runs inside the caller's unit of work and is scoped by the
 * Market; an archived slider is never found.
 *
 * Every write of a slider, its versions or its switches happens in a unit that locked the slider
 * first (`lock`), so a publish and a switch see each other. A unit that needs several sliders
 * locks them in id order; one that also changes a page locks the page first.
 */
export interface SliderStore {
  /** By name, then id; at most the Market's limit. */
  list(market: MarketContext): Promise<readonly SliderRecord[]>;
  find(market: MarketContext, id: Id<'StorefrontSlider'>): Promise<SliderRecord | null>;
  /** These sliders, in the order asked; one that is unknown or archived is absent. */
  findMany(
    market: MarketContext,
    ids: readonly Id<'StorefrontSlider'>[],
  ): Promise<readonly SliderRecord[]>;
  /** Like `find`, and holds the slider's row lock until the unit ends. */
  lock(market: MarketContext, id: Id<'StorefrontSlider'>): Promise<SliderRecord | null>;

  /** These versions, by {@link sliderVersionKey}; one that does not exist is absent. */
  versions(
    market: MarketContext,
    refs: readonly SliderVersionRef[],
  ): Promise<ReadonlyMap<string, SliderVersionRecord>>;
  /** The newest published versions, newest first, at most `limit`. */
  published(
    market: MarketContext,
    id: Id<'StorefrontSlider'>,
    limit: number,
  ): Promise<readonly SliderVersionRecord[]>;

  /** The slides of these sliders that are switched off, by slider id. */
  slidesOff(
    market: MarketContext,
    ids: readonly Id<'StorefrontSlider'>[],
  ): Promise<ReadonlyMap<string, ReadonlySet<string>>>;

  /** Whether a page that is not archived holds the slider, in its draft or published version. */
  isPlaced(market: MarketContext, id: Id<'StorefrontSlider'>): Promise<boolean>;
  /**
   * The slider's rows on pages that are not archived, those of published page versions first; at
   * most `limit`.
   */
  placementsOf(
    market: MarketContext,
    id: Id<'StorefrontSlider'>,
    limit: number,
  ): Promise<readonly SliderPagePlacement[]>;
  /** Of these sliders, those a published page version holds with the module switched on. */
  shownOnPages(
    market: MarketContext,
    ids: readonly Id<'StorefrontSlider'>[],
  ): Promise<ReadonlySet<string>>;

  /** What the health check remembers of these sliders, by slider id (PR 4.2). */
  healthOf(
    market: MarketContext,
    ids: readonly Id<'StorefrontSlider'>[],
  ): Promise<ReadonlyMap<string, SliderHealthRecord>>;
  /** Writes the slider's health row. Needs the slider's lock. */
  saveHealth(
    market: MarketContext,
    id: Id<'StorefrontSlider'>,
    health: SliderHealthRecord,
  ): Promise<void>;
  /** Makes `rows` the page's placements. Needs the page's lock. */
  replacePlacements(
    market: MarketContext,
    pageId: Id<'StorefrontPage'>,
    rows: readonly SliderPlacementRow[],
  ): Promise<void>;

  /**
   * Adds a slider with its first version. `full`: the Market has its most sliders; `busy`:
   * another admin added one at the same moment.
   */
  create(
    market: MarketContext,
    slider: { readonly id: Id<'StorefrontSlider'>; readonly name: string },
    first: NewSliderVersion,
  ): Promise<'created' | 'full' | 'busy'>;

  // ---- the writes below need the slider's lock ----

  /**
   * Appends `record` with the library pictures it uses and makes it the newest version. A
   * published one is what buyers see, and the switches of slides it no longer holds are cleared.
   */
  append(
    market: MarketContext,
    id: Id<'StorefrontSlider'>,
    record: NewSliderVersion,
  ): Promise<void>;
  rename(
    market: MarketContext,
    id: Id<'StorefrontSlider'>,
    name: string,
    stamp: SliderStamp,
  ): Promise<void>;
  /** Marks `version` as sent for approval. */
  submit(
    market: MarketContext,
    id: Id<'StorefrontSlider'>,
    version: number,
    stamp: SliderStamp,
  ): Promise<void>;
  setPaused(
    market: MarketContext,
    id: Id<'StorefrontSlider'>,
    paused: boolean,
    stamp: SliderStamp,
  ): Promise<void>;
  /** Switches one slide on or off; the same switch again changes nothing. */
  switchSlide(
    market: MarketContext,
    id: Id<'StorefrontSlider'>,
    slideId: string,
    on: boolean,
    stamp: SliderStamp,
  ): Promise<void>;
  archive(market: MarketContext, id: Id<'StorefrontSlider'>, stamp: SliderStamp): Promise<void>;

  // ---- the move of today's slides (PR 1.4) ----

  /** The Market's move, once it is done. */
  moveOf(market: MarketContext): Promise<SliderMoveRecord | null>;
  /**
   * Claims the Market's move: false when another unit holds or has written it. It waits for a
   * unit that claimed it first, so two workers never move the same slides twice.
   */
  claimMove(market: MarketContext, record: SliderMoveRecord): Promise<boolean>;
}

export const sliderVersionKey = (ref: SliderVersionRef): string => `${ref.sliderId}:${ref.version}`;

export const SLIDER_STORE = Symbol('STOREFRONT_SLIDER_STORE');
