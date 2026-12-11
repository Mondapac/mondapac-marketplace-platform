import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

export type RenditionSize = 'thumb' | 'medium' | 'large';

export const RENDITION_SIZES: readonly RenditionSize[] = ['thumb', 'medium', 'large'];

export function isRenditionSize(value: string): value is RenditionSize {
  return (RENDITION_SIZES as readonly string[]).includes(value);
}

/** The formats a photo is kept in: JPEG always, WebP and AVIF besides (SEO 6B-2). */
export type RenditionFormat = 'jpeg' | 'webp' | 'avif';

export const RENDITION_FORMATS: readonly RenditionFormat[] = ['jpeg', 'webp', 'avif'];

/** The route's `size` segment: `large` (JPEG), `large.webp` or `large.avif`. Null for anything else. */
export function parseRenditionName(
  value: string,
): { readonly size: RenditionSize; readonly format: RenditionFormat } | null {
  const [size, extension, ...rest] = value.split('.');
  if (size === undefined || !isRenditionSize(size) || rest.length > 0) return null;
  if (extension === undefined) return { size, format: 'jpeg' };
  return extension === 'webp' || extension === 'avif' ? { size, format: extension } : null;
}

/**
 * A size the buyer site may ask for: a rendition size, or `zoom` (photo studio 3f), the enlarged
 * view, or `og` (3f), the 1200 x 630 link preview. Both are studio sizes only; a photo without that
 * file answers with its `large` file.
 */
export type PublicPhotoSize = RenditionSize | 'zoom' | 'og';

/** The public route's `size`: {@link parseRenditionName} plus `zoom`, `zoom.webp`, `zoom.avif` and `og`. */
export function parsePublicPhotoName(
  value: string,
): { readonly size: PublicPhotoSize; readonly format: RenditionFormat } | null {
  // The link preview (3f) is JPEG only.
  if (value === 'og') return { size: 'og', format: 'jpeg' };
  if (value === 'zoom' || value.startsWith('zoom.')) {
    const parsed = parseRenditionName(`large${value.slice(4)}`);
    return parsed === null ? null : { size: 'zoom', format: parsed.format };
  }
  return parseRenditionName(value);
}

/** The object key of a photo's private master (photo studio): never a public rendition. */
export function masterObjectKey(productId: string, imageId: string): string {
  return `${productId}/${imageId}/master`;
}

/**
 * Every file of a photo to delete with it: the renditions, the studio versions and the master,
 * where there are any.
 */
export function imageFileKeys(image: ProductImage): readonly string[] {
  const keys = [...image.renditions.map((rendition) => rendition.objectKey)];
  keys.push(...(image.studioObjectKeys ?? []));
  if (image.masterObjectKey !== undefined && image.masterObjectKey !== null) {
    keys.push(image.masterObjectKey);
  }
  return keys;
}

/** The object key of a rendition: the JPEG keeps the key it always had. */
export function renditionObjectKey(
  productId: string,
  imageId: string,
  size: RenditionSize,
  format: RenditionFormat,
): string {
  const base = `${productId}/${imageId}/${size}`;
  // An object key has no dot (`isValidObjectKey`), so the format is joined with a dash.
  return format === 'jpeg' ? base : `${base}-${format}`;
}

export interface StoredRendition {
  readonly size: RenditionSize;
  readonly format: RenditionFormat;
  readonly objectKey: string;
  readonly sha256: Buffer;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
}

export interface ProductImage {
  readonly id: Id<'ProductImage'>;
  readonly productId: Id<'Product'>;
  readonly uploaderAccountId: Id<'Account'>;
  readonly state: 'clean' | 'taken-down';
  readonly width: number;
  readonly height: number;
  readonly uploadedBytes: number;
  readonly createdAt: Temporal.Instant;
  readonly renditions: readonly StoredRendition[];
  /**
   * The key of the private master file (photo studio), when the photo has one. Not a rendition:
   * never served. Deleted with the photo's files.
   */
  readonly masterObjectKey?: string | null;
  /**
   * The keys of the studio version's files (photo studio 1b), when the photo has any. Not
   * renditions: no route serves them until the storefront and panels read them (phase 1d).
   */
  readonly studioObjectKeys?: readonly string[];
  /**
   * The quality control warnings of the photo (photo studio 1c), when the studio has checked it:
   * a subset of `small | blurry | dark | bright | cut-off | duplicate`. Absent: not checked.
   */
  readonly qualityFlags?: readonly string[];
  /** What the studio did for the photo, when the repository read it (photo studio 1d). */
  readonly studio?: ImageStudio;
}

