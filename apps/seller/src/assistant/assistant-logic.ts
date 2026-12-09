// The seller assistant panel's pure parts (seller assistant phase 0, PR 2): where the button
// shows, the API shapes, the usage line and the reply of one turn. No React here.

/** The permission that lets a member use the assistant (the API checks it on every request). */
export const ASSISTANT_PERMISSION = 'assistant.seller-assistant.use';

export const ASSISTANT_PATH = 'assistant/own/seller-assistant';
export const TODAY_PATH = 'assistant/own/seller-assistant/today';
export const ASSISTANT_MESSAGES_PATH = 'assistant/own/seller-assistant/messages';

/** The longest message the API takes (characters). */
export const MESSAGE_MAX = 1000;

export type AssistantState = 'available' | 'limit-reached' | 'paused' | 'not-in-plan' | 'off';

export interface AssistantUsage {
  readonly messagesUsed: number;
  readonly messagesPerMonth: number;
  /** ISO date: when the team's count starts again. */
  readonly resetsOn: string;
}

export interface AssistantStatus {
  readonly state: AssistantState;
  readonly usage: AssistantUsage | null;
  readonly features: readonly string[];
  readonly retentionDays: number | null;
}

export interface AssistantReply {
  readonly conversationId: string;
  readonly sentences: readonly string[];
  readonly notices: readonly string[];
  readonly usage: AssistantUsage;
  /** The bulk edit this message prepared (phase 2): counts and the search, never a value. */
  readonly changeSet?: BulkEditCardBody | null;
  /** A bulk edit of more than 200 Offers the seller must continue themselves. */
  readonly confirmBulkEdit?: BulkEditConfirmBody | null;
}

/** The seller's own Continue on a large bulk edit (no model; the server parses the card again). */
export const BULK_EDITS_PATH = 'assistant/own/seller-assistant/change-sets/bulk-edits';

export interface BulkEditSearchBody {
  readonly text: string | null;
  readonly status: string | null;
}

/** A prepared bulk edit as the reply (or the Continue route) answers it. */
export interface BulkEditCardBody {
  readonly changeSetId: string;
  readonly field: 'price' | 'stock';
  readonly search: BulkEditSearchBody;
  readonly offers: number;
  readonly rows: number;
  readonly unchanged: number;
  readonly withheld: number;
  readonly outOfRange: number;
  readonly skipped: number;
  readonly allLocations: boolean;
  readonly expiresAt: string;
}

export interface BulkEditConfirmBody {
  readonly search: BulkEditSearchBody;
  readonly offers: number;
  /** The instruction as the server wrote it; sent back unchanged. */
  readonly change: Readonly<Record<string, unknown>>;
}

/** The review page of a prepared bulk edit. */
export const bulkEditHref = (changeSetId: string): string =>
  `/offers/bulk-edit?changeSet=${encodeURIComponent(changeSetId)}`;

/** One line of the conversation as the panel shows it. */
export type ChatLine =
  | { readonly role: 'seller'; readonly text: string }
  | {
      readonly role: 'assistant';
      readonly sentences: readonly string[];
      readonly notices: readonly string[];
      readonly changeSet?: BulkEditCardBody | null;
      readonly confirm?: BulkEditConfirmBody | null;
    };

/**
 * The pages the assistant is on (owner decision Q1, 25 Nov 2026): Products, Offers, Add offer
 * (the quick entry under /offers/new) and an Offer's own pages.
 */
export function assistantOnPage(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, '') || '/';
  return path === '/products' || path === '/offers' || path.startsWith('/offers/');
}

/** Whether the shell offers the button: an approved seller's member holding the permission. */
export function offersAssistant(accessState: string, permissionKeys: readonly string[]): boolean {
  return accessState === 'approved' && permissionKeys.includes(ASSISTANT_PERMISSION);
}

/** The menu items whose pages can carry the assistant (the shell asks the API only there). */
export const ASSISTANT_MENU_IDS: readonly string[] = ['s_products', 's_offers'];

/**
 * Whether the server's answer shows the button: never while the assistant is off (the Market's
 * switch, the seller's AI switch, no model, Login as Seller), so a member never meets a button
 * that only says "off" (Hadi, review of PR 1757). Not in plan, paused and the month used up still
 * show it, with their own message.
 */
export function showsAssistantButton(status: { readonly state: string } | null): boolean {
  return status !== null && status.state !== 'off';
}

