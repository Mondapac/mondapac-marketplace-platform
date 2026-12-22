import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { LiveShowcase, StorefrontFacade } from '../../storefront';
import type { ShowcaseDefinitions } from '../application/ports/showcase-sources';

/**
 * {@link ShowcaseDefinitions} over storefront's `liveShowcases` (rule `anonymous`), with the
 * request's context unchanged. Any refusal or failure is `null`: the caller fails closed.
 */
export class FacadeShowcaseDefinitions implements ShowcaseDefinitions {
  constructor(private readonly storefront: StorefrontFacade) {}

  async live(
    context: CallContext,
    ids: readonly Id<'StorefrontShowcase'>[],
  ): Promise<readonly LiveShowcase[] | null> {
    try {
      const result = await this.storefront.liveShowcases(context, ids);
      return result.ok ? result.value : null;
    } catch {
      return null;
    }
  }
}
