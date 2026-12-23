import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { at, closedObject, problem, type Problems } from '../domain/fields';
import { addPlacement, type Placements } from '../domain/placements';
import { OPEN_SITE_MENUS, type SiteMenu } from '../domain/site-menu';
import { NAVIGATION_KEY } from '../domain/templates';
import {
  changeDraft,
  publishPage,
  restoreVersion,
  viewPage,
  type PageDetailView,
  type PageFailure,
} from './page-flow';
import { siteMenuWaitsInNavigation } from './site-menu/site-menu-flow';
import type { StorefrontDependencies } from './storefront-dependencies';

// The navigation of the buyer site (john 17 Oct 18:15Z): the left-rail items and the Browse
// drawer's category lists ("Popular & Suggested", "Shop by Category") are chosen by a content
// editor as a draft and are shown only after a platform admin approves it. It is the system page
// `navigation`, so it has the same versions as a page, but its own use cases and keys: editing
// it needs `storefront.navigation.edit`, approving it `storefront.navigation.approve`. The
// "Browse products" button stays first in the rail and the mobile bottom bar stays fixed: they
// are not data.

const MODULE_OF_SLOT: Readonly<Record<string, 'nav-link' | 'nav-category'>> = {
  rail: 'nav-link',
  'drawer-categories': 'nav-category',
};

/**
 * The slot of each site menu. A menu whose editor is the new one (Menus PR 3.1: the left menu; 3.2:
 * the Browse menu) is no longer changed here: its slot is refused as an unknown field and kept as
 * it is, so the page still converts to the same history for as long as that menu has no version
 * of its own.
 */
const SLOT_OF_MENU: Readonly<Record<SiteMenu, string>> = {
  left: 'rail',
  browse: 'drawer-categories',
};

const movedSlots = (deps: StorefrontDependencies): ReadonlySet<string> =>
  new Set([...(deps.openMenus ?? OPEN_SITE_MENUS)].map((menu) => SLOT_OF_MENU[menu]));

export const viewNavigation = (deps: StorefrontDependencies, context: CallContext) =>
  viewPage(deps, context, { page: NAVIGATION_KEY }, true);

/**
 * Approves the navigation draft. Refused with `storefront.site-menu-waiting` while the draft holds
 * an unpublished change of a menu whose editor moved and which has no version of its own yet:
 * approving would publish that change outside its editor. Publishing or changing the menu in its
 * own editor stores its history, and the page no longer speaks for it.
 */
export async function approveNavigation(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly body: unknown },
): Promise<Result<PageDetailView, PageFailure>> {
  const { siteMenus } = deps;
  const moved = [...(deps.openMenus ?? OPEN_SITE_MENUS)];
  if (siteMenus !== undefined && moved.length > 0) {
    const waiting = await deps.unitOfWork.run<boolean, never>(context.market, async () => {
      for (const menu of moved) {
        if (await siteMenuWaitsInNavigation({ ...deps, siteMenus }, context.market, menu)) {
          return ok(true);
        }
      }
      return ok(false);
    });
    if (waiting.ok && waiting.value) return err({ code: 'storefront.site-menu-waiting' });
  }
  return publishPage(deps, context, { page: NAVIGATION_KEY, body: input?.body }, true);
}

export const restoreNavigationVersion = (
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly versionId: unknown },
) => restoreVersion(deps, context, { page: NAVIGATION_KEY, versionId: input?.versionId }, true);

/**
 * Replaces the whole navigation draft: `{ slots: { 'drawer-categories': [...] } }`, each entry
 * `{ config, enabled? }` of its slot's module. A missing slot is left empty. The popular searches
 * are no longer here: they are a setting (search-settings/search-settings-flow.ts), and their old
 * slot `drawer-popular` is refused as an unknown field. So is the slot of a menu whose editor moved
 * (`rail`, the left menu, since Menus PR 3.1); the draft keeps it as it was.
 */
export function replaceNavigationDraft(
  deps: StorefrontDependencies,
  context: CallContext,
  body: unknown,
): Promise<Result<PageDetailView, PageFailure>> {
  const problems: Problems = [];
  if (!closedObject(problems, '', body, ['slots'])) {
    return Promise.resolve(err({ code: 'validation.failed', fields: problems }));
  }
  const slots = body.slots;
  const moved = movedSlots(deps);
  const editable = Object.keys(MODULE_OF_SLOT).filter((slot) => !moved.has(slot));
  if (!closedObject(problems, 'slots', slots, editable)) {
    return Promise.resolve(err({ code: 'validation.failed', fields: problems }));
  }
  if (problems.length > 0)
    return Promise.resolve(err({ code: 'validation.failed', fields: problems }));
  return changeDraft(
    deps,
    context,
    NAVIGATION_KEY,
    'replace',
    ({ template, placements }) => {
      let next: Placements = Object.fromEntries(
        Object.keys(MODULE_OF_SLOT).map((key) => [
          key,
          moved.has(key) ? (placements[key] ?? []) : [],
        ]),
      );
      const found: Problems = [];
      for (const [slotKey, module] of Object.entries(MODULE_OF_SLOT)) {
        if (moved.has(slotKey)) continue;
        const entries = slots[slotKey];
        if (entries === undefined) continue;
        if (!Array.isArray(entries)) {
          problem(found, at('slots', slotKey), 'type');
          continue;
        }
        entries.forEach((entry, index) => {
          const path = at(at('slots', slotKey), index);
          if (!closedObject(found, path, entry, ['config', 'enabled'])) return;
          const added = addPlacement(
            template,
            next,
            slotKey,
            { module, config: entry.config, enabled: entry.enabled },
            deps.ids.next<'StorefrontPlacement'>(),
          );
          if (added.ok) next = added.value;
          else if (added.error.code === 'validation.failed') {
            added.error.fields.forEach((field) =>
              problem(found, `${path}.${field.path}`, field.code),
            );
          } else problem(found, at('slots', slotKey), 'count');
        });
      }
      return found.length > 0
        ? { ok: false, error: { code: 'validation.failed', fields: found } }
        : { ok: true, value: next, module: null };
    },
    true,
  );
}
