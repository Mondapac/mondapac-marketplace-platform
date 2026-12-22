import { STOREFRONT_MODULES } from '@mondapac/ui/storefront-modules';
import { describe, expect, it } from 'vitest';
import { DRAWN_MODULES } from '../src/storefront/module-renderers.ts';

// Page editor design v5, phase 0: every module a template allows must have a renderer on the buyer
// site, or the editor lets an admin place something no buyer ever sees.
// Gaps PR 0.2 closes (page editor design v5, build brief): the modules these pages allow but the
// site does not draw yet. The test below fails when an entry is no longer a gap, so the list can
// only shrink; PR 0.2 deletes it.
const KNOWN_GAPS: Readonly<Record<string, readonly string[]>> = {
  'system.offers': ['banner', 'product-shelf'],
  'system.category': ['banner', 'faq', 'product-shelf', 'text-block'],
  'system.search': ['banner', 'product-shelf', 'text-block'],
  'system.product': ['banner', 'product-shelf'],
  'system.sellers': ['banner', 'text-block'],
  'system.seller': ['banner', 'text-block'],
  'system.cart': ['banner', 'product-shelf'],
};

const missing = (key: string, modules: readonly string[]): string[] =>
  [...new Set(modules)].filter((module) => !(DRAWN_MODULES[key] ?? []).includes(module)).sort();

describe('module renderers', () => {
  const offered = Object.entries(STOREFRONT_MODULES.pages).filter(
    ([key]) => STOREFRONT_MODULES.notOffered[key] === undefined,
  );

  it.each(offered)('%s draws every module its slots allow', (key, page) => {
    const gaps = missing(
      key,
      page.slots.flatMap((slot) => slot.modules),
    );
    expect(gaps).toEqual([...(KNOWN_GAPS[key] ?? [])].sort());
  });

  it('claims no module that its template does not allow', () => {
    for (const [key, modules] of Object.entries(DRAWN_MODULES)) {
      const allowed = new Set(
        STOREFRONT_MODULES.pages[key]?.slots.flatMap((slot) => slot.modules) ?? [],
      );
      expect(
        modules.filter((m) => !allowed.has(m)),
        key,
      ).toEqual([]);
    }
  });

  it('keeps the showcase limit of each page equal to its slots in the registry', async () => {
    const { SHOWCASE_SLOTS, PAGE_SHOWCASE_LIMIT } =
      await import('../src/storefront/page-showcase-limits.ts');
    for (const [page, slots] of Object.entries(SHOWCASE_SLOTS)) {
      const cap = slots.reduce(
        (sum, slot) =>
          sum +
          (STOREFRONT_MODULES.pages[`system.${page}`]?.slots.find((s) => s.key === slot)?.max ?? 0),
        0,
      );
      expect(PAGE_SHOWCASE_LIMIT[page as keyof typeof PAGE_SHOWCASE_LIMIT], page).toBe(cap);
    }
  });
});
