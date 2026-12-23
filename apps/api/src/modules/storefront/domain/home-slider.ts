import { Temporal } from '@mondapac/shared-kernel';
import {
  applyLayout,
  layoutRulesOf,
  layoutWithAdded,
  layoutWithout,
  storedLayout,
  type Layout,
} from './layout';
import {
  addPlacement,
  removePlacement,
  updatePlacement,
  type Placement,
  type Placements,
} from './placements';
import type { TemplateDefinition } from './templates';

// Home top on the home page (slider PR 1.4): the move of today's slides puts it first in Top, in the
// published version and in the draft, and switches off the first banner that stood in for today's
// slider. A home version older than the move (restored, or frozen by a schedule) has no slider
// module: the same change puts Home top back first, so the slider goes away only when an admin
// removes it from a version made after the move. Pure.

export const HOME_TOP_SLOT = 'top';

/** The content of a page version this change works on. */
export interface HomeContent {
  readonly placements: Placements;
  /** The stored layout; null: one column. */
  readonly layout: Layout | null;
}

/** The first banner buyers see, in slot and module order, with its slot; null when none. */
export function firstBannerOf(
  template: TemplateDefinition,
  placements: Placements,
): { readonly slot: string; readonly placement: Placement } | null {
  for (const slot of template.slots) {
    const banner = (placements[slot.key] ?? []).find(
      (entry) => entry.module === 'banner' && entry.enabled,
    );
    if (banner !== undefined) return { slot: slot.key, placement: banner };
  }
  return null;
}

/** Whether the version holds the slider in any slot, switched on or off. */
export const holdsSlider = (placements: Placements, sliderId: string): boolean =>
  Object.values(placements).some((entries) =>
    entries.some((entry) => entry.module === 'slider' && entry.config.sliderId === sliderId),
  );

/**
 * The content with the slider first in Top and the first banner switched off. With a stored layout
 * the slider gets a section of its own before every other section of Top. When Top is full (five
 * modules) and that banner is one of them, the banner gives its place to the slider: its words and
 * picture live on as Home top's fallback slide. Null when Top is still full or the layout refuses
 * it: the version is then left as it is.
 */
export function withHomeSlider(
  template: TemplateDefinition,
  content: HomeContent,
  sliderId: string,
  ids: { readonly placement: string; readonly section: string },
): HomeContent | null {
  let placements = content.placements;
  let layout = content.layout;
  const banner = firstBannerOf(template, placements);
  if (banner !== null) {
    const off = updatePlacement(template, placements, banner.slot, banner.placement.id, {
      enabled: false,
    });
    if (off.ok) placements = off.value;
  }
  const slider = { module: 'slider', config: { sliderId }, position: 0 };
  let added = addPlacement(template, placements, HOME_TOP_SLOT, slider, ids.placement);
  if (!added.ok && banner !== null && banner.slot === HOME_TOP_SLOT) {
    const without = removePlacement(template, placements, HOME_TOP_SLOT, banner.placement.id);
    if (without.ok) {
      placements = without.value;
      layout = layout === null ? null : layoutWithout(layout, banner.placement.id);
      added = addPlacement(template, placements, HOME_TOP_SLOT, slider, ids.placement);
    }
  }
  if (!added.ok) return null;
  const rules = layoutRulesOf(template, false);
  if (layout === null || rules === null) return { placements: added.value, layout: null };
  const next = layoutWithAdded(layout, HOME_TOP_SLOT, ids.placement, {
    position: 0,
    sectionId: ids.section,
  });
  if (!next.ok) return null;
  const applied = applyLayout(template, rules, added.value, storedLayout(next.layout));
  return applied.ok ? { placements: applied.placements, layout: applied.layout } : null;
}

/** A home version made before the move: `madeAt` is its publish (or a schedule's freeze) time. */
export const madeBeforeMove = (
  madeAt: Temporal.Instant | null,
  movedAt: Temporal.Instant,
): boolean => madeAt !== null && Temporal.Instant.compare(madeAt, movedAt) < 0;
