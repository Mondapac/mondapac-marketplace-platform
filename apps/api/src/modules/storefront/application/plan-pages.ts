import { ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { readContent } from '../domain/layout';
import { servedSlots, type ServedSlot } from '../domain/placements';
import { PLAN_PAGE_KEYS } from '../domain/plan-modules';
import { templateOf } from '../domain/templates';
import { livePrograms } from './page-programs';
import type { StorefrontDependencies } from './storefront-dependencies';

// Which plan pages (`/club`, `/sell/plans`) a buyer can open now: published, and at least one
// program they show is live (the rule of `viewPublishedSystemPage`). A menu, a footer or a slide
// links to such a page only then, so no link says that a program is being prepared. Asked outside
// any unit: the page is read in a unit of its own, then memberships is asked.

export type PlanPagesDependencies = Pick<
  StorefrontDependencies,
  'unitOfWork' | 'pages' | 'planPrograms'
>;

/** Page keys, asked one at a time. */
type Keys = Pick<ReadonlySet<string>, 'has'>;

/** The served modules of a published plan page; none when it is not published. */
async function publishedSlots(
  deps: PlanPagesDependencies,
  context: CallContext,
  key: string,
): Promise<readonly ServedSlot[]> {
  const page = await deps.pages.findSystemPage(context.market, key);
  const published = page === null ? null : await deps.pages.findPublished(context.market, page.id);
  if (page === null || published === null) return [];
  const template = templateOf(page.templateKey);
  const content = readContent(template, published, false);
  return servedSlots(template, content.placements, content.shown);
}

/** `keys` without the plan pages a buyer cannot open now; every other key is kept. */
export async function openPages(
  deps: PlanPagesDependencies,
  context: CallContext,
  keys: Keys,
): Promise<Keys> {
  const asked = PLAN_PAGE_KEYS.filter((key) => keys.has(key));
  if (asked.length === 0) return keys;
  const read = await deps.unitOfWork.run<
    readonly { readonly key: string; readonly slots: readonly ServedSlot[] }[],
    never
  >(
    context.market,
    async () => {
      const pages = [];
      for (const key of asked) {
        pages.push({ key, slots: await publishedSlots(deps, context, key) });
      }
      return ok(pages);
    },
    { readOnly: true },
  );
  if (!read.ok) throw new Error('storefront.plan-pages-read-refused');
  const open = new Set<string>();
  await Promise.all(
    read.value.map(async ({ key, slots }) => {
      if ((await livePrograms(deps, context, slots, null)).length > 0) open.add(key);
    }),
  );
  return withoutClosed(keys, open);
}

const withoutClosed = (keys: Keys, open: Keys): Keys => ({
  has: (key) => keys.has(key) && (open.has(key) || !PLAN_PAGE_KEYS.includes(key)),
});

/**
 * The plan pages among these link targets that a buyer can open now, for a check that is made
 * inside a unit: ask first, then {@link limitToOpen}.
 */
export const openTargetPages = (
  deps: PlanPagesDependencies,
  context: CallContext,
  targets: readonly { readonly kind: string; readonly key?: string }[],
): Promise<Keys> =>
  openPages(
    deps,
    context,
    new Set(
      targets.flatMap(({ kind, key }) =>
        kind === 'info-page' && key !== undefined && PLAN_PAGE_KEYS.includes(key) ? [key] : [],
      ),
    ),
  );

/** The page facts read inside a unit, with only the plan pages found open before it. */
export const limitToOpen = <T extends { readonly publishedInfoPages: Keys }>(
  facts: T,
  open: Keys,
): T => ({ ...facts, publishedInfoPages: withoutClosed(facts.publishedInfoPages, open) });

/** The page facts of a list of links, with only the plan pages a buyer can open now. */
export const withOpenPages = async <T extends { readonly publishedInfoPages: Keys }>(
  deps: PlanPagesDependencies,
  context: CallContext,
  facts: T,
): Promise<T> => ({
  ...facts,
  publishedInfoPages: await openPages(deps, context, facts.publishedInfoPages),
});
