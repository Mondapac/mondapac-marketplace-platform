import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { LogoFormat, LogoSize } from '../../domain/site-logo';
import type {
  LogoImageFacts,
  LogoSettingsRecord,
  NewLogoImage,
  SiteLogoStore,
  StoredLogoRendition,
} from '../ports/site-logo.store';

/** An in-memory site logo store for specs, kept per Market like the real tables. */
export class MemorySiteLogoStore implements SiteLogoStore {
  readonly imageRows = new Map<string, NewLogoImage>();
  readonly versions = new Map<string, LogoSettingsRecord[]>();

  private key(market: MarketContext, id: string): string {
    return `${market.marketId}:${id}`;
  }

  insertImage(market: MarketContext, image: NewLogoImage): Promise<void> {
    this.imageRows.set(this.key(market, image.id), image);
    return Promise.resolve();
  }

  images(
    market: MarketContext,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, LogoImageFacts>> {
    const found = new Map<string, LogoImageFacts>();
    for (const id of ids) {
      const image = this.imageRows.get(this.key(market, id));
      if (image !== undefined) {
        found.set(id, { slot: image.slot, width: image.width, height: image.height });
      }
    }
    return Promise.resolve(found);
  }

  rendition(
    market: MarketContext,
    imageId: Id<'SiteLogoImage'>,
    size: LogoSize,
    format: LogoFormat,
  ): Promise<StoredLogoRendition | null> {
    const image = this.imageRows.get(this.key(market, imageId));
    return Promise.resolve(
      image?.renditions.find((r) => r.size === size && r.format === format) ?? null,
    );
  }

  latest(market: MarketContext): Promise<LogoSettingsRecord | null> {
    const list = this.versions.get(market.marketId) ?? [];
    return Promise.resolve(list.at(-1) ?? null);
  }

  append(
    market: MarketContext,
    record: LogoSettingsRecord & { readonly changedBy: Id<'Account'> },
  ): Promise<boolean> {
    const list = this.versions.get(market.marketId) ?? [];
    if (list.some((entry) => entry.version === record.version)) return Promise.resolve(false);
    this.versions.set(market.marketId, [...list, record]);
    return Promise.resolve(true);
  }
}
