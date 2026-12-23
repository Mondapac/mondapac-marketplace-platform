import {
  SHOW_EVERYWHERE,
  CENTRE,
  EMPTY_SLIDER,
  SLIDER_LIMITS,
  type SliderDocument,
  type SliderSlide,
} from './sliders';
import type { SliderTarget } from './slider-targets';

// Convert to slider (slider design v5, PR 2.3): a Tiles row of a page becomes a Cards slider that
// looks the same: one card per tile in the tile's order, the title as the card's headline, the
// tile's picture and colour, and its link as a typed target. Tiles › Row was a row of 4:5 picture
// tiles, six on a wide screen, that never moved by itself; the slider keeps that.

/** One tile as `parseModuleConfig('tiles', …)` leaves it. */
export interface TileToConvert {
  readonly title: string;
  readonly image?: { readonly ref: string; readonly alt: string } | undefined;
  readonly tone: 'tint' | 'brand';
}

/** A row of tiles shows six side by side on a wide screen; its pictures are 4:5. */
const TILES_DISPLAY = {
  ...EMPTY_SLIDER.display,
  autoplay: 'off',
  cardsPerView: 6,
  cardShape: 'portrait',
} as const satisfies SliderDocument['display'];

/**
 * The slider document of a row of tiles. `targets[n]` is tile n's link as a slide target, null when
 * it is not a page of this site (an outside link, or a page that is gone): that card opens nothing
 * and the editor shows it without a link. `newId` makes each slide's id (version 7).
 */
export function sliderOfTiles(
  tiles: readonly TileToConvert[],
  targets: readonly (SliderTarget | null)[],
  newId: () => string,
): SliderDocument {
  const slides = tiles.slice(0, SLIDER_LIMITS.slides).map((tile, index): SliderSlide => ({
    id: newId(),
    // The card's words sit under its picture, as the tile's title did.
    style: 'beside',
    textSide: 'start',
    background: tile.tone === 'brand' ? 'brand' : 'soft',
    picture:
      tile.image === undefined
        ? null
        : // The tile drew its picture as decoration (the title names the link); so does the card.
          { ref: tile.image.ref, alt: null, focus: CENTRE, phone: null, languages: [] },
    label: null,
    headline: Array.from(tile.title).slice(0, SLIDER_LIMITS.headline).join(''),
    text: null,
    buttonLabel: null,
    target: targets[index] ?? null,
    when: { kind: 'always' },
    sponsored: false,
    show: SHOW_EVERYWHERE,
  }));
  return { view: 'cards', display: TILES_DISPLAY, fallbackSlideId: null, slides };
}
