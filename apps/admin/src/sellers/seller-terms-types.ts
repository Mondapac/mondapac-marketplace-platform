// Answer of GET sellers/admin/:sellerId/seller-terms (apps/api terms-request.controller.ts): whether a
// new version of the Seller terms waits for the seller's owner, and the last request it accepted.

export const SELLER_TERMS_VIEW_PERMISSION = 'sellers.seller.view';
export const sellerTermsPath = (sellerId: string): string =>
  `sellers/admin/${sellerId}/seller-terms`;

export interface SellerTermsState {
  /** `stopped`: not accepted in time, so buyers cannot buy from the seller. */
  readonly state: 'none' | 'asked' | 'stopped';
  readonly request: {
    readonly versionNo: number;
    readonly askedAt: string;
    /** The start of the day after the last day to accept, in `timeZone`. */
    readonly dueAt: string;
    readonly timeZone: string;
    readonly stops: boolean;
    /** The owner was emailed; sales never stop before that. */
    readonly told: boolean;
  } | null;
  readonly accepted: { readonly versionNo: number; readonly at: string } | null;
}
