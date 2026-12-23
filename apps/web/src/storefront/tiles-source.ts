import { isObject, safeHref, textOf } from './checks.ts';
import { tallPictureOf } from './module-pictures.ts';
import type { TileView } from './types.ts';

// The Tiles module (page editor PR 2.4): a row of two to twelve picture tiles, or a fixed grid of
// up to four. Every value is checked here: the title is text, the link a site path or https, the
// picture a ready-made one or the exact path of a library picture on the media origin, the colour
// one of the two palette tones. A tile that fails a check is left out, never drawn half.

export const MAX_TILES = 12;
export const MAX_GRID_TILES = 4;

export interface TilesContent {
  readonly view: 'row' | 'grid';
  readonly tiles: readonly TileView[];
}

/** The tiles of a module's settings, or null when fewer than two are usable. */
export function tilesOf(
  config: Readonly<Record<string, unknown>>,
  media: string | null,
): TilesContent | null {
  const view = config.view === 'grid' ? 'grid' : 'row';
  const raw = Array.isArray(config.items) ? (config.items as unknown[]) : [];
  const tiles = raw.slice(0, view === 'grid' ? MAX_GRID_TILES : MAX_TILES).flatMap((entry) => {
    if (!isObject(entry)) return [];
    const title = textOf(entry.title, 60);
    const href = safeHref(entry.href);
    if (title === undefined || href === undefined) return [];
    const picture = tallPictureOf(entry.image, media);
    return [
      {
        title,
        href,
        tone: entry.tone === 'brand' ? ('brand' as const) : ('tint' as const),
        ...(picture === undefined ? {} : { picture }),
      },
    ];
  });
  return tiles.length < 2 ? null : { view, tiles };
}
