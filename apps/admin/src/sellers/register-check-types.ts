// Answers of GET and POST sellers/admin/:sellerId/register-check (apps/api
// review-register-check.dto.ts): where the number the seller's file holds now stands against the
// business register. Results only, never the number or a register value.

export const registerCheckPath = (sellerId: string) => `sellers/admin/${sellerId}/register-check`;

/** Deletes the business name that came from the register from everything of this seller. */
export const registerNameRemovePath = (sellerId: string) =>
  `sellers/admin/${sellerId}/register-name/remove`;

export const REGISTER_STATES = [
  'not-performed',
  'active',
  'negative',
  'unavailable',
  'stale',
] as const;

export interface RegisterCheckRead {
  readonly lookup: 'configured' | 'none';
  readonly identifierSaved: boolean;
  readonly state: string;
  readonly checkedAt: string | null;
  readonly blocksSubmit: boolean;
  /** Something of the seller holds a name that came from the register; absent from an older API. */
  readonly registerNameStored?: boolean;
}

export interface RegisterRelookupRead {
  /** What the register said this time. */
  readonly answer: string;
  /** Where the number stands now. */
  readonly state: string;
}
