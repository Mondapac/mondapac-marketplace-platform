import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { LogoFormat, LogoSize, LogoSlot, SiteLogoSettings } from '../../domain/site-logo';

/** One stored size and format of a site logo picture. */
export interface StoredLogoRendition {
  readonly size: LogoSize;
  readonly format: LogoFormat;
  readonly objectKey: string;
  readonly sha256: Buffer;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
}

/** A new site logo picture, its files already written. */
export interface NewLogoImage {
  readonly id: Id<'SiteLogoImage'>;
  readonly slot: LogoSlot;
  readonly uploaderAccountId: Id<'Account'>;
  /** The size of the largest rendition. */
  readonly width: number;
  readonly height: number;
  /** The size of the upload in bytes (abuse review); the upload is not kept. */
  readonly uploadedBytes: number;
  readonly createdAt: Temporal.Instant;
  readonly renditions: readonly StoredLogoRendition[];
}

/** What the settings need to know about one picture. */
export interface LogoImageFacts {
  readonly slot: LogoSlot;
  readonly width: number;
  readonly height: number;
}

export interface LogoSettingsRecord {
  readonly version: number;
  readonly settings: SiteLogoSettings;
  readonly changedAt: Temporal.Instant;
}

/**
 * The site logo pictures and the settings history of one Market (`storefront.site_logo_*`, all
 * insert-only). Every method runs inside the caller's unit of work and is scoped by the Market.
 */
export interface SiteLogoStore {
  insertImage(market: MarketContext, image: NewLogoImage): Promise<void>;

  /** The facts of these pictures of this Market; an id that is not one of this Market is absent. */
  images(
    market: MarketContext,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, LogoImageFacts>>;

  /** One stored rendition of a picture of this Market, or null. */
  rendition(
    market: MarketContext,
    imageId: Id<'SiteLogoImage'>,
    size: LogoSize,
    format: LogoFormat,
  ): Promise<StoredLogoRendition | null>;

  /** The newest settings version, or null before the first admin change. */
  latest(market: MarketContext): Promise<LogoSettingsRecord | null>;

  /** Appends the next version; false when that version already exists (a concurrent change). */
  append(
    market: MarketContext,
    record: LogoSettingsRecord & { readonly changedBy: Id<'Account'> },
  ): Promise<boolean>;
}

export const SITE_LOGO_STORE = Symbol('STOREFRONT_SITE_LOGO_STORE');
