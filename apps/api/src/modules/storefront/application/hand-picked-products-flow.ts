import { ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { MAX_HAND_PICKED_LISTS, type HandPickedProducts } from '../contracts/storefront.facade';
import { readConfig } from '../domain/showcases';
import type { StorefrontDependencies } from './storefront-dependencies';

/**
 * The published product list of each showcase of `ids` whose products an admin picked by hand, for
 * promotions aimed at a collection (marketing plan PR 2.1). A showcase that was never published,
 * is archived, shows brands or categories, or fills itself (specials, bestsellers, a category) is
 * left out, and so is an unknown id and another Market's. Whether buyers see the showcase now (its
 * window, its weekly hours, a pause) does not matter: a promotion has dates of its own.
 */
export async function handPickedProducts(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly ids: readonly string[] },
): Promise<Result<HandPickedProducts, never>> {
  const asked = Array.isArray(input?.ids) ? input.ids.slice(0, MAX_HAND_PICKED_LISTS) : [];
  const ids = [
    ...new Set(
      asked.flatMap((value) => {
        const parsed = typeof value === 'string' ? parseId<'StorefrontShowcase'>(value) : null;
        return parsed !== null && parsed.ok ? [parsed.value] : [];
      }),
    ),
  ];
  if (ids.length === 0) return ok(new Map());
  return deps.unitOfWork.run<HandPickedProducts, never>(
    context.market,
    async () => {
      const showcases = (await deps.showcases.findShowcases(context.market, ids)).filter(
        (showcase) =>
          showcase.content === 'product' &&
          showcase.state !== 'archived' &&
          showcase.liveVersionId !== null,
      );
      const versions = await deps.showcases.versionsByIds(
        context.market,
        showcases.map((showcase) => showcase.liveVersionId as Id<'StorefrontShowcaseVersion'>),
      );
      return ok(
        new Map(
          versions.flatMap((version) => {
            const config = readConfig('product', version.config);
            return config?.source.kind === 'chosen'
              ? [[version.showcaseId, version.items.chosen as readonly Id<'Product'>[]] as const]
              : [];
          }),
        ),
      );
    },
    { readOnly: true },
  );
}
