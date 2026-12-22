import { Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import type { PagePreviewRead, StorefrontFacade } from '../../storefront';
import type { PagePreviews } from '../application/ports/page-previews';

/** {@link PagePreviews} through storefront's facade; a refusal is `invalid`, a fault null. */
export class FacadePagePreviews implements PagePreviews {
  private readonly logger = new Logger('PagePreviews');

  constructor(private readonly storefront: StorefrontFacade) {}

  async redeem(context: CallContext, token: unknown): Promise<PagePreviewRead | 'invalid' | null> {
    try {
      const result = await this.storefront.redeemPagePreview(context, token);
      return result.ok ? result.value : 'invalid';
    } catch (error) {
      this.logger.warn({
        msg: 'search.page-preview-read-failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return null;
    }
  }
}
