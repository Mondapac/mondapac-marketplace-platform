import registry from './registry.json';

// The one list of storefront modules by page (page editor design v5, phase 0): which module a
// page's slot may hold, each slot's cap and each module's minimum width. The API templates, the
// admin panel and the buyer site read it, and tests fail when one of them differs. The data is
// plain JSON so any package can read it, with no build step.

/** The narrowest column a module fits (page editor design v5, section 4). */
export type ModuleWidth = 'quarter' | 'third' | 'half' | 'two-thirds' | 'full';

export interface RegistrySlot {
  readonly key: string;
  readonly modules: readonly string[];
  readonly min: number;
  readonly max: number;
}

export interface RegistryPage {
  /** The page's route in the buyer site (a landing template has one route for many pages). */
  readonly route: string;
  readonly slots: readonly RegistrySlot[];
  /** Blocks the buyer site draws itself; they take no module. */
  readonly fixed: readonly string[];
}

export interface StorefrontModuleRegistry {
  readonly modules: Readonly<Record<string, { readonly minWidth: ModuleWidth }>>;
  readonly pages: Readonly<Record<string, RegistryPage>>;
  /** Templates (or pages) kept in code but not promised to an admin, with the reason. */
  readonly notOffered: Readonly<Record<string, string>>;
}

export const STOREFRONT_MODULES: StorefrontModuleRegistry = registry as StorefrontModuleRegistry;

/** The most modules the slot may hold, or 0 for a slot the page does not have. */
export const slotCap = (page: string, slot: string): number =>
  STOREFRONT_MODULES.pages[page]?.slots.find((s) => s.key === slot)?.max ?? 0;

/** The sum of the caps of the given slots of a page. */
export const slotsCap = (page: string, slots: readonly string[]): number =>
  slots.reduce((sum, slot) => sum + slotCap(page, slot), 0);
