import { ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { LiveShowcase } from '../contracts/storefront.facade';
import { MAX_SHOWCASES_PER_PAGE, readConfig, showcaseStatusOf } from '../domain/showcases';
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
      const showcases = (await deps.showcases.findShowcases(context.market, ids)).filter(
        (showcase) => showcase.liveVersionId !== null && showcaseStatusOf(showcase, now) === 'live',
      );
      const versions = await deps.showcases.versionsByIds(
        context.market,
        showcases.map((showcase) => showcase.liveVersionId as Id<'StorefrontShowcaseVersion'>),
      );
      const versionOf = new Map(versions.map((version) => [version.id, version] as const));
      const byId = new Map<Id<'StorefrontShowcase'>, LiveShowcase>();
      for (const showcase of showcases) {
        const version = versionOf.get(showcase.liveVersionId as Id<'StorefrontShowcaseVersion'>);
        // A live version always exists (foreign key) and was checked at publish; a stored config
        // that no longer passes the schema is never served unchecked.
        if (version === undefined || version.showcaseId !== showcase.id) continue;
        const config = readConfig(showcase.content, version.config);
        if (config === null) continue;
        byId.set(showcase.id, {
          id: showcase.id,
          content: showcase.content,
          versionId: version.id,
          stateCounter: showcase.stateCounter,
          endsAt: showcase.endsAt,
          config,
          items: version.items,
        });
      }
      return ok(ids.flatMap((id) => (byId.has(id) ? [byId.get(id) as LiveShowcase] : [])));
    },
    { readOnly: true },
  );
}

export type { LiveShowcase };