/** Which version of a photo the shop shows (photo studio 1d): the studio version, or the seller's Original. */
export type StudioChoice = 'studio' | 'original';

export function isStudioChoice(value: unknown): value is StudioChoice {
  return value === 'studio' || value === 'original';
}

/** The sizes of the studio version of a photo: square, except `og` (1200 x 630, JPEG only). */
export type StudioSize = 'thumb' | 'card' | 'medium' | 'large' | 'zoom' | 'og';

export const STUDIO_SIZES: readonly StudioSize[] = [
  'thumb',
  'card',
  'medium',
  'large',
  'zoom',
  'og',
];

export function isStudioSize(value: string): value is StudioSize {
  return (STUDIO_SIZES as readonly string[]).includes(value);
}

/** One file of the studio version of a photo, as stored. */
export interface StudioFile {
  readonly size: StudioSize;
  readonly format: RenditionFormat;
  readonly objectKey: string;
  readonly width: number;
  readonly height: number;
}

/** What the studio did for a photo (photo studio 1d): its newest job, its choice and its newest finished files. */
export interface ImageStudio {
  readonly choice: StudioChoice;
  /** The newest job of the photo; null when the studio never queued one (studio off, or an older photo). */
  readonly jobStatus: 'queued' | 'running' | 'done' | 'failed' | null;
  /** The studio files of the newest finished job; empty when there are none. */
  readonly files: readonly StudioFile[];
  /** The newest finished job's set has the background removed (its cutout step ran; phase 2d). */
  readonly backgroundRemoved?: boolean;
  /** The newest job is the seller's Remove background request, queued or running (phase 2d). */
  readonly cutoutRequested?: boolean;
  /** An admin forced the Original (photo studio 3c): `studio` cannot be chosen until lifted. */
  readonly originalForced?: boolean;
}

/** One photo of a revision: its place (1 is the primary photo) and what it is now. */
export interface RevisionImage {
  readonly imageId: Id<'ProductImage'>;
  readonly position: number;
  readonly state: ProductImage['state'];
  readonly width: number;
  readonly height: number;
  /** What the studio did for the photo (photo studio 3c: the reviewer's chips and before/after). */
  readonly studio?: ImageStudio;
  /** The photo's quality control warnings, when the studio has checked it. */
  readonly qualityFlags?: readonly string[];
  /**
   * The same picture was checked earlier on another seller's product (photo studio 3e): that
   * photo and product, with the product's code while the product exists (null once it is gone).
   * Admin only: never part of a seller's view.
   */
  readonly copiedFrom?: CopiedPhotoHint;
  /**
   * An admin marked the photo's warnings «Looks fine» (photo studio 3d-2): it no longer counts in
   * «Photo needs attention». Present (true) only then.
   */
  readonly looksFine?: true;
}

/** Where a copied photo was seen first (photo studio 3e). */
export interface CopiedPhotoHint {
  readonly imageId: Id<'ProductImage'>;
  readonly productId: Id<'Product'>;
  readonly productCode: string | null;
}

/** A clean photo that lacks some formats, with its JPEG renditions to derive them from. */
export interface ImageMissingFormats {
  readonly id: Id<'ProductImage'>;
  readonly productId: Id<'Product'>;
  readonly jpegs: readonly { readonly size: RenditionSize; readonly objectKey: string }[];
  readonly missing: readonly {
    readonly size: RenditionSize;
    readonly format: Exclude<RenditionFormat, 'jpeg'>;
  }[];
}

/** A clean photo no revision holds, with the keys of its files (the orphan sweep). */
export interface UnattachedImage {
  readonly id: Id<'ProductImage'>;
  readonly productId: Id<'Product'>;
  readonly objectKeys: readonly string[];
}

export interface TakedownMark {
  readonly at: Temporal.Instant;
  readonly byAccountId: Id<'Account'>;
  readonly reasonCode: string;
}

