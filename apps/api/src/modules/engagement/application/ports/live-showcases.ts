import type { CallContext } from '@mondapac/shared-kernel';

/**
 * Which showcases buyers are shown now (storefront's public contract, behind a port so the
 * application layer imports no other module). Ids only.
 */
export interface LiveShowcaseIds {
  /**
   * The ids among `ids` (at most 8) of the showcases that are live now in the call's Market; a
   * draft, paused, archived, scheduled, ended, unknown or other-Market showcase is left out, and
   * so is every id when storefront cannot answer, so nothing is counted for it.
   */
  of(context: CallContext, ids: readonly string[]): Promise<ReadonlySet<string>>;
}

export const LIVE_SHOWCASE_IDS = Symbol('LIVE_SHOWCASE_IDS');
