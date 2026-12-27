// Answers of GET reviews/admin/moderation[/:id] and the action routes (buyer reviews, package 2).

export const VIEW_PERMISSION = 'reviews.moderation.queue';
export const MODERATE_PERMISSION = 'reviews.moderation.moderate';
export const REMOVE_PERMISSION = 'reviews.moderation.remove';
export const PAGE_SIZE = 25;

export const TABS = ['held', 'reported', 'actioned'] as const;
export type Tab = (typeof TABS)[number];

export const ACTIONS = ['publish', 'hide', 'restore', 'remove', 'dismiss-reports'] as const;
export type Action = (typeof ACTIONS)[number];

/**
 * The reason codes of each action (the API's closed lists). There is no reason for a negative
 * review or a seller request: a true negative review is never hidden for being negative.
 */
export const REASONS: Readonly<Record<Action, readonly string[]>> = {
  publish: ['checked-ok'],
  hide: [
    'personal-information',
    'abusive',
    'irrelevant',
    'not-a-purchase',
    'extortion',
    'incentivised',
    'spam',
    'other',
  ],
  restore: ['reinstated', 'hidden-in-error'],
  remove: ['illegal', 'defamatory', 'personal-information', 'abusive'],
  'dismiss-reports': ['not-against-policy', 'duplicate'],
};

/** Why a moderator takes one photo off a review (the API's closed list, reviews v2 phase 6). */
export const PHOTO_REMOVE_REASONS = [
  'personal-information',
  'offensive',
  'not-the-product',
  'low-quality',
  'other',
] as const;

/** One photo of a review: its public id and the size of its large rendition. */
export interface ReviewPhoto {
  readonly id: string;
  readonly width: number;
  readonly height: number;
}

export interface ReviewRow {
  readonly id: string;
  readonly productId: string;
  readonly offerId: string;
  readonly sellerId: string;
  readonly rating: number;
  readonly title: string | null;
  readonly body: string | null;
  readonly locale: string;
  readonly status: string;
  readonly createdAt: string;
  readonly editedAt: string | null;
  readonly openReports: number;
  readonly signalCodes: readonly string[];
  /** The categories of the blocked words that held it (English names; blocked words phase 4). */
  readonly blockedWordCategories?: readonly string[];
  /** The seller disputes an illness it describes: hidden, to be checked by then. Absent from an older API. */
  readonly checkDueAt?: string | null;
}

export interface HistoryRow {
  readonly action: string;
  readonly reasonCode: string;
  readonly fromStatus: string | null;
  readonly toStatus: string;
  readonly byModerator: boolean;
  readonly at: string;
}

export interface ReviewDetail extends ReviewRow {
  readonly reportReasons: readonly { readonly reasonCode: string; readonly count: number }[];
  readonly history: readonly HistoryRow[];
  readonly allowedActions: readonly string[];
  /** The review's photos (reviews v2 phase 6); absent from an older API. */
  readonly photos?: readonly ReviewPhoto[];
}

export interface QueuePage {
  readonly tab: Tab;
  readonly items: readonly ReviewRow[];
  readonly nextCursor: string | null;
  readonly counts: Readonly<Record<Tab, number>>;
}
