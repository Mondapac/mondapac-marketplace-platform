import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MODULE_KEYS } from './modules';
import { TEMPLATES } from './templates';
import { MODULE_MIN_WIDTH } from './layout';

// The page editor's one list of modules by page (design v5, phase 0) lives in packages/ui as plain
// JSON. The API's templates are the rules that are enforced; this test turns any difference red.
interface Registry {
  modules: Record<string, { minWidth: string }>;
  pages: Record<
    string,
    {
      slots: { key: string; modules: string[]; min: number; max: number }[];
      fixed: string[];
    }
  >;
  notOffered: Record<string, string>;
  notDrawnYet: { pages: Record<string, string>; modules: Record<string, string> };
}
const registry = JSON.parse(
  readFileSync(
    join(__dirname, '../../../../../../packages/ui/src/storefront-modules/registry.json'),
    'utf8',
  ),
) as Registry;

const NAVIGATION = new Set(['nav-link', 'nav-category']);

describe('storefront module registry', () => {
  it('has every page template, except navigation and the locked pages', () => {
    const expected = [...TEMPLATES.keys()].filter(
      (key) => key !== 'system.navigation' && key !== 'system.locked',
    );
    expect(Object.keys(registry.pages).sort()).toEqual(expected.sort());
  });

  it.each(Object.entries(registry.pages))('%s matches its template slot by slot', (key, page) => {
    const template = TEMPLATES.get(key)!;
    const modules = template.slots.filter((s) => s.kind === 'modules');
    expect(
      page.slots.map((s) => ({ key: s.key, modules: s.modules, min: s.min, max: s.max })),
    ).toEqual(
      modules.map((s) => ({ key: s.key, modules: [...s.modules], min: s.min, max: s.max })),
    );
    expect(page.fixed).toEqual(template.slots.filter((s) => s.kind === 'fixed').map((s) => s.key));
  });

  it('names every module of the catalogue except the navigation ones, with a minimum width', () => {
    expect(Object.keys(registry.modules).sort()).toEqual(
      MODULE_KEYS.filter((key) => !NAVIGATION.has(key)).sort(),
    );
    // The API enforces the same minimum widths when a module is put in a column (PR 2.1).
    for (const [key, entry] of Object.entries(registry.modules)) {
      expect(entry.minWidth).toBe(MODULE_MIN_WIDTH[key as keyof typeof MODULE_MIN_WIDTH]);
    }
  });

  it('gives each not-offered entry a reason', () => {
    for (const [key, reason] of Object.entries(registry.notOffered)) {
      expect(registry.pages[key]).toBeDefined();
      expect(reason.length).toBeGreaterThan(10);
    }
  });

  it('gives each page and module that waits for its drawing a reason', () => {
    for (const [key, reason] of Object.entries(registry.notDrawnYet.pages)) {
      expect(registry.pages[key]).toBeDefined();
      expect(reason.length).toBeGreaterThan(10);
    }
    for (const [key, reason] of Object.entries(registry.notDrawnYet.modules)) {
      expect(registry.modules[key]).toBeDefined();
      expect(reason.length).toBeGreaterThan(10);
    }
  });
});
