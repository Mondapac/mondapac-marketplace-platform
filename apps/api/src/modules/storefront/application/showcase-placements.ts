import type { CallContext, Id } from '@mondapac/shared-kernel';
import { at, type Problems } from '../domain/fields';
import {
  readPlacements,
  showcaseRefs,
  type Placements,
  type ShowcaseRef,
} from '../domain/placements';
import { MAX_SHOWCASES_PER_PAGE } from '../domain/showcases';
import type { TemplateDefinition } from '../domain/templates';
import type { PageRecord } from './ports/page.repository';
import type { ShowcasePlacementRow } from './ports/showcase.repository';
import type { StorefrontDependencies } from './storefront-dependencies';

// The page side of showcases (design v5, section 8; Mojtaba's review, "must" 2): a page version's
// `showcase` modules name showcases of the same Market, never an archived one, and the page's
// placement rows (`showcase_placements`) are rewritten in the same unit as the page version, so
// "Used on", the 8-per-page cap and the archive guard read rows. The caller holds the page lock.

/** The slot that takes only a category showcase in place of the category strip (john, 22 Dec). */
const CATEGORY_ONLY_SLOTS: ReadonlySet<string> = new Set(['categories']);

const pathOf = (ref: ShowcaseRef) =>
  at(at(at('slots', ref.slotKey), ref.index), 'config.showcaseId');

/**
 * The problems of the showcases a version names. `only` limits the check to some placements
 * (a draft change checks what it added or changed, so a showcase archived later does not block
 * other edits of the page; a publish checks all). The named rows are locked in id order first, so
 * an archive cannot pass between this check and the page's write.
 */
export async function showcaseProblems(
  deps: StorefrontDependencies,
  context: CallContext,
  placements: Placements,
  only?: (ref: ShowcaseRef) => boolean,
): Promise<Problems> {
  const all = showcaseRefs(placements);
  // The add route refuses a ninth showcase itself; a replace or a restore is checked here, so the
  // database's cap (a trigger) is never what answers.
  if (all.length > MAX_SHOWCASES_PER_PAGE)
    return [{ path: 'placements', code: 'too-many-showcases' }];
  const refs = all.filter((ref) => only === undefined || only(ref));
  if (refs.length === 0) return [];
  const found = await deps.showcases.lockShowcases(
    context.market,
    refs.map((ref) => ref.showcaseId as Id<'StorefrontShowcase'>),
  );
  const byId = new Map(found.map((row) => [row.id as string, row]));
  const problems: Problems = [];
  for (const ref of refs) {
    const showcase = byId.get(ref.showcaseId);
    if (showcase === undefined) problems.push({ path: pathOf(ref), code: 'not-found' });
    else if (showcase.state === 'archived') problems.push({ path: pathOf(ref), code: 'archived' });
    else if (CATEGORY_ONLY_SLOTS.has(ref.slotKey) && showcase.content !== 'category') {
      problems.push({ path: pathOf(ref), code: 'needs-category-showcase' });
    }
  }
  return problems.slice(0, 20);
}

/** The placements a draft change added, or pointed at another showcase. */
export function changedRefs(before: Placements): (ref: ShowcaseRef) => boolean {
  const known = new Set(showcaseRefs(before).map((ref) => `${ref.placementId}|${ref.showcaseId}`));
  return (ref) => !known.has(`${ref.placementId}|${ref.showcaseId}`);
}

/**
 * Rewrites the page's placement rows from its current draft and published versions. An archived
 * page shows nothing, so it holds no row (its showcases may then be archived).
 */
export async function syncShowcasePlacements(
  deps: StorefrontDependencies,
  context: CallContext,
  page: PageRecord,
  template: TemplateDefinition,
): Promise<void> {
  const market = context.market;
  const rows: ShowcasePlacementRow[] = [];
  if (page.archivedAt === null) {
    for (const state of ['draft', 'published'] as const) {
      const version =
        state === 'draft'
          ? await deps.pages.findDraft(market, page.id)
          : await deps.pages.findPublished(market, page.id);
      if (version === null) continue;
      for (const ref of showcaseRefs(readPlacements(template, version.placements).placements)) {
        rows.push({
          showcaseId: ref.showcaseId as Id<'StorefrontShowcase'>,
          pageVersionId: version.id,
          versionState: state,
          slotKey: ref.slotKey,
          placementId: ref.placementId,
          sortOrder: ref.index,
          enabled: ref.enabled,
        });
      }
    }
  }
  await deps.showcases.replacePagePlacements(market, page.id, rows, () =>
    deps.ids.next<'StorefrontShowcasePlacement'>(),
  );
}
