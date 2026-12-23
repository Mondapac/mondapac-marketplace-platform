import type { CallContext } from '@mondapac/shared-kernel';
import type { PagePreviewRead } from '../../../storefront';

/**
 * storefront's page preview links (page editor PR 1.1): spends one and answers the page version
 * and the showcases to draw on it. `invalid`: the link cannot be used (all reasons alike); null: a
 * fault.
 */
export interface PagePreviews {
  redeem(context: CallContext, token: unknown): Promise<PagePreviewRead | 'invalid' | null>;
}

export const PAGE_PREVIEWS = Symbol('SEARCH_PAGE_PREVIEWS');
