import type { MarketId } from '@mondapac/shared-kernel';

/** Whether a waiting seller may prepare its store (ADR-0071 decision 2). */
export interface DraftingSwitch {
  isOpenIn(marketId: MarketId): boolean;
}

export const DRAFTING_SWITCH = Symbol('DRAFTING_SWITCH');
