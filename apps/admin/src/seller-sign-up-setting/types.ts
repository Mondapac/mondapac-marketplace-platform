// The Seller sign-up switch of the Market (apps/api settings module; seller sign-up journey PR 0.4).
// The panel shows what the API answers; it decides nothing.

export const SELLER_SIGN_UP_VIEW_PERMISSION = 'settings.seller-sign-up.view';
/** Protected: every change asks for a fresh two-step code. */
export const SELLER_SIGN_UP_MANAGE_PERMISSION = 'settings.seller-sign-up.manage';
export const SELLER_SIGN_UP_PATH = 'settings/admin/seller-sign-up';
export const SELLER_SIGN_UP_HREF = '/settings/seller-sign-up';
export const SELLER_SIGN_UP_CODE = 'seller-sign-up';

export interface SellerSignUpAnswer {
  readonly open: boolean;
  /** 0 while the Market starts from its configuration, then 1, 2, ... per change. */
  readonly version: number;
  /** Whether a change is reviewed in this Market (Admin Inbox > System requests). */
  readonly reviewed: boolean;
}

/** The answer of the GET or PUT route, or null when it does not name the switch. */
export function sellerSignUpAnswerOf(body: unknown): SellerSignUpAnswer | null {
  const rows = (body as { settings?: unknown } | null)?.settings;
  if (!Array.isArray(rows)) return null;
  const row = rows.find(
    (candidate: { code?: unknown } | null) => candidate?.code === SELLER_SIGN_UP_CODE,
  ) as { value?: unknown; version?: unknown; review?: { reviewed?: unknown } } | undefined;
  if (row === undefined || typeof row.version !== 'number') return null;
  if (row.value !== 'on' && row.value !== 'off') return null;
  return {
    open: row.value === 'on',
    version: row.version,
    reviewed: row.review?.reviewed === true,
  };
}
