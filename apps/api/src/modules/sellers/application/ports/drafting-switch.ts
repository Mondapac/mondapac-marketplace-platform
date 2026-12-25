/**
 * Whether this stack lets a waiting seller prepare its store (ADR-0071 decision 2;
 * `SELLER_DRAFTING_BEFORE_APPROVAL`). Off in every deployed environment until the purge also
 * deletes what such a seller saved.
 */
export interface DraftingSwitch {
  readonly on: boolean;
}

export const DRAFTING_SWITCH = Symbol('DRAFTING_SWITCH');