/** Messages left this month for the whole team, never below zero. */
export function messagesLeft(usage: AssistantUsage): number {
  return Math.max(0, usage.messagesPerMonth - usage.messagesUsed);
}

/** A trimmed message the API would take, or null (empty, or longer than {@link MESSAGE_MAX}). */
export function sendable(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length === 0 || [...trimmed].length > MESSAGE_MAX) return null;
  return trimmed;
}

/** The notice codes the panel has text for; any other code shows the general one. */
export const KNOWN_NOTICES = [
  'unavailable',
  'refused',
  'blocked-word',
  'see-cards',
  'see-certification',
  'tool-failed',
] as const;
export type KnownNotice = (typeof KNOWN_NOTICES)[number];

export function noticeKey(code: string): KnownNotice | 'other' {
  return (KNOWN_NOTICES as readonly string[]).includes(code) ? (code as KnownNotice) : 'other';
}

/** The state a refused message moves the panel to, or null when the panel stays as it is. */
export function stateAfterFailure(code: string): AssistantState | null {
  switch (code) {
    case 'assistant.limit-reached':
      return 'limit-reached';
    case 'assistant.paused':
      return 'paused';
    case 'assistant.not-in-plan':
      return 'not-in-plan';
    case 'assistant.off':
    case 'assistant.unavailable':
    case 'access.denied':
    case 'access.acting-as-refused':
      return 'off';
    default:
      return null;
  }
}

/** A new conversation id: a canonical UUID v7 (the API takes nothing else). */
export function newConversationId(now: number = Date.now()): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let ms = now;
  for (let i = 5; i >= 0; i -= 1) {
    bytes[i] = ms % 256;
    ms = Math.floor(ms / 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The Today card as the API answers it (seller assistant phase 3): counts only. */
export interface TodayBody {
  readonly offers: {
    readonly drafts: number;
    readonly inReview: number;
    readonly changesNeeded: number;
    readonly badgePaused: number;
    /** `badgePaused` is "or more". */
    readonly capped: boolean;
  } | null;
  readonly stock: { readonly low: number; readonly out: number; readonly capped: boolean } | null;
  readonly asOf: string;
}

export const TODAY_ROWS = [
  'drafts',
  'in-review',
  'changes-needed',
  'out-of-stock',
  'low-stock',
  'badge-paused',
] as const;
export type TodayRowKey = (typeof TODAY_ROWS)[number];

export interface TodayRow {
  readonly key: TodayRowKey;
  readonly count: number;
  /** The count is "N or more". */
  readonly capped: boolean;
  /** Where the row leads, or null when the panel has no page for it. */
  readonly href: string | null;
}

/**
 * The rows the card shows, most urgent first: only those with something to do, so a seller
 * with nothing waiting sees the empty line instead of zeros. Offer rows lead to the Offers list
 * (its tabs hold the stages); the paused-badge row leads to the certificates; a stock row has no
 * list page to lead to.
 */
export function todayRows(body: TodayBody): readonly TodayRow[] {
  const rows: TodayRow[] = [];
  const add = (key: TodayRowKey, count: number, capped: boolean, href: string | null) => {
    if (count > 0) rows.push({ key, count, capped, href });
  };
  // Most urgent first: an Offer a paused tag keeps off sale, then stock that is out, then Offers sent
  // back, low stock, Offers in review and last the drafts (Reza, review of PR 1801).
  if (body.offers !== null) {
    add('badge-paused', body.offers.badgePaused, body.offers.capped, '/settings/certificates');
  }
  if (body.stock !== null) add('out-of-stock', body.stock.out, body.stock.capped, null);
  if (body.offers !== null) add('changes-needed', body.offers.changesNeeded, false, '/offers');
  if (body.stock !== null) add('low-stock', body.stock.low, body.stock.capped, null);
  if (body.offers !== null) {
    add('in-review', body.offers.inReview, false, '/offers');
    add('drafts', body.offers.drafts, false, '/offers');
  }
  return rows;
}

/** Whether the card is asked for: the plan and Market offer the `today` feature and the panel works. */
export function showsToday(status: AssistantStatus | null): boolean {
  return (
    status !== null &&
    (status.state === 'available' ||
      status.state === 'limit-reached' ||
      status.state === 'paused') &&
    status.features.includes('today')
  );
}
