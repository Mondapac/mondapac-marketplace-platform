import { parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { at, type Problems } from '../../domain/fields';
import {
  MAX_SLIDERS_PER_PAGE,
  readPlacements,
  sliderRefs,
  type Placements,
  type SliderRef,
} from '../../domain/placements';
import type { TemplateDefinition } from '../../domain/templates';
import type { PageRecord } from '../ports/page.repository';
import type { SliderPlacementRow } from '../ports/slider.store';
import type { StorefrontDependencies } from '../storefront-dependencies';

// The page side of sliders (slider design v5, PR 1.2): a page version's `slider` modules name
// sliders of the same Market that are not archived, and the page's placement rows
// (`slider_placements`) are rewritten in the unit that writes the page version, so the archive
// guard reads rows. The caller holds the page lock; sliders are locked after it, in id order.

type Deps = Pick<StorefrontDependencies, 'pages' | 'sliders'>;

const keyOf = (ref: SliderRef) => `${ref.placementId}|${ref.sliderId}`;
const pathOf = (ref: SliderRef) => at(at(at('slots', ref.slotKey), ref.index), 'config.sliderId');

/**
 * The problems of the sliders a version names: each at most once per page, of this Market and not
 * archived. With `before`, only what the change added or
 * pointed at another slider is asked about; a publish asks about all. The rows are locked, so an
 * archive cannot pass between this check and the page's write.
 */
export async function sliderProblems(
  deps: Deps,
  context: CallContext,
  placements: Placements,
  before?: Placements,
): Promise<Problems> {
  const all = sliderRefs(placements);
  if (all.length > MAX_SLIDERS_PER_PAGE) {
    return [{ path: 'placements', code: 'too-many-sliders' }];
  }
  const known = new Set(before === undefined ? [] : sliderRefs(before).map(keyOf));
  const refs = all.filter((ref) => !known.has(keyOf(ref)));
  // A second place for a slider is refused where the change put it; on a publish, the later one.
  const fresh = new Set(refs);
  const again = refs.filter((ref) =>
    all.some(
      (other) =>
        other.sliderId === ref.sliderId &&
        other !== ref &&
        (!fresh.has(other) || all.indexOf(other) < all.indexOf(ref)),
    ),
  );
  if (again.length > 0) {
    return again.map((ref) => ({ path: pathOf(ref), code: 'already-on-page' }));
  }
  const found = new Set<string>();
  for (const id of [...new Set(refs.map((ref) => ref.sliderId))].sort()) {
    const parsed = parseId<'StorefrontSlider'>(id);
    if (parsed.ok && (await deps.sliders.lock(context.market, parsed.value)) !== null) {
      found.add(id);
    }
  }
  return refs
    .filter((ref) => !found.has(ref.sliderId))
    .map((ref) => ({
      path: pathOf(ref),
      code: 'not-found',
    }));
}

/** Rewrites the page's rows from its draft and published versions; an archived page has none. */
export async function syncSliderPlacements(
  deps: Deps,
  context: CallContext,
  page: PageRecord,
  template: TemplateDefinition,
): Promise<void> {
  const { market } = context;
  const rows: SliderPlacementRow[] = [];
  if (page.archivedAt === null) {
    const versions = {
      draft: await deps.pages.findDraft(market, page.id),
      published: await deps.pages.findPublished(market, page.id),
    };
    for (const versionState of ['draft', 'published'] as const) {
      const version = versions[versionState];
      if (version === null) continue;
      for (const ref of sliderRefs(readPlacements(template, version.placements).placements)) {
        rows.push({
          sliderId: ref.sliderId as Id<'StorefrontSlider'>,
          pageVersionId: version.id,
          versionState,
          slotKey: ref.slotKey,
          placementId: ref.placementId,
          sortOrder: ref.index,
          enabled: ref.enabled,
        });
      }
    }
  }
  await deps.sliders.replacePlacements(market, page.id, rows);
}
