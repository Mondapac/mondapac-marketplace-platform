import type { CallContext } from '@mondapac/shared-kernel';
import type { Problems } from '../domain/fields';
import type { ModuleConfig } from '../domain/modules';
import type { Placements } from '../domain/placements';
import type { ServedSlot } from '../domain/placements';
import type { StorefrontDependencies } from './storefront-dependencies';
import { libraryImageOf, slideImagePath } from './slide-images/slide-image';

// Pictures of page modules (page editor PR 2.4): a module names a picture of the slide image
// library by its id in `image.ref` (the library of `POST storefront/admin/slide-images`; a ready-made
// key is never a UUID). The library is the one upload path of the storefront: no module route takes
// a file. An id must be a picture of this Market when a module names it, and the buyer read of a
// page adds the paths of the picture's sizes, built here from the id and a closed size, never from
// a request.

/** One picture a module config names: where (the config path) and which library id. */
interface NamedImage {
  readonly path: string;
  readonly id: string;
}

const MAX_DEPTH = 6;

/** Every `{ ref, alt }` object of a config whose ref is a library id, with its config path. */
export function libraryImagesOf(config: unknown, path = 'config', depth = 0): NamedImage[] {
  if (depth > MAX_DEPTH || typeof config !== 'object' || config === null) return [];
  if (Array.isArray(config)) {
    return config.flatMap((entry, index) => libraryImagesOf(entry, `${path}[${index}]`, depth + 1));
  }
  const record = config as Record<string, unknown>;
  const found: NamedImage[] = [];
  if (typeof record.ref === 'string' && typeof record.alt === 'string') {
    const id = libraryImageOf(record.ref);
    if (id !== null) found.push({ path: `${path}.ref`, id });
    return found;
  }
  for (const [key, value] of Object.entries(record)) {
    found.push(...libraryImagesOf(value, `${path}.${key}`, depth + 1));
  }
  return found;
}

const configKey = (config: ModuleConfig): string => JSON.stringify(config);

/**
 * `not-found` for every library picture a module names that is not a picture of this Market. Only
 * modules whose settings differ from the draft before the change are looked at (an old module
 * never blocks an edit of another one). Run inside the unit of the change.
 */
export async function moduleImageProblems(
  deps: StorefrontDependencies,
  context: CallContext,
  after: Placements,
  before: Placements,
): Promise<Problems> {
  const previous = new Map<string, string>();
  for (const list of Object.values(before)) {
    for (const entry of list) previous.set(entry.id, configKey(entry.config));
  }
  const named: { readonly path: string; readonly id: string }[] = [];
  for (const [slot, list] of Object.entries(after)) {
    list.forEach((entry, index) => {
      if (previous.get(entry.id) === configKey(entry.config)) return;
      for (const image of libraryImagesOf(entry.config)) {
        named.push({ path: `${slot}[${index}].${image.path}`, id: image.id });
      }
    });
  }
  if (named.length === 0) return [];
  const found = await deps.slideImages.existing(context.market, [
    ...new Set(named.map((image) => image.id)),
  ]);
  return named
    .filter((image) => !found.has(image.id))
    .map((image) => ({ path: image.path, code: 'not-found' }));
}

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The ids of every library picture the served slots name. */
export const libraryIdsOf = (slots: readonly ServedSlot[]): string[] => [
  ...new Set(
    slots.flatMap((slot) =>
      slot.modules.flatMap((entry) => libraryImagesOf(entry.config).map((image) => image.id)),
    ),
  ),
];

/** The library pictures that exist, by id. */
export type LibraryPictures = ReadonlyMap<string, { readonly hasMobile: boolean }>;

/** `value` with the public paths of every library picture it names. */
export function withPicturePaths(
  value: unknown,
  marketId: string,
  found: LibraryPictures,
  depth = 0,
): unknown {
  if (depth > MAX_DEPTH) return value;
  if (Array.isArray(value)) {
    return value.map((entry) => withPicturePaths(entry, marketId, found, depth + 1));
  }
  if (!isRecord(value)) return value;
  if (typeof value.ref === 'string' && typeof value.alt === 'string') {
    const id = libraryImageOf(value.ref);
    const known = id === null ? undefined : found.get(id);
    if (id === null || known === undefined) return value;
    // A picture may hold another one (a slide's phone picture): it gets its paths too.
    return {
      ...Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [
          key,
          isRecord(entry) ? withPicturePaths(entry, marketId, found, depth + 1) : entry,
        ]),
      ),
      desktopUrl: slideImagePath(marketId, id, 'desktop'),
      desktopSmallUrl: slideImagePath(marketId, id, 'desktop-small'),
      ...(known.hasMobile
        ? {
            mobileUrl: slideImagePath(marketId, id, 'mobile'),
            mobileSmallUrl: slideImagePath(marketId, id, 'mobile-small'),
          }
        : {}),
    };
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      withPicturePaths(entry, marketId, found, depth + 1),
    ]),
  );
}

/**
 * The served slots with the public paths of every library picture their modules name (the same
 * fields the slides and the popup carry: `desktopUrl`, `desktopSmallUrl`, and the phone sizes when
 * the picture has them). A picture that is not in the library any more keeps its bare id, which
 * the buyer site does not draw.
 */
export async function withLibraryPaths(
  deps: StorefrontDependencies,
  context: CallContext,
  slots: readonly ServedSlot[],
): Promise<readonly ServedSlot[]> {
  const ids = libraryIdsOf(slots);
  if (ids.length === 0) return slots;
  const found = await deps.slideImages.existing(context.market, ids);
  return slots.map((slot) => ({
    ...slot,
    modules: slot.modules.map((entry) => ({
      ...entry,
      config: withPicturePaths(entry.config, context.market.marketId, found) as ModuleConfig,
    })),
  }));
}
