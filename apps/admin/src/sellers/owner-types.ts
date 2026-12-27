// Answer of GET identity/admin/sellers/:sellerId/owner (apps/api admin-sellers.dto.ts
// AdminSellerOwnerReadView; seller page v2, phase 7). The owner's name and address are personal
// data: escaped text only, never logged. The address is masked by the API unless this visit asked
// to see it (`?reveal=true`, one audited request, never kept).

/** Read the owner tab (identity.seller-access.view). */
export const OWNER_VIEW_PERMISSION = 'identity.seller-access.view';
/** Invite an owner for a seller that has none (identity.seller-account.create). */
export const OWNER_INVITE_PERMISSION = 'identity.seller-account.create';

export const ownerPath = (sellerId: string, reveal: boolean) =>
  `identity/admin/sellers/${sellerId}/owner${reveal ? '?reveal=true' : ''}`;

export interface SellerOwner {
  readonly displayName: string | null;
  readonly email: string;
  readonly emailMasked: boolean;
  readonly emailVerified: boolean;
  readonly lastSignInAt: string | null;
  readonly secondFactor: 'on' | 'off';
}

export interface SellerOwnerInvitation {
  readonly email: string;
  readonly sentAt: string;
  readonly expiresAt: string | null;
}

export interface SellerSuspension {
  readonly kind: 'suspended' | 'reinstated';
  readonly decidedAt: string;
  readonly decidedBy: { readonly kind: 'admin' | 'system'; readonly displayName: string | null };
}

/** One more application an admin allowed, with the internal note (never shown to the seller). */
export interface SellerReapplyAllowance {
  readonly allowedAt: string;
  readonly allowedBy: string | null;
  readonly reason: string | null;
}

export interface SellerOwnerRead {
  readonly sellerId: string;
  readonly state: string;
  readonly owner: SellerOwner | null;
  readonly invitation: SellerOwnerInvitation | null;
  readonly suspensions: {
    readonly entries: readonly SellerSuspension[];
    readonly truncated: boolean;
  } | null;
  /** Absent from an API older than the panel; null when they could not be read. */
  readonly reapplyAllowances?: readonly SellerReapplyAllowance[] | null;
}
