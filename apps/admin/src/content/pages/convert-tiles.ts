import type { Placement } from './page-types.ts';

// "Convert to slider" (slider design v5, PR 2.3): a Tiles row of a page becomes a Cards slider that
// looks the same, one card per tile. The API makes the slider from the module's settings
// (`start: { kind: 'tiles', tiles }`) and asks the owners of the links; a link that is not a page of
// this site leaves its card without one. Tiles › Grid stays as it is: it does not scroll.

interface TilesConfig {
  readonly view?: unknown;
  readonly items?: unknown;
}

/** Whether a module is a row of tiles, the one kind Convert to slider takes. */
export const isTilesRow = (placement: Pick<Placement, 'module' | 'config'>): boolean => {
  if (placement.module !== 'tiles') return false;
  const config = placement.config as TilesConfig;
  return (config.view ?? 'row') === 'row' && Array.isArray(config.items);
};

/** How many cards the slider gets: one per tile. */
export const tileCount = (placement: Pick<Placement, 'config'>): number => {
  const items = (placement.config as TilesConfig).items;
  return Array.isArray(items) ? items.length : 0;
};

/** The `start` of the new slider: the module's settings as they are. */
export const tilesStart = (placement: Pick<Placement, 'config'>) =>
  ({ kind: 'tiles', tiles: placement.config }) as const;

/** The tiles that link somewhere, against the cards of the new slider that open nothing. */
export function lostLinks(
  placement: Pick<Placement, 'config'>,
  slides: readonly { readonly target: unknown }[],
): number {
  const items = (placement.config as TilesConfig).items;
  if (!Array.isArray(items)) return 0;
  return items.filter((item, index) => {
    const href = (item as { readonly href?: unknown } | null)?.href;
    return typeof href === 'string' && href !== '' && (slides[index]?.target ?? null) === null;
  }).length;
}

/** The internal name of the new slider: the page and the module, as Convert to showcase does. */
export const sliderNameOf = (pageTitle: string, moduleName: string): string =>
  Array.from(`${pageTitle}: ${moduleName}`).slice(0, 80).join('');
