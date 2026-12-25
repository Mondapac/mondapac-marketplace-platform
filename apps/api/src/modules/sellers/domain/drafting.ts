// Drafting before approval (ADR-0071 decision 2): the words of its contract.

/** Why a seller may use a page that drafting opens; `drafting` never means "may sell". */
export type DraftingStanding = 'approved' | 'drafting';

/** The contract's answer: everything that is not clearly open is `closed`. */
export type DraftingEligibility = DraftingStanding | 'closed';
