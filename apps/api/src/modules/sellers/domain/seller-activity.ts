// The Activity tab of the admin seller page (seller page v2, phase 9): the audit rows of every
// module whose target id is the seller's id, grouped in areas. Who, what, which fields and when:
// never a value, an amount or a reason text (the reader drops the sides after naming the fields).

/**
 * The target types keyed by the seller's id, by area. Each was checked against its writers: the
 * target id of every action of these types is the seller id. Types keyed by another id (a payout
 * hold, a refund limit, an override, a seller category) are not here; they name the seller only in
 * a side, which no index covers (future register FE-20261208-admin-seller-activity-side-keyed).
 */
export const SELLER_ACTIVITY_AREAS = {
  access: ['identity.seller-access'],
  store: ['sellers.seller'],
  money: [
    'commission-payouts.seller-commission-rate',
    'commission-payouts.seller-payout-terms',
    'payments.connected-account',
  ],
  delivery: ['shipping.seller-delivery-methods'],
  plan: ['memberships.seller-plan'],
  'offer-review': ['catalog.seller-review-standing'],
  goals: ['reporting.seller-goal'],
} as const satisfies Readonly<Record<string, readonly string[]>>;

export type SellerActivityArea = keyof typeof SELLER_ACTIVITY_AREAS;
export const SELLER_ACTIVITY_AREA_IDS = Object.keys(SELLER_ACTIVITY_AREAS) as SellerActivityArea[];

/** Every target type of the tab. */
export const SELLER_ACTIVITY_TARGET_TYPES: readonly string[] =
  Object.values(SELLER_ACTIVITY_AREAS).flat();

/** The area of a target type (every row read has one). */
export function areaOf(targetType: string): SellerActivityArea | null {
  for (const area of SELLER_ACTIVITY_AREA_IDS) {
    if ((SELLER_ACTIVITY_AREAS[area] as readonly string[]).includes(targetType)) return area;
  }
  return null;
}

/**
 * Side keys that are never shown as a changed field: versions, proofs, request and decision ids,
 * and the Market figures a row repeats for context. What is left names the setting that changed.
 */
export const SELLER_ACTIVITY_IGNORED_KEYS: readonly string[] = [
  'version',
  'requestId',
  'decisionId',
  'basisId',
  'changeId',
  'stepUpSessionId',
  'stepUpVerifiedAt',
  'boundSubjectId',
  'sellerId',
  'accountId',
  'revisionId',
  'previousRevisionId',
  'marketRateBps',
  'belowMarketRate',
  'reasonCode',
];

/** The views of the tab: every row, rows a person did, rows the platform did on its own. */
export const SELLER_ACTIVITY_VIEWS = ['all', 'people', 'system'] as const;
export type SellerActivityView = (typeof SELLER_ACTIVITY_VIEWS)[number];

/** The optional columns of the file, in the order the panel may ask for them. */
export const SELLER_ACTIVITY_EXPORT_COLUMNS = ['area', 'acting-as', 'row-id'] as const;
export type SellerActivityExportColumn = (typeof SELLER_ACTIVITY_EXPORT_COLUMNS)[number];

/** The search box: letters, digits, spaces, dots and hyphens; spaces become hyphens. */
export const SELLER_ACTIVITY_SEARCH = /^[A-Za-z0-9 .-]{1,80}$/;

/** The action text of a search: lower case, runs of spaces as one hyphen; null when empty. */
export function actionTextOf(text: string): string | null {
  const normalised = text.trim().toLowerCase().replace(/\s+/g, '-');
  return normalised === '' ? null : normalised;
}

/** The words of an action code for a file: `sellers.ai-access.changed` is "Ai access changed". */
export function actionWords(action: string): string {
  const parts = action.split('.');
  const words = parts.slice(1).join(' ').replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
