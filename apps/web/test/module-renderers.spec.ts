import { STOREFRONT_MODULES } from '@mondapac/ui/storefront-modules';
import { describe, expect, it } from 'vitest';
import { DRAWN_MODULES } from '../src/storefront/module-renderers.ts';

// Page editor design v5, phase 0: every module a template allows must have a renderer on the buyer
// site, or the editor lets an admin place something no buyer ever sees.
const missing = (key: string, modules: readonly string[]): string[] =>
  [...new Set(modules)].filter((module) => !(DRAWN_MODULES[key] ?? []).includes(module)).sort();

describe('module renderers', () => {
  // Prepared in the panel, drawn by a later PR: no live page can hold one yet (registry reasons).
  const waiting = STOREFRONT_MODULES.notDrawnYet;
  const offered = Object.entries(STOREFRONT_MODULES.pages).filter(
    ([key]) => STOREFRONT_MODULES.notOffered[key] === undefined && waiting.pages[key] === undefined,
  );

  it.each(offered)('%s draws every module its slots allow', (key, page) => {
    const gaps = missing(
      key,
      page.slots
        .flatMap((slot) => slot.modules)
        .filter((module) => waiting.modules[module] === undefined),
    );
    expect(gaps).toEqual([]);
  });

  it('takes a module or page off the waiting list as soon as it is drawn', () => {
    const drawn = new Set(Object.values(DRAWN_MODULES).flat());
    expect(Object.keys(waiting.modules).filter((module) => drawn.has(module))).toEqual([]);
    expect(Object.keys(waiting.pages).filter((key) => key in DRAWN_MODULES)).toEqual([]);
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
      // A page never holds more than 8 showcases.
      expect(PAGE_SHOWCASE_LIMIT[page as keyof typeof PAGE_SHOWCASE_LIMIT], page).toBe(
        Math.min(8, cap),
      );
    }
  });
});
