import type { CallContext } from '@mondapac/shared-kernel';
import type { Problems } from '../domain/fields';
import type { Placements } from '../domain/placements';
import type { TemplateDefinition } from '../domain/templates';
import type { PageRecord } from './ports/page.repository';
import { changedRefs, showcaseProblems, syncShowcasePlacements } from './showcase-placements';
import { sliderProblems, syncSliderPlacements } from './slider/slider-placements';
import type { StorefrontDependencies } from './storefront-dependencies';

// What a page version names in the libraries of the site: its showcases, then its sliders. Always
// in this order, so two page changes lock the rows in the same order.

/** With `before`, only what the change added or changed is checked; without it, everything. */
export async function referenceProblems(
  deps: StorefrontDependencies,
  context: CallContext,
  template: TemplateDefinition,
  placements: Placements,
  before?: Placements,
): Promise<Problems> {
  const only = before === undefined ? undefined : changedRefs(before);
  return [
    ...(await showcaseProblems(deps, context, template, placements, only)),
    ...(await sliderProblems(deps, context, placements, before)),
  ];
}

/** Rewrites the page's placement rows, in the unit that wrote its version. */
export async function syncReferences(
  deps: StorefrontDependencies,
  context: CallContext,
  page: PageRecord,
  template: TemplateDefinition,
): Promise<void> {
  await syncShowcasePlacements(deps, context, page, template);
  await syncSliderPlacements(deps, context, page, template);
}
