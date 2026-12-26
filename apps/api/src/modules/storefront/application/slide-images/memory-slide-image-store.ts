import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { ImageFormat } from '../../../../platform/images/image-pipeline';
import {
  hasShape,
  type ListedSlideImage,
  type NewSlideImage,
  type SlideImageFacts,
  type SlideImageShape,
  type SlideImageStore,
  type StoredSlideRendition,
} from '../ports/slide-image.store';
import type { SlideImageSize } from './slide-image';

/** An in-memory slide image library for specs, kept per Market like the real tables. */
export class MemorySlideImageStore implements SlideImageStore {
  readonly images = new Map<string, NewSlideImage>();

  private key(market: MarketContext, id: string): string {
    return `${market.marketId}:${id}`;
  }

  insert(market: MarketContext, image: NewSlideImage): Promise<void> {
    this.images.set(this.key(market, image.id), image);
    return Promise.resolve();
  }

  existing(
    market: MarketContext,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, SlideImageFacts>> {
    const found = new Map<string, SlideImageFacts>();
    for (const id of ids) {
      const image = this.images.get(this.key(market, id));
      if (image !== undefined) {
        found.set(id, { hasMobile: image.hasMobile, popup: image.popup ?? null });
      }
    }
    return Promise.resolve(found);
  }

  list(
    market: MarketContext,
    {
      before,
      limit,
      shape,
    }: {
      readonly before: Id<'SlideImage'> | null;
      readonly limit: number;
      readonly shape: SlideImageShape | null;
    },
  ): Promise<readonly ListedSlideImage[]> {
    const own = [...this.images.entries()]
      .filter(([key, { id }]) => key === this.key(market, id) && (before === null || id < before))
      .map(([, image]) => ({ ...image, hasPopup: (image.popup ?? null) !== null }))
      .filter((image) => shape === null || hasShape(image, shape))
      .sort((a, b) => (a.id < b.id ? 1 : -1));
    return Promise.resolve(own.slice(0, limit));
  }

  rendition(
    market: MarketContext,
    imageId: Id<'SlideImage'>,
    size: SlideImageSize,
    format: ImageFormat = 'jpeg',
  ): Promise<StoredSlideRendition | null> {
    const image = this.images.get(this.key(market, imageId));
    return Promise.resolve(
      image?.renditions.find((r) => r.size === size && r.format === format) ??
        image?.renditions.find((r) => r.size === size && r.format === 'jpeg') ??
        null,
    );
  }
}
