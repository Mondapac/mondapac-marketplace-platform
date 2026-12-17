import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  NewSeoImage,
  NewSiteIconChoice,
  SeoImageStore,
  StoredSeoRendition,
} from '../ports/seo-image.store';
import type { SeoImageKind, SeoImageSize } from './seo-image';

/** An in-memory SEO image library for specs, kept per Market like the real tables. */
export class MemorySeoImageStore implements SeoImageStore {
  readonly images = new Map<string, NewSeoImage>();
  readonly choices: { market: string; choice: NewSiteIconChoice }[] = [];

  private key(market: MarketContext, id: string): string {
    return `${market.marketId}:${id}`;
  }

  insert(market: MarketContext, image: NewSeoImage): Promise<void> {
    this.images.set(this.key(market, image.id), image);
    return Promise.resolve();
  }

  kindOf(market: MarketContext, imageId: string): Promise<SeoImageKind | null> {
    return Promise.resolve(this.images.get(this.key(market, imageId))?.kind ?? null);
  }

  rendition(
    market: MarketContext,
    imageId: Id<'SeoImage'>,
    size: SeoImageSize,
  ): Promise<StoredSeoRendition | null> {
    return Promise.resolve(
      this.images.get(this.key(market, imageId))?.renditions.find((r) => r.size === size) ?? null,
    );
  }

  chooseSiteIcon(market: MarketContext, choice: NewSiteIconChoice): Promise<void> {
    this.choices.push({ market: market.marketId, choice });
    return Promise.resolve();
  }

  currentSiteIcon(market: MarketContext): Promise<Id<'SeoImage'> | null> {
    const mine = this.choices.filter((c) => c.market === market.marketId);
    return Promise.resolve(mine.at(-1)?.choice.imageId ?? null);
  }
}
