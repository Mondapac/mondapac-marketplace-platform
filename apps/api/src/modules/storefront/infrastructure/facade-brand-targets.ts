import type { CallContext } from '@mondapac/shared-kernel';
import type { CatalogFacade } from '../../catalog';
import type { BrandTargets } from '../application/ports/brand-targets';

/** The most ids one `showcaseBrands` call takes. */
const BATCH = 24;

/** {@link BrandTargets} over catalog's facade. Any refusal or failure is null. */
export class FacadeBrandTargets implements BrandTargets {
  constructor(private readonly catalog: CatalogFacade) {}

  async liveBrands(
    context: CallContext,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, string> | null> {
    const live = new Map<string, string>();
    const wanted = [...new Set(ids)];
    try {
      for (let from = 0; from < wanted.length; from += BATCH) {
        const answer = await this.catalog.showcaseBrands(context, {
          kind: 'cards',
          brandIds: wanted.slice(from, from + BATCH),
        });
        if (!answer.ok || answer.value.kind !== 'cards') return null;
        for (const brand of answer.value.brands) live.set(brand.id, brand.slug);
      }
    } catch {
      return null;
    }
    return live;
  }
}
