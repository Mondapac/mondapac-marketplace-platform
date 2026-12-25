import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { StorefrontCampaignFacade } from '../../storefront';
import type { CampaignContent, CampaignContentView } from '../application/ports/campaign-content';
import { contentKey, type ContentKind, type ContentRef } from '../domain/content';

/** {@link CampaignContent} through storefront's facade, with the caller's own context (R3). */
export class StorefrontCampaignContent implements CampaignContent {
  constructor(private readonly storefront: StorefrontCampaignFacade) {}

  async describe(context: CallContext, kind: ContentKind, refs: readonly ContentRef[]) {
    const read = await this.storefront.contentOf(context, kind, refs);
    if (read.ok) {
      // Its answer names only refs that were asked for, so the ids are the ones sent.
      const views = read.value as readonly CampaignContentView[];
      return ok(new Map(views.map((one) => [contentKey(one), one])));
    }
    return err(
      read.error.code === 'access.unavailable' ? ('unavailable' as const) : ('denied' as const),
    );
  }
}
