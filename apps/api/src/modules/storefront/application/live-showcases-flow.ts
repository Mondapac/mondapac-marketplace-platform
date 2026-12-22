import { ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { LiveShowcase } from '../contracts/storefront.facade';
import { MAX_SHOWCASES_PER_PAGE, readConfig, showcaseShowsAt } from '../domain/showcases';
import type { ShowcaseRecord } from './ports/showcase.repository';
import { MAX_SHOWCASES_LISTED } from './showcase-flow';
import type { StorefrontDependencies } from './storefront-dependencies';

/**
 * The live showcases among `ids` (at most {@link MAX_SHOWCASES_PER_PAGE}; anything else or a
 * malformed id is simply not found), in the order asked. A draft, paused, archived, scheduled,
 * ended, unknown or other-Market showcase is left out, all alike: the caller cannot tell them
 * apart (Hassan, design review must 1). One read-only unit.
 */
export async function liveShowcases(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly ids: readonly string[] },
): Promise<Result<readonly LiveShowcase[], never>> {
  const asked = Array.isArray(input?.ids) ? input.ids.slice(0, MAX_SHOWCASES_PER_PAGE) : [];
  const ids = [
    ...new Set(
      asked.flatMap((value) => {
        const parsed = typeof value === 'string' ? parseId<'StorefrontShowcase'>(value) : null;
        return parsed !== null && parsed.ok ? [parsed.value] : [];
      }),
    ),
  ];
  if (ids.length === 0) return ok([]);
  const now = deps.clock.now();
  return deps.unitOfWork.run<readonly LiveShowcase[], never>(
    context.market,
    async () => {
      const found = await liveOf(
        deps,
        context,
        await deps.showcases.findShowcases(context.market, ids),
        now,
      );
      const byId = new Map(found.map((showcase) => [showcase.id, showcase] as const));
      return ok(ids.flatMap((id) => (byId.has(id) ? [byId.get(id) as LiveShowcase] : [])));
    },
    { readOnly: true },
  );
}

/**
 * Every showcase of the Market that is live now, oldest first (search's 15-minute health job), at
 * most {@link MAX_SHOWCASES_LISTED}. One read-only unit.
 */
export async function allLiveShowcases(
  deps: StorefrontDependencies,
  context: CallContext,
): Promise<Result<readonly LiveShowcase[], never>> {
  const now = deps.clock.now();
  return deps.unitOfWork.run<readonly LiveShowcase[], never>(
    context.market,
    async () => {
      const rows = await deps.showcases.listShowcases(context.market, MAX_SHOWCASES_LISTED);
      return ok(await liveOf(deps, context, [...rows].reverse(), now));
    },
    { readOnly: true },
  );
}

/** The live ones of `showcases` with their live version, in the given order (inside a unit). */
async function liveOf(
  deps: StorefrontDependencies,
  context: CallContext,
  showcases: readonly ShowcaseRecord[],
  now: Temporal.Instant,
): Promise<LiveShowcase[]> {
  // A weekly recurrence counts in the Market's own zone; between slots the showcase is left out.
  const zone = deps.zones?.zoneOf(context.market.marketId) ?? null;
  const shownEnd = new Map<string, Temporal.Instant | null>();
  const live = showcases.filter((showcase) => {
    if (showcase.liveVersionId === null) return false;
    const shown = showcaseShowsAt(showcase, now, zone);
    if (shown.shows) shownEnd.set(showcase.id, shown.endsAt);
    return shown.shows;
  });
  const versions = await deps.showcases.versionsByIds(
    context.market,
    live.map((showcase) => showcase.liveVersionId as Id<'StorefrontShowcaseVersion'>),
  );
  const versionOf = new Map(versions.map((version) => [version.id, version] as const));
  const answer: LiveShowcase[] = [];
  for (const showcase of live) {
    const version = versionOf.get(showcase.liveVersionId as Id<'StorefrontShowcaseVersion'>);
    // A live version always exists (foreign key) and was checked at publish; a stored config
    // that no longer passes the schema is never served unchecked.
    if (version === undefined || version.showcaseId !== showcase.id) continue;
    const config = readConfig(showcase.content, version.config);
    if (config === null) continue;
    answer.push({
      id: showcase.id,
      content: showcase.content,
      versionId: version.id,
      stateCounter: showcase.stateCounter,
      // The window's end, or the current weekly slot's when that is nearer.
      endsAt: shownEnd.get(showcase.id) ?? null,
      config,
      items: version.items,
    });
  }
  return answer;
}

export type { LiveShowcase };