/** Photos of products (catalog design 10, simplified path). Every read names the product. */
export interface ProductImageRepository {
  add(market: MarketContext, image: ProductImage): Promise<void>;
  /** The product's images, oldest first. */
  list(market: MarketContext, productId: Id<'Product'>): Promise<readonly ProductImage[]>;
  find(
    market: MarketContext,
    productId: Id<'Product'>,
    imageId: Id<'ProductImage'>,
  ): Promise<ProductImage | null>;
  /** Which of these ids are clean images of this product. */
  cleanIdsOf(
    market: MarketContext,
    productId: Id<'Product'>,
    ids: readonly string[],
  ): Promise<ReadonlySet<string>>;
  /** The photos of one revision in order, with their current state (also taken-down ones). */
  listForRevision(
    market: MarketContext,
    productId: Id<'Product'>,
    revisionId: Id<'ProductRevision'>,
  ): Promise<readonly RevisionImage[]>;
  /**
   * Records which version of a clean photo the shop shows (one row per photo, replaced on each
   * choice). False, with nothing written, when the photo does not exist or is not clean;
   * `forced`, with nothing written, when `studio` is asked of a photo whose Original an admin
   * forced (photo studio 3c; choosing `original` again is fine and keeps the lock).
   */
  setStudioChoice(
    market: MarketContext,
    productId: Id<'Product'>,
    imageId: Id<'ProductImage'>,
    choice: StudioChoice,
    by: { readonly accountId: Id<'Account'>; readonly at: Temporal.Instant },
  ): Promise<boolean | 'forced'>;
  /**
   * An admin forces a clean photo's Original (`forced` true: the choice becomes `original`, locked)
   * or lifts the lock (`forced` false: the choice stays as it is, unlocked); photo studio 3c. False,
   * with nothing written, when the photo does not exist or is not clean.
   */
  setOriginalForced(
    market: MarketContext,
    productId: Id<'Product'>,
    imageId: Id<'ProductImage'>,
    forced: boolean,
    by: { readonly accountId: Id<'Account'>; readonly at: Temporal.Instant },
  ): Promise<boolean>;
  /**
   * An admin marks a clean photo's quality warnings «Looks fine» (`looksFine` true) or takes the
   * mark back (false); photo studio 3d-2. Answers the mark as it was before (`{ before }`), and
   * writes nothing when it is already so. `not-found` when the photo does not exist or is not
   * clean; `no-warning` when the studio has not checked it or found nothing to accept.
   */
  setLooksFine(
    market: MarketContext,
    productId: Id<'Product'>,
    imageId: Id<'ProductImage'>,
    looksFine: boolean,
    by: { readonly accountId: Id<'Account'>; readonly at: Temporal.Instant },
  ): Promise<{ readonly before: boolean } | 'not-found' | 'no-warning'>;
  /**
   * Moves a clean photo to taken-down. True when this call did it; false when the photo does not
   * exist or is not clean (already taken down). Forward-only (the database refuses the rest).
   */
  takeDown(
    market: MarketContext,
    productId: Id<'Product'>,
    imageId: Id<'ProductImage'>,
    mark: TakedownMark,
  ): Promise<boolean>;
  /**
   * Of the given object keys, those that belong to a product of this Market and that no photo row
   * names: files a crash left behind (the file write happens before the row). A key whose product
   * is not in this Market is never returned, so one Market's sweep cannot take another's files.
   */
  unreferencedObjectKeys(
    market: MarketContext,
    keys: readonly string[],
  ): Promise<readonly string[]>;
  /**
   * Clean photos created before the instant that no revision holds, ordered by id, after the
   * given id. Whether a draft still names one is for the caller to check.
   */
  listUnattached(
    market: MarketContext,
    query: {
      readonly createdBefore: Temporal.Instant;
      readonly afterId: string | null;
      readonly limit: number;
    },
  ): Promise<readonly UnattachedImage[]>;
  /**
   * Clean photos, ordered by id after the given id, that lack the WebP or the AVIF of any size.
   */
  listMissingFormats(
    market: MarketContext,
    query: { readonly afterId: string | null; readonly limit: number },
  ): Promise<readonly ImageMissingFormats[]>;
  /**
   * Adds rendition rows to an existing clean photo. Insert-only; a row that already exists is
   * left as it is (a second run of the reprocess adds nothing). False, with nothing added, when
   * the photo is not clean any more (taken down since it was listed).
   */
  addRenditions(
    market: MarketContext,
    productId: Id<'Product'>,
    imageId: Id<'ProductImage'>,
    renditions: readonly StoredRendition[],
  ): Promise<boolean>;
  /**
   * True when deleted; false when a revision uses it (also when one joined after the check: the
   * foreign key refuses), it is taken down (the takedown record stays) or it does not exist.
   */
  deleteUnused(
    market: MarketContext,
    productId: Id<'Product'>,
    imageId: Id<'ProductImage'>,
  ): Promise<boolean>;
}

export const PRODUCT_IMAGE_REPOSITORY = Symbol('PRODUCT_IMAGE_REPOSITORY');
