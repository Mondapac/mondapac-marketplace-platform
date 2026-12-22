import type { CallContext } from '@mondapac/shared-kernel';
import type { LiveShowcaseIds } from '../application/ports/live-showcases';
import type { StorefrontFacade } from '../../storefront';

/**
 * {@link LiveShowcaseIds} on storefront's public facade. The caller's `CallContext` goes through
 * unchanged. A refusal counts as "nothing is live", so nothing is counted.
 */
export class FacadeLiveShowcases implements LiveShowcaseIds {
  constructor(private readonly storefront: StorefrontFacade) {}

  async of(context: CallContext, ids: readonly string[]): Promise<ReadonlySet<string>> {
    if (ids.length === 0) return new Set();
    const answer = await this.storefront.liveShowcases(context, ids);
    return answer.ok ? new Set(answer.value.map((showcase) => showcase.id)) : new Set();
  }
}
