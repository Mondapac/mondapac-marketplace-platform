import type { MarketContext } from '@mondapac/shared-kernel';
import { Prisma } from '../../generated/prisma/client';
import { NamedStatementRefusedError } from '../unit-of-work/errors';
import { MAX_LOCK_TIMEOUT_MS } from '../unit-of-work/unit-of-work';

/**
 * The raw SQL of the platform (platform persistence design, "P", 4.2): a closed list of named
 * statements, each with a fixed text, the Market and tenant bound here from the open unit and
 * never from the caller, and every other value a bound parameter.
 *
 * The market guard cannot parse SQL, so it refuses every raw operation except the exact texts
 * below, and for those it checks that the Market and tenant parameters are the open unit's.
 * Recognition is by text, not by object identity, because Prisma copies the `Sql` object
 * before the client extension sees it (measured). Modules cannot reach a raw client at all
 * (`PrismaService.tx` has no raw members; dependency-cruiser keeps them off the guarded
 * client), so this is a second line: a statement built by hand with these texts can lock
 * nothing outside the unit's own Market and tenant. Modules call the list through
 * `PrismaService.namedQuery`, never this file.
 */
export interface RawStatementRequest {
  readonly operation: string;
  readonly args: unknown;
}

const LOCK_TIMEOUT_TEXT = /^SET LOCAL lock_timeout = '([1-9][0-9]{0,3})ms'$/u;

/** True when the guard may let this raw operation through for a unit of `market`. */
export function isApprovedStatement(request: RawStatementRequest, market: MarketContext): boolean {
  const { operation, args } = request;
  if (typeof args !== 'object' || args === null) return false;
  const { sql, values } = args as { sql?: unknown; values?: unknown };
  if (typeof sql !== 'string' || !Array.isArray(values)) return false;
  if (operation === '$queryRaw') {
    if (
      sql === SHARE_PENDING_SUBMISSION_TEXT ||
      sql === SHARE_CERTIFICATION_TYPE_TEXT ||
      sql === SHARE_CERTIFICATION_ISSUER_TEXT
    ) {
      return (
        values.length === 3 &&
        values[0] === market.marketId &&
        values[1] === market.tenantId &&
        typeof values[2] === 'string'
      );
    }
    if (sql === LOCK_ENGAGEMENT_ACCOUNT_SHARED_TEXT || sql === LOCK_ENGAGEMENT_ACCOUNT_TEXT) {
      return (
        values.length === 3 &&
        values[0] === market.marketId &&
        values[1] === market.tenantId &&
        typeof values[2] === 'string' &&
        UUID.test(values[2])
      );
    }
    if (sql === LOCK_CATEGORY_SLUG_TEXT) {
      return (
        values.length === 3 &&
        values[0] === market.marketId &&
        values[1] === market.tenantId &&
        typeof values[2] === 'string' &&
        CATEGORY_SLUG.test(values[2])
      );
    }
    if (sql === LOCK_SELLER_SHELVES_TEXT || sql === LOCK_SELLER_PRODUCTS_TEXT) {
      return (
        values.length === 3 &&
        values[0] === market.marketId &&
        values[1] === market.tenantId &&
        typeof values[2] === 'string' &&
        UUID.test(values[2])
      );
    }
    if (
      sql === LOCK_DISPUTE_CASE_TEXT ||
      sql === LOCK_SELLER_ORDER_TEXT ||
      sql === LOCK_SELLER_REWARDS_TEXT ||
      sql === LOCK_REVIEWS_ACCOUNT_TEXT ||
      sql === LOCK_ADDRESS_BOOK_TEXT ||
      sql === LOCK_ASSISTANT_ACCOUNT_TEXT ||
      sql === LOCK_ACCOUNT_PAYMENTS_TEXT ||
      sql === LOCK_INVITATION_TEXT ||
      sql === LOCK_JOIN_CODE_TEXT
    ) {
      return (
        values.length === 3 &&
        values[0] === market.marketId &&
        values[1] === market.tenantId &&
        typeof values[2] === 'string' &&
        UUID.test(values[2])
      );
    }
    if (sql === LOCK_COURIER_INVOICES_TEXT) {
      return (
        values.length === 3 &&
        values[0] === market.marketId &&
        values[1] === market.tenantId &&
        typeof values[2] === 'string' &&
        FLEET_CODE.test(values[2])
      );
    }
    if (sql === LOCK_PAYOUT_CURSORS_TEXT) {
      return values.length === 2 && values[0] === market.marketId && values[1] === market.tenantId;
    }
    if (sql === LOCK_SERVICE_AREA_SET_SHARED_TEXT || sql === LOCK_SERVICE_AREA_SET_TEXT) {
      return values.length === 2 && values[0] === market.marketId && values[1] === market.tenantId;
    }
    if (
      sql === LOCK_TRANSLATION_SYNC_TEXT ||
      sql === LOCK_CATEGORY_DIFFERENCES_TEXT ||
      sql === LOCK_BLOG_CATEGORIES_TEXT ||
      sql === LOCK_BLOG_TAGS_TEXT
    ) {
      return values.length === 2 && values[0] === market.marketId && values[1] === market.tenantId;
    }
    if (sql === LOCK_SETTINGS_PAGE_TEXT) {
      return (
        values.length === 3 &&
        values[0] === market.marketId &&
        values[1] === market.tenantId &&
        typeof values[2] === 'string' &&
        (SETTINGS_LOCKED_PAGES as readonly string[]).includes(values[2])
      );
    }
    if (sql === LOCK_CONNECTION_TEXT) {
      return (
        values.length === 3 &&
        values[0] === market.marketId &&
        values[1] === market.tenantId &&
        typeof values[2] === 'string' &&
        CONNECTION_SERVICE_CODE.test(values[2])
      );
    }
    if (sql === BUYER_FIRST_WITH_SELLERS_TEXT) {
      return (
        values.length === 4 &&
        values[0] === market.marketId &&
        values[1] === market.tenantId &&
        typeof values[2] === 'string' &&
        UUID.test(values[2]) &&
        Array.isArray(values[3]) &&
        values[3].length >= 1 &&
        values[3].length <= MAX_BUYER_FIRST_SELLERS &&
        values[3].every((id: unknown) => typeof id === 'string' && UUID.test(id))
      );
    }
    if (sql === WALLET_BALANCE_MISMATCHES_TEXT) {
      return (
        values.length === 11 &&
        values
          .slice(0, 10)
          .every((value, n) => value === (n % 2 === 0 ? market.marketId : market.tenantId)) &&
        withinLimit(values[10], MAX_WALLET_MISMATCHES)
      );
    }
    if (sql === WALLET_UNBALANCED_JOURNALS_TEXT) {
      return (
        values.length === 7 &&
        values[0] === market.marketId &&
        values[1] === market.tenantId &&
        typeof values[2] === 'string' &&
        UUID.test(values[2]) &&
        withinLimit(values[3], MAX_WALLET_JOURNAL_PAGE) &&
        values[4] === market.marketId &&
        values[5] === market.tenantId &&
        withinLimit(values[6], MAX_WALLET_MISMATCHES)
      );
    }
    if (sql === PAYOUT_BOOK_FAULTS_TEXT || sql === REWARD_BOOK_FAULTS_TEXT) {
      const scoped = values.slice(0, 2).concat(values.slice(4, -1));
      return (
        values.length === (sql === PAYOUT_BOOK_FAULTS_TEXT ? 11 : 7) &&
        scoped.every((value, n) => value === (n % 2 === 0 ? market.marketId : market.tenantId)) &&
        typeof values[2] === 'string' &&
        UUID.test(values[2]) &&
        withinLimit(values[3], MAX_BOOK_FAULTS_PAGE) &&
        withinLimit(values.at(-1), MAX_BOOK_FAULTS)
      );
    }
    if (sql === OWED_TO_SELLERS_TEXT) {
      // By its place: a Market id may look like a currency.
      const currency: unknown = values[2];
      const now: unknown = values.find(isInstantText);
      if (!isCurrency(currency) || !isInstantText(now)) return false;
      const expected = owedToSellersStatement(market, currency, now).values;
      return values.length === expected.length && values.every((value, n) => value === expected[n]);
    }
    if (sql === COMMISSION_OUTSIDE_TEXT) {
      const [sellerId, currency, limit] = [values[2], values[3], values.at(-1)] as unknown[];
      if (typeof sellerId !== 'string' || !UUID.test(sellerId) || !isCurrency(currency)) {
        return false;
      }
      if (!withinLimit(limit, MAX_COMMISSION_OUTSIDE)) return false;
      const params = { sellerId, currency, limit: limit };
      const expected = commissionOutsideStatement(market, params).values;
      return values.length === expected.length && values.every((value, n) => value === expected[n]);
    }
    if (sql === DUE_COMMISSION_RETURNS_TEXT) {
      const [now, createdBefore, limit] = [values[2], values[3], values[6]] as unknown[];
      if (!isUtcInstant(now) || !isUtcInstant(createdBefore)) return false;
      if (!withinLimit(limit, MAX_DUE_COMMISSION_RETURNS)) return false;
      const params = { now, createdBefore, limit: limit };
      const expected = dueCommissionReturnsStatement(market, params).values;
      return values.length === expected.length && values.every((value, n) => value === expected[n]);
    }
    if (sql === OWN_TAX_SUPPLIES_TEXT) {
      const [currency, from, to] = values.slice(2) as unknown[];
      if (!isCurrency(currency) || !isDay(from) || !isDay(to)) return false;
      const expected = ownTaxSuppliesStatement(market, currency, from, to).values;
      return values.length === expected.length && values.every((value, n) => value === expected[n]);
    }
    if (sql === LOCK_ORDER_NET_REVENUE_TEXT) {
      return (
        values.length === 3 &&
        values[0] === market.marketId &&
        values[1] === market.tenantId &&
        Array.isArray(values[2]) &&
        values[2].length >= 1 &&
        values[2].length <= MAX_LOCKED_NET_REVENUE_ORDERS &&
        values[2].every((id: unknown) => typeof id === 'string' && UUID.test(id))
      );
    }
    return (
      sql === LOCK_STOCK_ITEMS_TEXT &&
      values.length === 3 &&
      values[0] === market.marketId &&
      values[1] === market.tenantId &&
      Array.isArray(values[2])
    );
  }
  if (operation === '$executeRaw') {
    const match = LOCK_TIMEOUT_TEXT.exec(sql);
    return match !== null && values.length === 0 && Number(match[1]) <= MAX_LOCK_TIMEOUT_MS;
  }
  return false;
}

/**
 * `SET LOCAL lock_timeout` for the `lockTimeoutMs` option (inventory data design 4.2 L7). The
 * number is checked here as well as at the option, because `SET` takes no parameter and the
 * value is part of the text.
 */
export function lockTimeoutStatement(milliseconds: number): Prisma.Sql {
  if (!Number.isInteger(milliseconds) || milliseconds < 1 || milliseconds > MAX_LOCK_TIMEOUT_MS) {
    throw new RangeError('lock timeout out of range');
  }
  return Prisma.raw(`SET LOCAL lock_timeout = '${milliseconds}ms'`);
}

/** The most stock items one `inventory.lock-stock-items` call locks (inventory data design 4.3). */
export const MAX_LOCKED_STOCK_ITEMS = 1000;

const CATEGORY_SLUG = /^(?=.{2,80}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const isCurrency = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Z]{3}$/.test(value);

/** A calendar day, `YYYY-MM-DD`. The database refuses one that does not exist. */
const isDay = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

/** An instant as `Temporal.Instant` writes it: always UTC, with no, some or all of its fraction. */
const isInstantText = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/.test(value);

/** An integer from 1 to `max`: a bound LIMIT. */
const withinLimit = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max;

/** One locked stock item: the columns a stock writer decides from (inventory data design 4.3). */
export interface LockedStockItem {
  readonly id: string;
  readonly offerId: string;
  readonly variantId: string;
  readonly sourceId: string;
  readonly sellerId: string;
  readonly onHand: number;
  readonly retiredAt: Date | null;
  readonly version: number;
}

/** The root a review check or scope reading hangs on, share-locked (certification review R3). */
export interface SharedPendingRoot {
  readonly certificateId: string;
}

/** A certification type row, share-locked (certification slice 12). */
export interface SharedCertificationType {
  readonly status: string;
}

/** A certification issuer row, share-locked (certification slice 12). */
export interface SharedCertificationIssuer {
  readonly state: string;
  readonly typeId: string;
}

/** The answer of `engagement.lock-account`: the lock is held until the unit ends. */
export interface LockedEngagementAccount {
  readonly locked: true;
}

/** The answer of `reviews.lock-account`: the lock is held until the unit ends. */
export interface LockedReviewsAccount {
  readonly locked: true;
}

/** The answer of `sellers.lock-service-area-set`: the lock is held until the unit ends. */
export interface LockedServiceAreaSet {
  readonly locked: true;
}

/** The answer of `settings.lock-page`: the lock is held until the unit ends. */
export interface LockedSettingsPage {
  readonly locked: true;
}

/** The answer of `settings.lock-connection`: the lock is held until the unit ends. */
export interface LockedConnection {
  readonly locked: true;
}

/** The answer of `commission-payouts.lock-category-differences`: the lock is held until the unit ends. */
export interface LockedCategoryDifferences {
  readonly locked: true;
}
/** The answer of `languages.lock-translation-sync`: the lock is held until the unit ends. */
export interface LockedTranslationSync {
  readonly locked: true;
}

/** The answer of `blog.lock-categories`: the lock is held until the unit ends. */
export interface LockedBlogCategories {
  readonly locked: true;
}

/** The answer of `blog.lock-tags`: the lock is held until the unit ends. */
export interface LockedBlogTags {
  readonly locked: true;
}

/** The answer of `shipping.lock-courier-invoices`: the lock is held until the unit ends. */
export interface LockedCourierInvoices {
  readonly locked: true;
}

/** The answer of `customers.lock-address-book`: the lock is held until the unit ends. */
export interface LockedAddressBook {
  readonly locked: true;
}

/** The answer of `assistant.lock-account`: the lock is held until the unit ends. */
export interface LockedAssistantAccount {
  readonly locked: true;
}

/** The answer of `ordering.lock-account-payments`: the lock is held until the unit ends. */
export interface LockedAccountPayments {
  readonly locked: true;
}

/** The answer of `agents.lock-join-code`: the code row, locked until the unit ends. */
export interface LockedJoinCode {
  readonly codeId: string;
}

/** The answer of `identity.lock-invitation`: the lock is held until the unit ends. */
export interface LockedInvitation {
  readonly locked: true;
}

/** The answer of `catalog.lock-category-slug`: the lock is held until the unit ends. */
export interface LockedCategorySlug {
  readonly locked: true;
}

/** The answer of `catalog.lock-seller-shelves`: the lock is held until the unit ends. */
export interface LockedSellerShelves {
  readonly locked: true;
}

/** The answer of `catalog.lock-seller-products`: the lock is held until the unit ends. */
export interface LockedSellerProducts {
  readonly locked: true;
}

/** The answer of `commission-payouts.lock-dispute-case`: the case row, locked until the unit ends. */
export interface LockedDisputeCase {
  readonly disputeId: string;
}

/** The answer of `commission-payouts.lock-seller-order`: the lock is held until the unit ends. */
export interface LockedSellerOrder {
  readonly locked: true;
}

/** The answer of `commission-payouts.lock-payout-cursors`: how many rows are locked until the unit ends. */
export interface LockedPayoutCursors {
  readonly locked: number;
}

/** The answer of `commission-payouts.lock-seller-rewards`: the lock is held until the unit ends. */
export interface LockedSellerRewards {
  readonly locked: true;
}

/**
 * One row of `ordering.buyer-first-with-sellers`: the buyer's earliest paid seller order of one
 * seller, with its order and the order's payment time.
 */
export interface BuyerFirstWithSeller {
  readonly sellerId: string;
  readonly sellerOrderId: string;
  readonly orderId: string;
  readonly confirmedAt: Date;
}

/** The most sellers one `ordering.buyer-first-with-sellers` call asks about. */
export const MAX_BUYER_FIRST_SELLERS = 100;

/** The most orders one `reporting.lock-order-net-revenue` call locks. */
export const MAX_LOCKED_NET_REVENUE_ORDERS = 1000;

/** The answer of `reporting.lock-order-net-revenue`: one order's row, locked until the unit ends. */
export interface LockedOrderNetRevenue {
  readonly orderId: string;
}

/** The most mismatches one wallet reconcile statement answers. */
export const MAX_WALLET_MISMATCHES = 101;

/** The most journals one `wallet.unbalanced-journals` call reads. */
export const MAX_WALLET_JOURNAL_PAGE = 10_000;

/** The most payouts or rewards one `commission-payouts.*-book-faults` call reads. */
export const MAX_BOOK_FAULTS_PAGE = 5000;
/** The most faults one of those calls answers. */
export const MAX_BOOK_FAULTS = 501;

/**
 * One seller's money that is not paid out, minor units, as the database counts it. What is on hold,
 * what is blocked and what the seller owes is told apart by commission-payouts
 * (domain/owed-to-sellers.ts).
 */
export interface OwedToSellerRow {
  readonly sellerId: string;
  /** Why the last payout run did not pay the seller; null when it did, or never looked. */
  readonly blockReason: string | null;
  /** When the run looks at the seller next, never before `now`. */
  readonly nextSlotAt: Date;
  /** An active hold over the whole seller. */
  readonly sellerHeld: boolean;
  /** Open seller orders (worth something, in no payout) with a hold of their own. */
  readonly heldOrders: bigint;
  /** Every other open seller order: eligible now, by the next slot, and later or not delivered. */
  readonly dueNow: bigint;
  readonly dueBySlot: bigint;
  readonly later: bigint;
  /** What the seller owes less what payouts kept back (plus what they gave back); below zero, they kept back too much. */
  readonly balance: bigint;
  /** What paid seller orders are worth more now than what was paid for them. */
  readonly underpaid: bigint;
  /** The part of `underpaid` on seller orders with a hold of their own. */
  readonly underpaidHeld: bigint;
  /** What payouts not sent yet will keep back; what they give back counts below zero. */
  readonly liveNetted: bigint;
  /** What payouts gave back so far or, not sent yet, will give back: never below zero. */
  readonly givenBack: bigint;
  /** The transfers of the payouts not sent yet, and of those that need no approval any more. */
  readonly unsent: bigint;
  readonly toSend: bigint;
}

/**
 * One row of `commission-payouts.payout-book-faults`. Every row says where the page ended (`lastId`
 * null: no payout was left); `fault` is null on the one row of a page without a fault.
 */
export interface PayoutBookFault {
  readonly lastId: string | null;
  readonly read: number;
  readonly fault: {
    readonly kind: 'order-paid' | 'journal-payable' | 'journal-transit' | 'journal-cash';
    /** The payout, or the seller order of `order-paid`. */
    readonly subjectId: string;
    readonly sellerId: string;
    readonly currency: string;
    /** What the ledger says (`order-paid`), or what the payout and its orders say. */
    readonly expected: bigint;
    /** What the payout took for the order, or what the journal says. */
    readonly actual: bigint;
  } | null;
}

/** The most seller orders one `commission-payouts.commission-outside` call answers. */
export const MAX_COMMISSION_OUTSIDE = 1000;

/** The most tasks one `commission-payouts.due-commission-returns` call answers. */
export const MAX_DUE_COMMISSION_RETURNS = 100;

/** One row of `commission-payouts.due-commission-returns`. */
export interface DueCommissionReturn {
  readonly refundId: string;
  readonly sellerId: string;
  readonly sellerOrderId: string;
  readonly attempts: number;
}

/** One row of `commission-payouts.reward-book-faults`, read like {@link PayoutBookFault}. */
export interface RewardBookFault {
  readonly lastId: string | null;
  readonly read: number;
  readonly fault: {
    readonly rewardId: string;
    readonly sellerId: string;
    readonly currency: string;
    /** What the reward says it has given. */
    readonly taken: bigint;
    /** The sum of its entries. */
    readonly entries: bigint;
  } | null;
}

/** One place where a Market's wallet books disagree (`wallet.balance-mismatches`). */
export interface WalletBalanceMismatch {
  readonly check:
    | 'postings-vs-available'
    | 'lots-vs-available'
    | 'held-holds-vs-held'
    | 'holds-account-vs-held-holds';
  readonly accountId: string;
  readonly expected: bigint;
  readonly actual: bigint;
}

/**
 * One row of `wallet.unbalanced-journals`. Every row says where the page ended (`lastId` null: no
 * journal was left); `journalId` is null on the one row of a page whose journals all balance.
 */
export interface WalletUnbalancedJournal {
  readonly lastId: string | null;
  readonly read: number;
  readonly journalId: string | null;
  readonly total: bigint;
}

/** What `reporting.own-tax-supplies` adds up, each amount positive. */
export type OwnTaxSupplyKind = 'commission' | 'commission-refund' | 'delivery' | 'delivery-refund';

/** One group of `reporting.own-tax-supplies`. */
export interface OwnTaxSupplyRow {
  readonly supply: OwnTaxSupplyKind;
  /** Mondapac's own registration when the orders were placed; `unknown` when nobody recorded it. */
  readonly platformStatus: string;
  /** Whether the tax of these is on record. False says nothing about how much it is. */
  readonly taxRecorded: boolean;
  /** Seller orders for `commission`, `commission-refund` and `delivery`, refunds for `delivery-refund`. */
  readonly items: number;
  /** Without the recorded tax. */
  readonly net: bigint;
  readonly tax: bigint;
}

/** The checked-in list: statement name to its input and its rows. */
export interface NamedStatements {
  /**
   * Locks stock items `FOR NO KEY UPDATE`, in ascending id order, in the unit's Market and
   * tenant (inventory data design 4.3). `ids` are deduplicated; one to 1,000 of them. The call
   * fails with `rows-missing` when fewer rows come back than distinct ids were given: stock
   * items are never deleted, so a short answer is another Market's id or a bug.
   */
  readonly 'inventory.lock-stock-items': {
    readonly params: { readonly ids: readonly string[] };
    readonly row: LockedStockItem;
  };
  /**
   * Locks the net revenue rows of the orders `FOR UPDATE`, in ascending order id order, in the
   * unit's Market and tenant (net revenue, PR 2.1), so two writers of one order add its parts up one
   * after the other. `orderIds` are deduplicated; one to 1,000 of them. The caller inserts missing
   * rows first and rows are never deleted, so a short answer fails with `rows-missing`.
   */
  readonly 'reporting.lock-order-net-revenue': {
    readonly params: { readonly orderIds: readonly string[] };
    readonly row: LockedOrderNetRevenue;
  };
  /**
   * Takes `FOR SHARE` on the seller certificate whose pending submission is `submissionId`, in the
   * unit's Market and tenant. `FOR SHARE`, not `FOR KEY SHARE`: only it conflicts with the
   * `FOR NO KEY UPDATE` lock of the version update, so a decision and a recorded check serialise
   * while two checks do not block each other. No row means the submission is not pending.
   */
  readonly 'certification.share-pending-submission': {
    readonly params: { readonly submissionId: string };
    readonly row: SharedPendingRoot;
  };
  /**
   * Takes `FOR SHARE` on a certification type in the unit's Market and tenant and answers its
   * status (certification slice 12). A seller certificate's approval holds it, so a deactivation,
   * which updates the row, either commits first and is seen, or waits for the approval. No row:
   * no such type in this Market.
   */
  readonly 'certification.share-type': {
    readonly params: { readonly typeId: string };
    readonly row: SharedCertificationType;
  };
  /**
   * Takes `FOR SHARE` on a certification issuer in the unit's Market and tenant and answers its
   * state and type (certification slice 12): an approval naming the issuer and a deactivation of
   * the issuer (closed to new, derecognised) serialise, so no approval commits under an issuer
   * the registry has already closed, and the derecognition count sees every approval.
   */
  readonly 'certification.share-issuer': {
    readonly params: { readonly issuerId: string };
    readonly row: SharedCertificationIssuer;
  };
  /**
   * Takes a transaction-scoped advisory lock on one account's behaviour in the unit's Market and
   * tenant (engagement): `shared` for recording an event, `exclusive` for switching
   * personalization or forgetting the account. Records do not block each other; a switch waits
   * for the records in flight and they wait for it, so no event read as "on" commits after a
   * switch-off deleted the events, without SERIALIZABLE and its 40001 aborts. The key is
   * `hashtext` of Market, tenant and account under a class of its own; a collision only makes
   * two accounts wait for each other. Released at COMMIT or ROLLBACK; one row always. A wait
   * past the role's `lock_timeout` (55P03) ends the unit as a conflict (409), never a 500.
   * Advisory class 1701 is this statement's alone; the scheduler uses the one-bigint form.
   */
  readonly 'engagement.lock-account': {
    readonly params: { readonly accountId: string; readonly mode: 'shared' | 'exclusive' };
    readonly row: LockedEngagementAccount;
  };
  /**
   * Takes `FOR UPDATE` on one dispute case row of commission-payouts in the unit's Market and
   * tenant, so two admin decisions on one dispute run one after the other and the second sees the
   * first's decision (the release-when-all-decided check). No row: no such case (the use case
   * answers not-found). Released at COMMIT or ROLLBACK.
   */
  readonly 'commission-payouts.lock-dispute-case': {
    readonly params: { readonly disputeId: string };
    readonly row: LockedDisputeCase;
  };
  /**
   * Takes a transaction-scoped advisory lock on one seller order's dispute recoveries in the
   * unit's Market and tenant (commission-payouts), so two decisions on the same seller order,
   * possibly of two disputes of one order, read the ledger cap one after the other and their
   * total stays within it. The key is `hashtext` of Market, tenant and seller order under class
   * 1702, which is this statement's alone; a collision only makes two seller orders wait for each
   * other. Always one row; a wait past `lock_timeout` (55P03) ends the unit as a conflict.
   */
  readonly 'commission-payouts.lock-seller-order': {
    readonly params: { readonly sellerOrderId: string };
    readonly row: LockedSellerOrder;
  };
  /**
   * Takes `FOR UPDATE` on every payout schedule cursor of the unit's Market and tenant, in ascending
   * seller id order (commission-payouts; ADR-0077): another payout day or time of the Market moves them
   * all, and a dispute sync locks several sellers' cursors in the same order, so neither waits for the
   * other in a circle. Always one row, with the number of cursors; a wait past `lock_timeout` (55P03)
   * ends the unit as a conflict.
   */
  readonly 'commission-payouts.lock-payout-cursors': {
    readonly params: Readonly<Record<string, never>>;
    readonly row: LockedPayoutCursors;
  };
  /**
   * Takes a transaction-scoped advisory lock on one seller's lower-rate periods in the unit's Market
   * and tenant (commission-payouts), so grants of several sources to one shop read its last period one
   * after the other instead of inserting overlapping ones, which PostgreSQL ends as a deadlock or a
   * refused period. The key is `hashtext` of Market, tenant and seller under class 1715, which is this
   * statement's alone. A unit that locks several sellers takes them in ascending order. A collision
   * makes two sellers wait for each other, and could at worst turn that order round for two units of
   * two sellers: a deadlock, which the unit of work retries. Always one row; a wait past
   * `lock_timeout` (55P03) ends the unit as a conflict.
   */
  readonly 'commission-payouts.lock-seller-rewards': {
    readonly params: { readonly sellerId: string };
    readonly row: LockedSellerRewards;
  };
  /**
   * Takes the exclusive transaction advisory lock of one fleet's invoices in the unit's Market and
   * tenant (shipping; delivery cost report, phase 3), so two invoices of a fleet are added,
   * confirmed or voided one after the other and each sees the charges the other holds. The key is
   * `hashtext` of Market, tenant and fleet under class 1713, which is this statement's alone; a
   * collision only makes two fleets wait for each other. Always one row; released at COMMIT or
   * ROLLBACK; a wait past `lock_timeout` (55P03) ends the unit as a conflict.
   */
  readonly 'shipping.lock-courier-invoices': {
    readonly params: { readonly fleet: string };
    readonly row: LockedCourierInvoices;
  };
  /**
   * Takes the exclusive transaction advisory lock of one customer account's review writes in the
   * unit's Market and tenant (reviews), so two parallel submits, edits or ratings of one account
   * count the daily limit one after the other and cannot both pass it. The key is `hashtext` of
   * Market, tenant and account under class 1703, which is this statement's alone; a collision
   * only makes two accounts wait for each other. Always one row; released at COMMIT or ROLLBACK;
   * a wait past `lock_timeout` (55P03) ends the unit as a conflict.
   */
  readonly 'reviews.lock-account': {
    readonly params: { readonly accountId: string };
    readonly row: LockedReviewsAccount;
  };
  /**
   * Takes the exclusive transaction advisory lock of one settings page in the unit's Market and
   * tenant (settings; seller accept flow, phase 2), so two saves of a page whose settings are
   * checked together (the Order acceptance hours must open before they close) run one after the
   * other and each checks the values the other committed. The page is one of
   * {@link SETTINGS_LOCKED_PAGES}; the key is `hashtext` of Market, tenant and page under class
   * 1708, which is this statement's alone. Always one row; released at COMMIT or ROLLBACK; a wait
   * past `lock_timeout` (55P03) ends the unit as a conflict.
   */
  /**
   * Takes the exclusive transaction advisory lock of the commission differences of the categories in the
   * unit's Market and tenant (commission-payouts; ADR-0077), so two admins who plan a change of a
   * category and of one above it run one after the other and the second sees the change of the first. The
   * key is `hashtext` of Market, tenant and a fixed word under class 1717, which is this statement's
   * alone. Always one row; released at COMMIT or ROLLBACK; a wait past `lock_timeout` (55P03) ends the
   * unit as a conflict.
   */
  readonly 'commission-payouts.lock-category-differences': {
    readonly params: Record<string, never>;
    readonly row: LockedCategoryDifferences;
  };
  /**
   * Takes the exclusive transaction advisory lock of the translation key sync in the unit's Market
   * and tenant (languages, language module phase 5), so two workers started by one release run the
   * sync one after the other and the second sees the release the first recorded. The key is
   * `hashtext` of Market, tenant and a fixed word under class 1709, which is this statement's
   * alone. Always one row; released at COMMIT or ROLLBACK.
   */
  readonly 'languages.lock-translation-sync': {
    readonly params: Record<string, never>;
    readonly row: LockedTranslationSync;
  };
  /**
   * The blog's category tree of the unit's Market (blog upgrade PR 1.1): every category write
   * takes it first, before it reads, so two editors' writes run one after the other and the
   * second reads what the first committed. The `categories_tree` trigger takes the same lock
   * (class 1711, `hashtext` of Market, tenant and a fixed word), so a write that skipped it
   * would still wait. Always one row; released at COMMIT or ROLLBACK.
   */
  readonly 'blog.lock-categories': {
    readonly params: Record<string, never>;
    readonly row: LockedBlogCategories;
  };
  /**
   * The blog's tags of the unit's Market (blog upgrade PR 1.2): every tag write takes it first,
   * before it reads or locks a row, so two editors' merges, renames and deletes run one after the
   * other and the second reads what the first committed. The `tags_guard_merge` trigger takes the
   * same lock (class 1712, `hashtext` of Market, tenant and a fixed word), so a write that skipped
   * it would still wait. Always one row; released at COMMIT or ROLLBACK.
   */
  readonly 'blog.lock-tags': {
    readonly params: Record<string, never>;
    readonly row: LockedBlogTags;
  };
  readonly 'settings.lock-page': {
    readonly params: { readonly page: SettingsLockedPage };
    readonly row: LockedSettingsPage;
  };
  /**
   * Takes the exclusive transaction advisory lock of one outside service in the unit's Market and
   * tenant (settings, ADR-0080), so its drafts and changes run one after the other. Always one row;
   * released at COMMIT or ROLLBACK.
   */
  readonly 'settings.lock-connection': {
    readonly params: { readonly service: string };
    readonly row: LockedConnection;
  };
  /**
   * Takes the exclusive transaction advisory lock of one platform-category slug in the unit's
   * Market and tenant (catalog, categories package C3a), so a create and a change of the URL name,
   * or two changes, that name the same slug (as the new name or as the one being retired) run one
   * after the other and the second sees the first's slug and history rows. The key is `hashtext`
   * of Market, tenant and slug under class 1704, which is this statement's alone; a collision
   * only makes two slugs wait for each other. The caller takes several slugs in sorted order.
   * Always one row; released at COMMIT or ROLLBACK; a wait past `lock_timeout` (55P03) ends the
   * unit as a conflict.
   */
  readonly 'catalog.lock-category-slug': {
    readonly params: { readonly slug: string };
    readonly row: LockedCategorySlug;
  };
  /**
   * Takes the exclusive transaction advisory lock of one seller's shelves and category proposals
   * in the unit's Market and tenant (catalog, categories C9a), so a proposal and the pending cap,
   * two approvals (slug probe and insert), a promote or merge and an Offer moved onto a shelf of
   * that seller run one after the other. The key is `hashtext` of Market, tenant and seller under
   * class 1707, which is this statement's alone; a collision only makes two sellers wait for each
   * other. Always one row; released at COMMIT or ROLLBACK; a wait past `lock_timeout` (55P03)
   * ends the unit as a conflict.
   */
  readonly 'catalog.lock-seller-shelves': {
    readonly params: { readonly sellerId: string };
    readonly row: LockedSellerShelves;
  };
  /**
   * Takes the exclusive transaction advisory lock of one seller's product count in the unit's Market
   * and tenant (catalog; ADR-0071 decision 2, point 5), so two creates of a seller that is not yet
   * approved count and insert one after the other and never pass the cap together. The key is
   * `hashtext` of Market, tenant and seller under class 1714, which is this statement's alone; a
   * collision only makes two sellers wait for each other. Always one row; released at COMMIT or
   * ROLLBACK; a wait past `lock_timeout` (55P03) ends the unit as a conflict.
   */
  readonly 'catalog.lock-seller-products': {
    readonly params: { readonly sellerId: string };
    readonly row: LockedSellerProducts;
  };
  /**
   * Takes the exclusive transaction advisory lock of one customer's address book in the unit's
   * Market and tenant (customers), so parallel adds, changes, removals and default picks of one
   * account run one after the other instead of conflicting under serializable isolation. The
   * key is `hashtext` of Market, tenant and account under class 1705, which is this statement's
   * alone; a collision only makes two accounts wait for each other. Always one row; released at
   * COMMIT or ROLLBACK; a wait past `lock_timeout` (55P03) ends the unit as a conflict.
   */
  readonly 'customers.lock-address-book': {
    readonly params: { readonly accountId: string };
    readonly row: LockedAddressBook;
  };
  /**
   * Takes the exclusive transaction advisory lock of one buyer account's assistant conversations in
   * the unit's Market and tenant (assistant), so a turn that starts a conversation and the account
   * erasure run one after the other: the turn that comes second finds the account's key destroyed
   * and keeps nothing. The key is `hashtext` of Market, tenant and account under class 1718, which
   * is this statement's alone; a collision only makes two accounts wait for each other. Always one
   * row; released at COMMIT or ROLLBACK; a wait past `lock_timeout` (55P03) ends the unit as a
   * conflict.
   */
  readonly 'assistant.lock-account': {
    readonly params: { readonly accountId: string };
    readonly row: LockedAssistantAccount;
  };
  /**
   * Takes the exclusive transaction advisory lock of one buyer account's payments in the unit's
   * Market and tenant (ordering), so two payments of one cart claim it one after the other and only
   * one is taken. The key is `hashtext` of Market, tenant and account under class 1719, which is this
   * statement's alone; a collision only makes two accounts wait for each other. Always one row;
   * released at COMMIT or ROLLBACK; a wait past `lock_timeout` (55P03) ends the unit as a conflict.
   */
  readonly 'ordering.lock-account-payments': {
    readonly params: { readonly accountId: string };
    readonly row: LockedAccountPayments;
  };
  /**
   * Takes the exclusive transaction advisory lock of one invitation in the unit's Market and
   * tenant (identity), so two acceptances of one invitation run one after the other instead of
   * both reading it pending under serializable isolation and racing to write it. The key is
   * `hashtext` of Market, tenant and invitation under class 1706, which is this statement's
   * alone; a collision only makes two invitations wait for each other. Always one row; released
   * at COMMIT or ROLLBACK; a wait past `lock_timeout` (55P03) ends the unit as a conflict.
   */
  readonly 'identity.lock-invitation': {
    readonly params: { readonly invitationId: string };
    readonly row: LockedInvitation;
  };
  /**
   * Takes `FOR UPDATE` on the join code row of one agent invitation in the unit's Market and
   * tenant (agents phase 2 B1, part 3b; ADR-0045 decision 3), so a wrong code counts and a right
   * one reserves or redeems the row one join at a time: two joins with the same link read the
   * attempt count and the reservation after each other. No row: no code for that invitation.
   * Released at COMMIT or ROLLBACK.
   */
  readonly 'agents.lock-join-code': {
    readonly params: { readonly invitationId: string };
    readonly row: LockedJoinCode;
  };
  /**
   * The buyer's earliest paid seller order of each of `sellerIds` in the unit's Market and tenant
   * (ordering, dashboards v2 buyer-first claims; data design ordering.md 3.16): one statement driven
   * from the buyer's confirmed orders (`orders_market_id_account_id_confirmed_idx`) into
   * `seller_orders`, `DISTINCT ON (seller_id)` by payment time, then order id. Runs in the unit
   * that confirms a payment, so it sees that unit's own confirmation. A seller with no paid order
   * of the buyer has no row. Reads only; takes no lock.
   */
  readonly 'ordering.buyer-first-with-sellers': {
    readonly params: { readonly accountId: string; readonly sellerIds: readonly string[] };
    readonly row: BuyerFirstWithSeller;
  };
  /**
   * Takes the transaction advisory lock of the Market's set of ServiceAreas (ADR-0060 decisions 1
   * and 7): `exclusive` for the seed and every area change, `shared` for a seller's own address
   * save (phase 4), so address saves do not queue behind each other, an area change waits for the
   * saves in flight and they wait for it, and no seller stores an area code read before a change
   * committed. Taken before any area or seller-file row in both paths, so no deadlock. The key is
   * `hashtext` of a fixed namespace, the Market and the tenant under class 1710, which is this
   * statement's alone. Always one row; released at COMMIT or ROLLBACK; a wait past `lock_timeout`
   * (55P03) ends the unit as a conflict.
   */
  readonly 'sellers.lock-service-area-set': {
    readonly params: { readonly mode: 'shared' | 'exclusive' };
    readonly row: LockedServiceAreaSet;
  };
  /**
   * The wallet accounts of the unit's Market and tenant whose books disagree (marketing 3.1a2; wallet
   * notes, "Daily reconcile"): per wallet, postings = available = remaining of its lots, and its
   * held holds = held; the `holds` account = all held holds. One statement, so one snapshot: a
   * booking that commits meanwhile is seen wholly or not at all. At most `limit` rows. Reads only;
   * takes no lock.
   */
  readonly 'wallet.balance-mismatches': {
    readonly params: { readonly limit: number };
    readonly row: WalletBalanceMismatch;
  };
  /**
   * Reads the next `page` journals of the unit's Market and tenant after `after`, in id order (the
   * unique index on Market and id), and answers those whose legs do not sum to zero or that have no
   * legs, at most `limit`. Journals are insert-only, so the pages of one run need no shared
   * snapshot. Reads only; takes no lock.
   */
  readonly 'wallet.unbalanced-journals': {
    readonly params: { readonly after: string; readonly page: number; readonly limit: number };
    readonly row: WalletUnbalancedJournal;
  };

  /**
   * A page of payouts by id after `after`, compared with the seller ledger and with the journal of
   * payout money, in one snapshot, at most `limit` faults (accounting 1.4):
   * - `order-paid`: a payout took for a seller order what the seller ledger did not say it was worth when
   *   the payout was made;
   * - `journal-payable`, `-transit`, `-cash`: an account of the journal does not say what the
   *   payout's orders and its state say.
   * Reads only; takes no lock.
   */
  readonly 'commission-payouts.payout-book-faults': {
    readonly params: { readonly after: string; readonly page: number; readonly limit: number };
    readonly row: PayoutBookFault;
  };

  /**
   * One row per seller with money that is not paid out, in one currency, at `now` (accounting 2.1):
   * the seller ledger per seller order against the payouts, with the holds, the eligibility and the
   * seller's next slot. It reads the Market's whole ledger, so one snapshot of all of them needs the
   * database to add up. Reads only; takes no lock.
   */
  readonly 'commission-payouts.owed-to-sellers': {
    readonly params: { readonly currency: string; readonly now: string };
    readonly row: OwedToSellerRow;
  };

  /**
   * A page of commission rewards by id after `after` whose counter of what was given is not the sum
   * of their entries, at most `limit` (accounting 1.4). Reads only; takes no lock.
   */
  readonly 'commission-payouts.reward-book-faults': {
    readonly params: { readonly after: string; readonly page: number; readonly limit: number };
    readonly row: RewardBookFault;
  };

  /**
   * Seller orders of one seller and currency that brought no money (net zero or below) while commission with
   * its tax is left on them, that no payout holds and no commission invoice has (tax 3.5). The ledger of a
   * seller only grows, so it is summed here and never sent to the client. Reads only; takes no lock.
   */
  readonly 'commission-payouts.commission-outside': {
    readonly params: {
      readonly sellerId: string;
      readonly currency: string;
      readonly limit: number;
    };
    readonly row: { readonly sellerOrderId: string };
  };

  /**
   * Open tasks of commission that a refund gave back (tax 3.5), due at `now` and made at or before
   * `createdBefore`, whose commission an invoice holds: a task of an order that is not on an invoice yet
   * keeps none of the others waiting, which the client could not say without a relation to a part of the
   * lines. At most `limit`. Reads only; takes no lock.
   */
  readonly 'commission-payouts.due-commission-returns': {
    readonly params: {
      /** ISO 8601 in UTC, as `Date.toISOString` writes it; `createdBefore` too. */
      readonly now: string;
      readonly createdBefore: string;
      readonly limit: number;
    };
    readonly row: DueCommissionReturn;
  };

  /**
   * Adds up what Mondapac itself supplied on the Market days `from` to `to`, both included, in one
   * currency: the commission, the deliveries and what refunds gave back of each, by Mondapac's own
   * registration frozen on the order and by whether the tax is on record (tax section, PR 2.2). The
   * registration is on `seller_orders`, so it joins `ledger_entries` and `refunds` to it, which the
   * client cannot; all three are reporting's own. At most 32 rows. Reads only; takes no lock.
   */
  readonly 'reporting.own-tax-supplies': {
    readonly params: { readonly currency: string; readonly from: string; readonly to: string };
    readonly row: OwnTaxSupplyRow;
  };
}

export type NamedStatementName = keyof NamedStatements;
export type NamedStatementParams<K extends NamedStatementName> = NamedStatements[K]['params'];
export type NamedStatementRow<K extends NamedStatementName> = NamedStatements[K]['row'];

/** What the open unit lets the runner do: a read-write unit's transaction, nothing else. */
export interface RawRunner {
  query(statement: Prisma.Sql): Promise<unknown>;
  execute(statement: Prisma.Sql): Promise<unknown>;
}

interface RawLockedRow {
  id: string;
  offer_id: string;
  variant_id: string;
  source_id: string;
  seller_id: string;
  on_hand: number;
  retired_at: Date | null;
  version: number;
}

/** The statement of `inventory.lock-stock-items`: Market and tenant first, then the ids. */
export function lockStockItemsStatement(market: MarketContext, ids: readonly string[]): Prisma.Sql {
  return Prisma.sql`
    SELECT s.id, s.offer_id, s.variant_id, s.source_id, s.seller_id, s.on_hand, s.retired_at, s.version
      FROM "inventory"."stock_items" AS s
     WHERE s.market_id = ${market.marketId}
       AND s.tenant_id = ${market.tenantId}
       AND s.id = ANY(${ids}::uuid[])
     ORDER BY s.id
       FOR NO KEY UPDATE OF s`;
}

async function lockStockItems(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'inventory.lock-stock-items'>,
): Promise<LockedStockItem[]> {
  const name = 'inventory.lock-stock-items';
  if (!Array.isArray(params.ids)) throw new NamedStatementRefusedError(name, 'ids-malformed');
  const ids = [...new Set(params.ids as readonly unknown[])];
  if (ids.length === 0) throw new NamedStatementRefusedError(name, 'ids-empty');
  if (ids.length > MAX_LOCKED_STOCK_ITEMS) {
    throw new NamedStatementRefusedError(name, 'ids-too-many');
  }
  if (!ids.every((id): id is string => typeof id === 'string' && UUID.test(id))) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  const statement = lockStockItemsStatement(market, ids);
  const rows = (await runner.query(statement)) as RawLockedRow[];
  if (rows.length !== ids.length) throw new NamedStatementRefusedError(name, 'rows-missing');
  return rows.map((row) => ({
    id: row.id,
    offerId: row.offer_id,
    variantId: row.variant_id,
    sourceId: row.source_id,
    sellerId: row.seller_id,
    onHand: row.on_hand,
    retiredAt: row.retired_at,
    version: row.version,
  }));
}

/** The statement of `certification.share-pending-submission`: Market, tenant, then the submission. */
export function sharePendingSubmissionStatement(
  market: MarketContext,
  submissionId: string,
): Prisma.Sql {
  return Prisma.sql`
    SELECT c.id
      FROM "certification"."seller_certifications" AS c
     WHERE c.market_id = ${market.marketId}
       AND c.tenant_id = ${market.tenantId}
       AND c.pending_submission_id = ${submissionId}::uuid
       FOR SHARE OF c`;
}

async function sharePendingSubmission(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'certification.share-pending-submission'>,
): Promise<SharedPendingRoot[]> {
  const name = 'certification.share-pending-submission';
  if (typeof params.submissionId !== 'string' || !UUID.test(params.submissionId)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  const rows = (await runner.query(
    sharePendingSubmissionStatement(market, params.submissionId),
  )) as { id: string }[];
  return rows.map((row) => ({ certificateId: row.id }));
}

/** The statement of `certification.share-type`: Market, tenant, then the type. */
export function shareCertificationTypeStatement(market: MarketContext, typeId: string): Prisma.Sql {
  return Prisma.sql`
    SELECT t.status
      FROM "certification"."certification_types" AS t
     WHERE t.market_id = ${market.marketId}
       AND t.tenant_id = ${market.tenantId}
       AND t.id = ${typeId}::uuid
       FOR SHARE OF t`;
}

/** The statement of `certification.share-issuer`: Market, tenant, then the issuer. */
export function shareCertificationIssuerStatement(
  market: MarketContext,
  issuerId: string,
): Prisma.Sql {
  return Prisma.sql`
    SELECT i.state, i.type_id
      FROM "certification"."issuers" AS i
     WHERE i.market_id = ${market.marketId}
       AND i.tenant_id = ${market.tenantId}
       AND i.id = ${issuerId}::uuid
       FOR SHARE OF i`;
}

async function shareCertificationType(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'certification.share-type'>,
): Promise<SharedCertificationType[]> {
  if (typeof params.typeId !== 'string' || !UUID.test(params.typeId)) {
    throw new NamedStatementRefusedError('certification.share-type', 'ids-malformed');
  }
  const rows = (await runner.query(shareCertificationTypeStatement(market, params.typeId))) as {
    status: string;
  }[];
  return rows.map((row) => ({ status: row.status }));
}

async function shareCertificationIssuer(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'certification.share-issuer'>,
): Promise<SharedCertificationIssuer[]> {
  if (typeof params.issuerId !== 'string' || !UUID.test(params.issuerId)) {
    throw new NamedStatementRefusedError('certification.share-issuer', 'ids-malformed');
  }
  const rows = (await runner.query(shareCertificationIssuerStatement(market, params.issuerId))) as {
    state: string;
    type_id: string;
  }[];
  return rows.map((row) => ({ state: row.state, typeId: row.type_id }));
}

const SHARE_CERTIFICATION_TYPE_TEXT = shareCertificationTypeStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
).sql;

const SHARE_CERTIFICATION_ISSUER_TEXT = shareCertificationIssuerStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
).sql;

const SHARE_PENDING_SUBMISSION_TEXT = sharePendingSubmissionStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
).sql;

/** The advisory-lock class of `engagement.lock-account` (the first key of the two-key form). */
export const ENGAGEMENT_ACCOUNT_LOCK_CLASS = 1701;

/** The statement of `engagement.lock-account`: Market, tenant, then the account. */
export function lockEngagementAccountStatement(
  market: MarketContext,
  accountId: string,
  mode: 'shared' | 'exclusive',
): Prisma.Sql {
  const key = Prisma.sql`hashtext(${market.marketId}::text || ':' || ${market.tenantId}::text || ':' || ${accountId}::text)`;
  return mode === 'shared'
    ? Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock_shared(${Prisma.raw(String(ENGAGEMENT_ACCOUNT_LOCK_CLASS))}::int4, ${key})`
    : Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock(${Prisma.raw(String(ENGAGEMENT_ACCOUNT_LOCK_CLASS))}::int4, ${key})`;
}

async function lockEngagementAccount(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'engagement.lock-account'>,
): Promise<LockedEngagementAccount[]> {
  const name = 'engagement.lock-account';
  if (typeof params.accountId !== 'string' || !UUID.test(params.accountId)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  if (params.mode !== 'shared' && params.mode !== 'exclusive') {
    throw new NamedStatementRefusedError(name, 'mode-malformed');
  }
  const rows = (await runner.query(
    lockEngagementAccountStatement(market, params.accountId, params.mode),
  )) as { locked: boolean }[];
  if (rows.length !== 1 || rows[0]!.locked !== true) {
    throw new NamedStatementRefusedError(name, 'rows-missing');
  }
  return [{ locked: true }];
}

const LOCK_ENGAGEMENT_ACCOUNT_SHARED_TEXT = lockEngagementAccountStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
  'shared',
).sql;

const LOCK_ENGAGEMENT_ACCOUNT_TEXT = lockEngagementAccountStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
  'exclusive',
).sql;

/** The text the guard recognises for `inventory.lock-stock-items`, taken from the builder itself. */
const LOCK_STOCK_ITEMS_TEXT = lockStockItemsStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  [],
).sql;

/** The statement of `reporting.lock-order-net-revenue`: Market and tenant first, then the ids. */
export function lockOrderNetRevenueStatement(
  market: MarketContext,
  orderIds: readonly string[],
): Prisma.Sql {
  return Prisma.sql`
    SELECT o.order_id
      FROM "reporting"."order_net_revenue" AS o
     WHERE o.market_id = ${market.marketId}
       AND o.tenant_id = ${market.tenantId}
       AND o.order_id = ANY(${orderIds}::uuid[])
     ORDER BY o.order_id
       FOR UPDATE OF o`;
}

async function lockOrderNetRevenue(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'reporting.lock-order-net-revenue'>,
): Promise<LockedOrderNetRevenue[]> {
  const name = 'reporting.lock-order-net-revenue';
  if (!Array.isArray(params.orderIds)) throw new NamedStatementRefusedError(name, 'ids-malformed');
  const ids = [...new Set(params.orderIds as readonly unknown[])];
  if (ids.length === 0) throw new NamedStatementRefusedError(name, 'ids-empty');
  if (ids.length > MAX_LOCKED_NET_REVENUE_ORDERS) {
    throw new NamedStatementRefusedError(name, 'ids-too-many');
  }
  if (!ids.every((id): id is string => typeof id === 'string' && UUID.test(id))) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  const rows = (await runner.query(lockOrderNetRevenueStatement(market, ids))) as {
    order_id: string;
  }[];
  if (rows.length !== ids.length) throw new NamedStatementRefusedError(name, 'rows-missing');
  return rows.map((row) => ({ orderId: row.order_id }));
}

/** The text the guard recognises for `reporting.lock-order-net-revenue`. */
const LOCK_ORDER_NET_REVENUE_TEXT = lockOrderNetRevenueStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  [],
).sql;

/** The statement of `commission-payouts.lock-dispute-case`: Market, tenant, then the dispute. */
export function lockDisputeCaseStatement(market: MarketContext, disputeId: string): Prisma.Sql {
  return Prisma.sql`
    SELECT c.dispute_id
      FROM "commission_payouts"."dispute_cases" AS c
     WHERE c.market_id = ${market.marketId}
       AND c.tenant_id = ${market.tenantId}
       AND c.dispute_id = ${disputeId}::uuid
       FOR UPDATE OF c`;
}

async function lockDisputeCase(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'commission-payouts.lock-dispute-case'>,
): Promise<LockedDisputeCase[]> {
  const name = 'commission-payouts.lock-dispute-case';
  if (typeof params.disputeId !== 'string' || !UUID.test(params.disputeId)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  const rows = (await runner.query(lockDisputeCaseStatement(market, params.disputeId))) as {
    dispute_id: string;
  }[];
  return rows.map((row) => ({ disputeId: row.dispute_id }));
}

const LOCK_DISPUTE_CASE_TEXT = lockDisputeCaseStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
).sql;

/** The advisory-lock class of `commission-payouts.lock-seller-order`. */
export const COMMISSION_PAYOUTS_SELLER_ORDER_LOCK_CLASS = 1702;

/** The statement of `commission-payouts.lock-seller-order`: Market, tenant, then the seller order. */
export function lockSellerOrderStatement(market: MarketContext, sellerOrderId: string): Prisma.Sql {
  const key = Prisma.sql`hashtext(${market.marketId}::text || ':' || ${market.tenantId}::text || ':' || ${sellerOrderId}::text)`;
  return Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock(${Prisma.raw(String(COMMISSION_PAYOUTS_SELLER_ORDER_LOCK_CLASS))}::int4, ${key})`;
}

async function lockSellerOrder(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'commission-payouts.lock-seller-order'>,
): Promise<LockedSellerOrder[]> {
  const name = 'commission-payouts.lock-seller-order';
  if (typeof params.sellerOrderId !== 'string' || !UUID.test(params.sellerOrderId)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  const rows = (await runner.query(lockSellerOrderStatement(market, params.sellerOrderId))) as {
    locked: boolean;
  }[];
  if (rows.length !== 1 || rows[0]!.locked !== true) {
    throw new NamedStatementRefusedError(name, 'rows-missing');
  }
  return [{ locked: true }];
}

const LOCK_SELLER_ORDER_TEXT = lockSellerOrderStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
).sql;

/** The statement of `commission-payouts.lock-payout-cursors`: Market, then tenant. */
export function lockPayoutCursorsStatement(market: MarketContext): Prisma.Sql {
  return Prisma.sql`
    SELECT count(*)::int4 AS locked
      FROM (SELECT c.seller_id
              FROM "commission_payouts"."payout_schedule_cursors" AS c
             WHERE c.market_id = ${market.marketId}
               AND c.tenant_id = ${market.tenantId}
             ORDER BY c.seller_id
               FOR UPDATE OF c) AS cursors`;
}

async function lockPayoutCursors(
  runner: RawRunner,
  market: MarketContext,
): Promise<LockedPayoutCursors[]> {
  const rows = (await runner.query(lockPayoutCursorsStatement(market))) as { locked: number }[];
  if (rows.length !== 1 || !Number.isInteger(rows[0]!.locked)) {
    throw new NamedStatementRefusedError('commission-payouts.lock-payout-cursors', 'rows-missing');
  }
  return [{ locked: rows[0]!.locked }];
}

const LOCK_PAYOUT_CURSORS_TEXT = lockPayoutCursorsStatement({
  marketId: 'XX',
  tenantId: 'x',
} as MarketContext).sql;

/** The advisory-lock class of `commission-payouts.lock-seller-rewards`. */
export const COMMISSION_PAYOUTS_SELLER_REWARDS_LOCK_CLASS = 1715;

/** The statement of `commission-payouts.lock-seller-rewards`: Market, tenant, then the seller. */
export function lockSellerRewardsStatement(market: MarketContext, sellerId: string): Prisma.Sql {
  const key = Prisma.sql`hashtext(${market.marketId}::text || ':' || ${market.tenantId}::text || ':' || ${sellerId}::text)`;
  return Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock(${Prisma.raw(String(COMMISSION_PAYOUTS_SELLER_REWARDS_LOCK_CLASS))}::int4, ${key})`;
}

async function lockSellerRewards(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'commission-payouts.lock-seller-rewards'>,
): Promise<LockedSellerRewards[]> {
  const name = 'commission-payouts.lock-seller-rewards';
  if (typeof params.sellerId !== 'string' || !UUID.test(params.sellerId)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  const rows = (await runner.query(lockSellerRewardsStatement(market, params.sellerId))) as {
    locked: boolean;
  }[];
  if (rows.length !== 1 || rows[0]!.locked !== true) {
    throw new NamedStatementRefusedError(name, 'rows-missing');
  }
  return [{ locked: true }];
}

const LOCK_SELLER_REWARDS_TEXT = lockSellerRewardsStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
).sql;

/** The advisory-lock class of `reviews.lock-account`. */
export const REVIEWS_ACCOUNT_LOCK_CLASS = 1703;

/** The statement of `reviews.lock-account`: Market, tenant, then the account. */
export function lockReviewsAccountStatement(market: MarketContext, accountId: string): Prisma.Sql {
  const key = Prisma.sql`hashtext(${market.marketId}::text || ':' || ${market.tenantId}::text || ':' || ${accountId}::text)`;
  return Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock(${Prisma.raw(String(REVIEWS_ACCOUNT_LOCK_CLASS))}::int4, ${key})`;
}

async function lockReviewsAccount(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'reviews.lock-account'>,
): Promise<LockedReviewsAccount[]> {
  const name = 'reviews.lock-account';
  if (typeof params.accountId !== 'string' || !UUID.test(params.accountId)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  const rows = (await runner.query(lockReviewsAccountStatement(market, params.accountId))) as {
    locked: boolean;
  }[];
  if (rows.length !== 1 || rows[0]!.locked !== true) {
    throw new NamedStatementRefusedError(name, 'rows-missing');
  }
  return [{ locked: true }];
}

const LOCK_REVIEWS_ACCOUNT_TEXT = lockReviewsAccountStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
).sql;

/** The advisory-lock class of `shipping.lock-courier-invoices`. */
export const SHIPPING_COURIER_INVOICES_LOCK_CLASS = 1713;

/** A fleet code as shipping stores it. */
const FLEET_CODE = /^[a-z][a-z0-9_]{1,39}$/;

/** The statement of `shipping.lock-courier-invoices`: Market, tenant, then the fleet. */
export function lockCourierInvoicesStatement(market: MarketContext, fleet: string): Prisma.Sql {
  const key = Prisma.sql`hashtext(${market.marketId}::text || ':' || ${market.tenantId}::text || ':courier-invoices:' || ${fleet}::text)`;
  return Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock(${Prisma.raw(String(SHIPPING_COURIER_INVOICES_LOCK_CLASS))}::int4, ${key})`;
}

async function lockCourierInvoices(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'shipping.lock-courier-invoices'>,
): Promise<LockedCourierInvoices[]> {
  const name = 'shipping.lock-courier-invoices';
  if (typeof params.fleet !== 'string' || !FLEET_CODE.test(params.fleet)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  const rows = (await runner.query(lockCourierInvoicesStatement(market, params.fleet))) as {
    locked: boolean;
  }[];
  if (rows.length !== 1 || rows[0]!.locked !== true) {
    throw new NamedStatementRefusedError(name, 'rows-missing');
  }
  return [{ locked: true }];
}

const LOCK_COURIER_INVOICES_TEXT = lockCourierInvoicesStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
).sql;

/** The advisory-lock class of `sellers.lock-service-area-set`. */
export const SELLERS_SERVICE_AREA_SET_LOCK_CLASS = 1710;

/** The statement of `sellers.lock-service-area-set`: Market, then tenant. */
export function lockServiceAreaSetStatement(
  market: MarketContext,
  mode: 'shared' | 'exclusive',
): Prisma.Sql {
  const key = Prisma.sql`hashtext('service-area-set:' || ${market.marketId}::text || ':' || ${market.tenantId}::text)`;
  return mode === 'shared'
    ? Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock_shared(${Prisma.raw(String(SELLERS_SERVICE_AREA_SET_LOCK_CLASS))}::int4, ${key})`
    : Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock(${Prisma.raw(String(SELLERS_SERVICE_AREA_SET_LOCK_CLASS))}::int4, ${key})`;
}

async function lockServiceAreaSet(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'sellers.lock-service-area-set'>,
): Promise<LockedServiceAreaSet[]> {
  const name = 'sellers.lock-service-area-set';
  if (params.mode !== 'shared' && params.mode !== 'exclusive') {
    throw new NamedStatementRefusedError(name, 'mode-malformed');
  }
  const rows = (await runner.query(lockServiceAreaSetStatement(market, params.mode))) as {
    locked: boolean;
  }[];
  if (rows.length !== 1 || rows[0]!.locked !== true) {
    throw new NamedStatementRefusedError(name, 'rows-missing');
  }
  return [{ locked: true }];
}

const LOCK_SERVICE_AREA_SET_SHARED_TEXT = lockServiceAreaSetStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  'shared',
).sql;

const LOCK_SERVICE_AREA_SET_TEXT = lockServiceAreaSetStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  'exclusive',
).sql;

/** The settings pages whose saves are serialised by `settings.lock-page`. */
export const SETTINGS_LOCKED_PAGES = [
  'order-acceptance',
  'reviews',
  'agents',
  'tax',
  'law-rules',
] as const;
export type SettingsLockedPage = (typeof SETTINGS_LOCKED_PAGES)[number];

/** The advisory-lock class of `settings.lock-page`. */
export const SETTINGS_PAGE_LOCK_CLASS = 1708;

/** The statement of `settings.lock-page`: Market, tenant, then the page. */
export function lockSettingsPageStatement(market: MarketContext, page: string): Prisma.Sql {
  const key = Prisma.sql`hashtext(${market.marketId}::text || ':' || ${market.tenantId}::text || ':' || ${page}::text)`;
  return Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock(${Prisma.raw(String(SETTINGS_PAGE_LOCK_CLASS))}::int4, ${key})`;
}

async function lockSettingsPage(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'settings.lock-page'>,
): Promise<LockedSettingsPage[]> {
  const name = 'settings.lock-page';
  if (!(SETTINGS_LOCKED_PAGES as readonly unknown[]).includes(params.page)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  const rows = (await runner.query(lockSettingsPageStatement(market, params.page))) as {
    locked: boolean;
  }[];
  if (rows.length !== 1 || rows[0]!.locked !== true) {
    throw new NamedStatementRefusedError(name, 'rows-missing');
  }
  return [{ locked: true }];
}

const LOCK_SETTINGS_PAGE_TEXT = lockSettingsPageStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
).sql;

/** The advisory-lock class of `settings.lock-connection`. */
export const SETTINGS_CONNECTION_LOCK_CLASS = 1716;

/** A service code, as in the CHECK of the connection tables. */
const CONNECTION_SERVICE_CODE = /^[a-z][a-z0-9-]{1,39}$/u;

/** The statement of `settings.lock-connection`: Market, tenant, then the service. */
export function lockConnectionStatement(market: MarketContext, service: string): Prisma.Sql {
  const key = Prisma.sql`hashtext(${market.marketId}::text || ':' || ${market.tenantId}::text || ':' || ${service}::text)`;
  return Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock(${Prisma.raw(String(SETTINGS_CONNECTION_LOCK_CLASS))}::int4, ${key})`;
}

async function lockConnection(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'settings.lock-connection'>,
): Promise<LockedConnection[]> {
  const name = 'settings.lock-connection';
  if (typeof params.service !== 'string' || !CONNECTION_SERVICE_CODE.test(params.service)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  const rows = (await runner.query(lockConnectionStatement(market, params.service))) as {
    locked: boolean;
  }[];
  if (rows.length !== 1 || rows[0]!.locked !== true) {
    throw new NamedStatementRefusedError(name, 'rows-missing');
  }
  return [{ locked: true }];
}

const LOCK_CONNECTION_TEXT = lockConnectionStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
).sql;

/** The advisory-lock class of `commission-payouts.lock-category-differences`. */
export const COMMISSION_PAYOUTS_CATEGORY_DIFFERENCES_LOCK_CLASS = 1717;

/** The statement of `commission-payouts.lock-category-differences`: Market, then tenant. */
export function lockCategoryDifferencesStatement(market: MarketContext): Prisma.Sql {
  const key = Prisma.sql`hashtext(${market.marketId}::text || ':' || ${market.tenantId}::text || ':category-differences')`;
  return Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock(${Prisma.raw(String(COMMISSION_PAYOUTS_CATEGORY_DIFFERENCES_LOCK_CLASS))}::int4, ${key})`;
}

async function lockCategoryDifferences(
  runner: RawRunner,
  market: MarketContext,
): Promise<LockedCategoryDifferences[]> {
  const name = 'commission-payouts.lock-category-differences';
  const rows = (await runner.query(lockCategoryDifferencesStatement(market))) as {
    locked: boolean;
  }[];
  if (rows.length !== 1 || rows[0]!.locked !== true) {
    throw new NamedStatementRefusedError(name, 'rows-missing');
  }
  return [{ locked: true }];
}

const LOCK_CATEGORY_DIFFERENCES_TEXT = lockCategoryDifferencesStatement({
  marketId: 'XX',
  tenantId: 'x',
} as MarketContext).sql;

/** The advisory-lock class of `languages.lock-translation-sync`. */
export const LANGUAGES_TRANSLATION_SYNC_LOCK_CLASS = 1709;

/** The statement of `languages.lock-translation-sync`: Market, then tenant. */
export function lockTranslationSyncStatement(market: MarketContext): Prisma.Sql {
  const key = Prisma.sql`hashtext(${market.marketId}::text || ':' || ${market.tenantId}::text || ':translation-sync')`;
  return Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock(${Prisma.raw(String(LANGUAGES_TRANSLATION_SYNC_LOCK_CLASS))}::int4, ${key})`;
}

async function lockTranslationSync(
  runner: RawRunner,
  market: MarketContext,
): Promise<LockedTranslationSync[]> {
  const name = 'languages.lock-translation-sync';
  const rows = (await runner.query(lockTranslationSyncStatement(market))) as { locked: boolean }[];
  if (rows.length !== 1 || rows[0]!.locked !== true) {
    throw new NamedStatementRefusedError(name, 'rows-missing');
  }
  return [{ locked: true }];
}

const LOCK_TRANSLATION_SYNC_TEXT = lockTranslationSyncStatement({
  marketId: 'XX',
  tenantId: 'x',
} as MarketContext).sql;

/** The advisory-lock class of `blog.lock-categories`; the blog's `categories_tree` trigger too. */
export const BLOG_CATEGORIES_LOCK_CLASS = 1711;

/** The statement of `blog.lock-categories`: Market, then tenant. */
export function lockBlogCategoriesStatement(market: MarketContext): Prisma.Sql {
  const key = Prisma.sql`hashtext(${market.marketId}::text || ':' || ${market.tenantId}::text || ':blog-categories')`;
  return Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock(${Prisma.raw(String(BLOG_CATEGORIES_LOCK_CLASS))}::int4, ${key})`;
}

async function lockBlogCategories(
  runner: RawRunner,
  market: MarketContext,
): Promise<LockedBlogCategories[]> {
  const name = 'blog.lock-categories';
  const rows = (await runner.query(lockBlogCategoriesStatement(market))) as { locked: boolean }[];
  if (rows.length !== 1 || rows[0]!.locked !== true) {
    throw new NamedStatementRefusedError(name, 'rows-missing');
  }
  return [{ locked: true }];
}

const LOCK_BLOG_CATEGORIES_TEXT = lockBlogCategoriesStatement({
  marketId: 'XX',
  tenantId: 'x',
} as MarketContext).sql;

/** The advisory-lock class of `blog.lock-tags`; the blog's `tags_guard_merge` trigger too. */
export const BLOG_TAGS_LOCK_CLASS = 1712;

/** The statement of `blog.lock-tags`: Market, then tenant. */
export function lockBlogTagsStatement(market: MarketContext): Prisma.Sql {
  const key = Prisma.sql`hashtext(${market.marketId}::text || ':' || ${market.tenantId}::text || ':blog-tags')`;
  return Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock(${Prisma.raw(String(BLOG_TAGS_LOCK_CLASS))}::int4, ${key})`;
}

async function lockBlogTags(runner: RawRunner, market: MarketContext): Promise<LockedBlogTags[]> {
  const name = 'blog.lock-tags';
  const rows = (await runner.query(lockBlogTagsStatement(market))) as { locked: boolean }[];
  if (rows.length !== 1 || rows[0]!.locked !== true) {
    throw new NamedStatementRefusedError(name, 'rows-missing');
  }
  return [{ locked: true }];
}

const LOCK_BLOG_TAGS_TEXT = lockBlogTagsStatement({
  marketId: 'XX',
  tenantId: 'x',
} as MarketContext).sql;

/** The advisory-lock class of `catalog.lock-category-slug`. */
export const CATALOG_CATEGORY_SLUG_LOCK_CLASS = 1704;

/** The statement of `catalog.lock-category-slug`: Market, tenant, then the slug. */
export function lockCategorySlugStatement(market: MarketContext, slug: string): Prisma.Sql {
  const key = Prisma.sql`hashtext(${market.marketId}::text || ':' || ${market.tenantId}::text || ':' || ${slug}::text)`;
  return Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock(${Prisma.raw(String(CATALOG_CATEGORY_SLUG_LOCK_CLASS))}::int4, ${key})`;
}

async function lockCategorySlug(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'catalog.lock-category-slug'>,
): Promise<LockedCategorySlug[]> {
  const name = 'catalog.lock-category-slug';
  if (typeof params.slug !== 'string' || !CATEGORY_SLUG.test(params.slug)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  const rows = (await runner.query(lockCategorySlugStatement(market, params.slug))) as {
    locked: boolean;
  }[];
  if (rows.length !== 1 || rows[0]!.locked !== true) {
    throw new NamedStatementRefusedError(name, 'rows-missing');
  }
  return [{ locked: true }];
}

const LOCK_CATEGORY_SLUG_TEXT = lockCategorySlugStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
).sql;

/** The advisory-lock class of `catalog.lock-seller-shelves`. */
export const CATALOG_SELLER_SHELVES_LOCK_CLASS = 1707;

/** The statement of `catalog.lock-seller-shelves`: Market, tenant, then the seller. */
export function lockSellerShelvesStatement(market: MarketContext, sellerId: string): Prisma.Sql {
  const key = Prisma.sql`hashtext(${market.marketId}::text || ':' || ${market.tenantId}::text || ':' || ${sellerId}::text)`;
  return Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock(${Prisma.raw(String(CATALOG_SELLER_SHELVES_LOCK_CLASS))}::int4, ${key})`;
}

async function lockSellerShelves(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'catalog.lock-seller-shelves'>,
): Promise<LockedSellerShelves[]> {
  const name = 'catalog.lock-seller-shelves';
  if (typeof params.sellerId !== 'string' || !UUID.test(params.sellerId)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  const rows = (await runner.query(lockSellerShelvesStatement(market, params.sellerId))) as {
    locked: boolean;
  }[];
  if (rows.length !== 1 || rows[0]!.locked !== true) {
    throw new NamedStatementRefusedError(name, 'rows-missing');
  }
  return [{ locked: true }];
}

const LOCK_SELLER_SHELVES_TEXT = lockSellerShelvesStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
).sql;

/** The advisory-lock class of `catalog.lock-seller-products`. */
export const CATALOG_SELLER_PRODUCTS_LOCK_CLASS = 1714;

/** The statement of `catalog.lock-seller-products`: Market, tenant, then the seller. */
export function lockSellerProductsStatement(market: MarketContext, sellerId: string): Prisma.Sql {
  const key = Prisma.sql`hashtext(${market.marketId}::text || ':' || ${market.tenantId}::text || ':' || ${sellerId}::text)`;
  return Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock(${Prisma.raw(String(CATALOG_SELLER_PRODUCTS_LOCK_CLASS))}::int4, ${key})`;
}

async function lockSellerProducts(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'catalog.lock-seller-products'>,
): Promise<LockedSellerProducts[]> {
  const name = 'catalog.lock-seller-products';
  if (typeof params.sellerId !== 'string' || !UUID.test(params.sellerId)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  const rows = (await runner.query(lockSellerProductsStatement(market, params.sellerId))) as {
    locked: boolean;
  }[];
  if (rows.length !== 1 || rows[0]!.locked !== true) {
    throw new NamedStatementRefusedError(name, 'rows-missing');
  }
  return [{ locked: true }];
}

const LOCK_SELLER_PRODUCTS_TEXT = lockSellerProductsStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
).sql;

/** The advisory-lock class of `customers.lock-address-book`. */
export const CUSTOMERS_ADDRESS_BOOK_LOCK_CLASS = 1705;

/** The statement of `customers.lock-address-book`: Market, tenant, then the account. */
export function lockAddressBookStatement(market: MarketContext, accountId: string): Prisma.Sql {
  const key = Prisma.sql`hashtext(${market.marketId}::text || ':' || ${market.tenantId}::text || ':' || ${accountId}::text)`;
  return Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock(${Prisma.raw(String(CUSTOMERS_ADDRESS_BOOK_LOCK_CLASS))}::int4, ${key})`;
}

async function lockAddressBook(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'customers.lock-address-book'>,
): Promise<LockedAddressBook[]> {
  const name = 'customers.lock-address-book';
  if (typeof params.accountId !== 'string' || !UUID.test(params.accountId)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  const rows = (await runner.query(lockAddressBookStatement(market, params.accountId))) as {
    locked: boolean;
  }[];
  if (rows.length !== 1 || rows[0]!.locked !== true) {
    throw new NamedStatementRefusedError(name, 'rows-missing');
  }
  return [{ locked: true }];
}

const LOCK_ADDRESS_BOOK_TEXT = lockAddressBookStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
).sql;

/** The advisory-lock class of `assistant.lock-account`. */
export const ASSISTANT_ACCOUNT_LOCK_CLASS = 1718;

/** The statement of `assistant.lock-account`: Market, tenant, then the account. */
export function lockAssistantAccountStatement(
  market: MarketContext,
  accountId: string,
): Prisma.Sql {
  const key = Prisma.sql`hashtext(${market.marketId}::text || ':' || ${market.tenantId}::text || ':' || ${accountId}::text)`;
  return Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock(${Prisma.raw(String(ASSISTANT_ACCOUNT_LOCK_CLASS))}::int4, ${key})`;
}

async function lockAssistantAccount(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'assistant.lock-account'>,
): Promise<LockedAssistantAccount[]> {
  const name = 'assistant.lock-account';
  if (typeof params.accountId !== 'string' || !UUID.test(params.accountId)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  const rows = (await runner.query(lockAssistantAccountStatement(market, params.accountId))) as {
    locked: boolean;
  }[];
  if (rows.length !== 1 || rows[0]!.locked !== true) {
    throw new NamedStatementRefusedError(name, 'rows-missing');
  }
  return [{ locked: true }];
}

const LOCK_ASSISTANT_ACCOUNT_TEXT = lockAssistantAccountStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
).sql;

/** The advisory-lock class of `ordering.lock-account-payments`. */
export const ORDERING_ACCOUNT_PAYMENTS_LOCK_CLASS = 1719;

/** The statement of `ordering.lock-account-payments`: Market, tenant, then the account. */
export function lockAccountPaymentsStatement(market: MarketContext, accountId: string): Prisma.Sql {
  const key = Prisma.sql`hashtext(${market.marketId}::text || ':' || ${market.tenantId}::text || ':' || ${accountId}::text)`;
  return Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock(${Prisma.raw(String(ORDERING_ACCOUNT_PAYMENTS_LOCK_CLASS))}::int4, ${key})`;
}

async function lockAccountPayments(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'ordering.lock-account-payments'>,
): Promise<LockedAccountPayments[]> {
  const name = 'ordering.lock-account-payments';
  if (typeof params.accountId !== 'string' || !UUID.test(params.accountId)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  const rows = (await runner.query(lockAccountPaymentsStatement(market, params.accountId))) as {
    locked: boolean;
  }[];
  if (rows.length !== 1 || rows[0]!.locked !== true) {
    throw new NamedStatementRefusedError(name, 'rows-missing');
  }
  return [{ locked: true }];
}

const LOCK_ACCOUNT_PAYMENTS_TEXT = lockAccountPaymentsStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
).sql;

/** The advisory-lock class of `identity.lock-invitation`. */
export const IDENTITY_INVITATION_LOCK_CLASS = 1706;

/** The statement of `identity.lock-invitation`: Market, tenant, then the invitation. */
export function lockInvitationStatement(market: MarketContext, invitationId: string): Prisma.Sql {
  const key = Prisma.sql`hashtext(${market.marketId}::text || ':' || ${market.tenantId}::text || ':' || ${invitationId}::text)`;
  return Prisma.sql`
    SELECT true AS locked
      FROM pg_advisory_xact_lock(${Prisma.raw(String(IDENTITY_INVITATION_LOCK_CLASS))}::int4, ${key})`;
}

async function lockInvitation(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'identity.lock-invitation'>,
): Promise<LockedInvitation[]> {
  const name = 'identity.lock-invitation';
  if (typeof params.invitationId !== 'string' || !UUID.test(params.invitationId)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  const rows = (await runner.query(lockInvitationStatement(market, params.invitationId))) as {
    locked: boolean;
  }[];
  if (rows.length !== 1 || rows[0]!.locked !== true) {
    throw new NamedStatementRefusedError(name, 'rows-missing');
  }
  return [{ locked: true }];
}

const LOCK_INVITATION_TEXT = lockInvitationStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
).sql;

/** The statement of `agents.lock-join-code`: Market, tenant, then the invitation. */
export function lockJoinCodeStatement(market: MarketContext, invitationId: string): Prisma.Sql {
  return Prisma.sql`
    SELECT j.code_id
      FROM "agents"."join_codes" AS j
     WHERE j.market_id = ${market.marketId}
       AND j.tenant_id = ${market.tenantId}
       AND j.invitation_id = ${invitationId}::uuid
       FOR UPDATE OF j`;
}

async function lockJoinCode(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'agents.lock-join-code'>,
): Promise<LockedJoinCode[]> {
  const name = 'agents.lock-join-code';
  if (typeof params.invitationId !== 'string' || !UUID.test(params.invitationId)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  const rows = (await runner.query(lockJoinCodeStatement(market, params.invitationId))) as {
    code_id: string;
  }[];
  return rows.map((row) => ({ codeId: row.code_id }));
}

const LOCK_JOIN_CODE_TEXT = lockJoinCodeStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
).sql;

/** The statement of `ordering.buyer-first-with-sellers`: Market, tenant, account, then sellers. */
export function buyerFirstWithSellersStatement(
  market: MarketContext,
  accountId: string,
  sellerIds: readonly string[],
): Prisma.Sql {
  return Prisma.sql`
    SELECT DISTINCT ON (s.seller_id)
           s.seller_id::text AS seller_id, s.id::text AS seller_order_id, o.id::text AS order_id,
           o.confirmed_at
      FROM "ordering"."orders" AS o
      JOIN "ordering"."seller_orders" AS s
        ON s.market_id = o.market_id AND s.order_id = o.id
     WHERE o.market_id = ${market.marketId}
       AND o.tenant_id = ${market.tenantId}
       AND o.account_id = ${accountId}::uuid
       AND o.status = 'confirmed'
       AND s.seller_id = ANY(${sellerIds}::uuid[])
     ORDER BY s.seller_id, o.confirmed_at, o.id`;
}

async function buyerFirstWithSellers(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'ordering.buyer-first-with-sellers'>,
): Promise<BuyerFirstWithSeller[]> {
  const name = 'ordering.buyer-first-with-sellers';
  if (typeof params.accountId !== 'string' || !UUID.test(params.accountId)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  if (!Array.isArray(params.sellerIds)) throw new NamedStatementRefusedError(name, 'ids-malformed');
  const sellerIds = [...new Set(params.sellerIds as readonly unknown[])];
  if (sellerIds.length === 0) throw new NamedStatementRefusedError(name, 'ids-empty');
  if (sellerIds.length > MAX_BUYER_FIRST_SELLERS) {
    throw new NamedStatementRefusedError(name, 'ids-too-many');
  }
  if (!sellerIds.every((id): id is string => typeof id === 'string' && UUID.test(id))) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  const rows = (await runner.query(
    buyerFirstWithSellersStatement(market, params.accountId, sellerIds),
  )) as { seller_id: string; seller_order_id: string; order_id: string; confirmed_at: Date }[];
  return rows.map((row) => ({
    sellerId: row.seller_id,
    sellerOrderId: row.seller_order_id,
    orderId: row.order_id,
    confirmedAt: row.confirmed_at,
  }));
}

const BUYER_FIRST_WITH_SELLERS_TEXT = buyerFirstWithSellersStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
  [],
).sql;

/** The statement of `wallet.balance-mismatches`: Market and tenant per table, then the limit. */
export function walletBalanceMismatchesStatement(market: MarketContext, limit: number): Prisma.Sql {
  const { marketId, tenantId } = market;
  return Prisma.sql`
    WITH accounts AS (
      SELECT a.id, a.kind
        FROM "wallet"."accounts" AS a
       WHERE a.market_id = ${marketId} AND a.tenant_id = ${tenantId}
         AND a.kind IN ('credit_liability', 'holds')
    ), cached AS (
      SELECT b.wallet_account_id AS id, b.available_minor, b.held_minor
        FROM "wallet"."balances" AS b
       WHERE b.market_id = ${marketId} AND b.tenant_id = ${tenantId}
    ), posted AS (
      SELECT p.account_id AS id, SUM(p.amount_minor) AS total
        FROM "wallet"."postings" AS p
       WHERE p.market_id = ${marketId} AND p.tenant_id = ${tenantId}
       GROUP BY p.account_id
    ), lotted AS (
      SELECT l.wallet_account_id AS id, SUM(l.remaining_minor) AS total
        FROM "wallet"."lots" AS l
       WHERE l.market_id = ${marketId} AND l.tenant_id = ${tenantId}
       GROUP BY l.wallet_account_id
    ), holding AS (
      SELECT h.wallet_account_id AS id, SUM(h.amount_minor) AS total
        FROM "wallet"."holds" AS h
       WHERE h.market_id = ${marketId} AND h.tenant_id = ${tenantId} AND h.status = 'held'
       GROUP BY h.wallet_account_id
    ), wallets AS (
      SELECT a.id,
             COALESCE(c.available_minor, 0) AS available, COALESCE(c.held_minor, 0) AS held,
             COALESCE(p.total, 0) AS posted, COALESCE(l.total, 0) AS lotted,
             COALESCE(h.total, 0) AS holding
        FROM accounts AS a
        LEFT JOIN cached AS c ON c.id = a.id
        LEFT JOIN posted AS p ON p.id = a.id
        LEFT JOIN lotted AS l ON l.id = a.id
        LEFT JOIN holding AS h ON h.id = a.id
       WHERE a.kind = 'credit_liability'
    )
    SELECT m.name, m.id::text AS account_id, m.expected::text AS expected, m.actual::text AS actual
      FROM (
        SELECT 'postings-vs-available' AS name, w.id, w.available AS expected, w.posted AS actual
          FROM wallets AS w WHERE w.posted <> w.available
        UNION ALL
        SELECT 'lots-vs-available', w.id, w.available, w.lotted
          FROM wallets AS w WHERE w.lotted <> w.available
        UNION ALL
        SELECT 'held-holds-vs-held', w.id, w.held, w.holding
          FROM wallets AS w WHERE w.holding <> w.held
        UNION ALL
        SELECT 'holds-account-vs-held-holds', a.id, t.total, COALESCE(p.total, 0)
          FROM accounts AS a
          LEFT JOIN posted AS p ON p.id = a.id
         CROSS JOIN (SELECT COALESCE(SUM(h.total), 0) AS total FROM holding AS h) AS t
         WHERE a.kind = 'holds' AND COALESCE(p.total, 0) <> t.total
      ) AS m
     ORDER BY m.name, m.id
     LIMIT ${limit}::int4`;
}

async function walletBalanceMismatches(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'wallet.balance-mismatches'>,
): Promise<WalletBalanceMismatch[]> {
  if (!withinLimit(params.limit, MAX_WALLET_MISMATCHES)) {
    throw new RangeError('wallet.balance-mismatches: limit out of range');
  }
  const rows = (await runner.query(walletBalanceMismatchesStatement(market, params.limit))) as {
    name: WalletBalanceMismatch['check'];
    account_id: string;
    expected: string;
    actual: string;
  }[];
  return rows.map((row) => ({
    check: row.name,
    accountId: row.account_id,
    expected: BigInt(row.expected),
    actual: BigInt(row.actual),
  }));
}

const WALLET_BALANCE_MISMATCHES_TEXT = walletBalanceMismatchesStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  1,
).sql;

/** The statement of `wallet.unbalanced-journals`: the page of journals, then their legs. */
export function walletUnbalancedJournalsStatement(
  market: MarketContext,
  after: string,
  page: number,
  limit: number,
): Prisma.Sql {
  const { marketId, tenantId } = market;
  return Prisma.sql`
    WITH page AS (
      SELECT j.id
        FROM "wallet"."journals" AS j
       WHERE j.market_id = ${marketId} AND j.tenant_id = ${tenantId} AND j.id > ${after}::uuid
       ORDER BY j.id
       LIMIT ${page}::int4
    ), unbalanced AS (
      SELECT g.id, COALESCE(SUM(p.amount_minor), 0) AS total
        FROM page AS g
        LEFT JOIN "wallet"."postings" AS p
          ON p.market_id = ${marketId} AND p.tenant_id = ${tenantId} AND p.journal_id = g.id
       GROUP BY g.id
      HAVING COALESCE(SUM(p.amount_minor), 0) <> 0 OR COUNT(p.journal_id) = 0
    )
    SELECT (SELECT g.id::text FROM page AS g ORDER BY g.id DESC LIMIT 1) AS last_id,
           (SELECT COUNT(*)::int4 FROM page) AS read,
           u.id::text AS journal_id, u.total::text AS total
      FROM (SELECT 1) AS one
      LEFT JOIN unbalanced AS u ON true
     ORDER BY u.id
     LIMIT ${limit}::int4`;
}

async function walletUnbalancedJournals(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'wallet.unbalanced-journals'>,
): Promise<WalletUnbalancedJournal[]> {
  const name = 'wallet.unbalanced-journals';
  if (typeof params.after !== 'string' || !UUID.test(params.after)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  if (
    !withinLimit(params.page, MAX_WALLET_JOURNAL_PAGE) ||
    !withinLimit(params.limit, MAX_WALLET_MISMATCHES)
  ) {
    throw new RangeError(`${name}: page or limit out of range`);
  }
  const rows = (await runner.query(
    walletUnbalancedJournalsStatement(market, params.after, params.page, params.limit),
  )) as { last_id: string | null; read: number; journal_id: string | null; total: string | null }[];
  return rows.map((row) => ({
    lastId: row.last_id,
    read: row.read,
    journalId: row.journal_id,
    total: BigInt(row.total ?? '0'),
  }));
}

const WALLET_UNBALANCED_JOURNALS_TEXT = walletUnbalancedJournalsStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
  1,
  1,
).sql;

/**
 * A seller ledger row `l` as what it adds to the seller's balance: the debit kinds of
 * commission-payouts (domain/ledger.ts) take from it. That module's spec keeps the two lists equal.
 */
export const SIGNED_LEDGER_AMOUNT = Prisma.raw(`CASE WHEN l.kind IN (
                 'commission', 'refund-sale', 'refund-shipping', 'dispute-debit', 'cashback-seller',
                 'commission-tax', 'seller-points', 'seller-points-tax')
               THEN -l.amount ELSE l.amount END`);

/**
 * A payout carries the time its run began and reads the ledger during the run, so a row written up to
 * this long after that time may be in its amount: the longest run, with room.
 */
const PAYOUT_READS_WITHIN = Prisma.raw(`interval '15 minutes'`);
/** A ledger row carries the time its unit began: one this much older may not have been there to read. */
const LEDGER_COMMITS_WITHIN = Prisma.raw(`interval '2 minutes'`);

/** The statement of `commission-payouts.payout-book-faults`: the page, then its two comparisons. */
export function payoutBookFaultsStatement(
  market: MarketContext,
  after: string,
  page: number,
  limit: number,
): Prisma.Sql {
  const { marketId, tenantId } = market;
  // A payout's money left the ledger in the four states that count; the late kinds of the journal
  // are a debt of the seller, not the payout's own money.
  return Prisma.sql`
    WITH page AS (
      SELECT p.id, p.seller_id, p.currency, p.state, p.transfer_minor, p.created_at,
             p.state IN ('instructing', 'instructed', 'paid', 'settled-by-netting') AS counted
        FROM "commission_payouts"."payouts" AS p
       WHERE p.market_id = ${marketId} AND p.tenant_id = ${tenantId} AND p.id > ${after}::uuid
       ORDER BY p.id
       LIMIT ${page}::int4
    ), items AS (
      SELECT i.payout_id, i.seller_order_id, i.amount_minor, g.seller_id, g.currency, g.created_at
        FROM page AS g
        JOIN "commission_payouts"."payout_items" AS i
          ON i.market_id = ${marketId} AND i.tenant_id = ${tenantId} AND i.payout_id = g.id
       WHERE g.counted AND i.freed_at IS NULL
    ), taken AS (
      SELECT i.payout_id, SUM(i.amount_minor) AS total FROM items AS i GROUP BY i.payout_id
    ), posted AS (
      SELECT j.payout_id, SUM(j.payable_minor) AS payable, SUM(j.in_transit_minor) AS in_transit,
             SUM(j.cash_minor) AS cash
        FROM page AS g
        JOIN "commission_payouts"."payout_postings" AS j
          ON j.market_id = ${marketId} AND j.tenant_id = ${tenantId} AND j.payout_id = g.id
       WHERE j.kind IN ('payout-instructed', 'payout-netting', 'payout-unwound', 'transfer-settled')
       GROUP BY j.payout_id
    ), worth AS (
      -- What each order was worth from one ledger row to the next.
      SELECT i.payout_id, i.seller_order_id, l.recorded_at AS since,
             SUM(${SIGNED_LEDGER_AMOUNT})
               OVER (PARTITION BY i.payout_id, i.seller_order_id ORDER BY l.recorded_at) AS total,
             LEAD(l.recorded_at)
               OVER (PARTITION BY i.payout_id, i.seller_order_id ORDER BY l.recorded_at) AS until
        FROM items AS i
        JOIN "commission_payouts"."ledger_entries" AS l
          ON l.market_id = ${marketId} AND l.tenant_id = ${tenantId}
         AND l.seller_order_id = i.seller_order_id AND l.seller_id = i.seller_id
         AND l.currency = i.currency
    ), orders AS (
      SELECT i.seller_order_id, i.seller_id, i.currency, i.amount_minor,
             COALESCE(MAX(w.total) FILTER (
               WHERE w.since <= i.created_at AND (w.until IS NULL OR w.until > i.created_at)
             ), 0) AS worth,
             COALESCE(BOOL_OR(
               w.total = i.amount_minor
               AND w.since <= i.created_at + ${PAYOUT_READS_WITHIN}
               AND (w.until IS NULL OR w.until >= i.created_at - ${LEDGER_COMMITS_WITHIN})
             ), false) AS said
        FROM items AS i
        LEFT JOIN worth AS w
          ON w.payout_id = i.payout_id AND w.seller_order_id = i.seller_order_id
       GROUP BY i.payout_id, i.seller_order_id, i.seller_id, i.currency, i.amount_minor
    ), books AS (
      SELECT g.id, g.seller_id, g.currency,
             COALESCE(t.total, 0) AS payable, COALESCE(j.payable, 0) AS posted_payable,
             CASE WHEN g.state IN ('instructing', 'instructed') THEN g.transfer_minor ELSE 0 END
               AS in_transit, -COALESCE(j.in_transit, 0) AS posted_in_transit,
             CASE WHEN g.state = 'paid' THEN g.transfer_minor ELSE 0 END AS cash,
             -COALESCE(j.cash, 0) AS posted_cash
        FROM page AS g
        LEFT JOIN taken AS t ON t.payout_id = g.id
        LEFT JOIN posted AS j ON j.payout_id = g.id
    ), faults AS (
      SELECT 'order-paid' AS kind, o.seller_order_id AS subject_id, o.seller_id, o.currency,
             o.worth AS expected, o.amount_minor AS actual
        FROM orders AS o WHERE NOT o.said
      UNION ALL
      SELECT 'journal-payable', b.id, b.seller_id, b.currency, b.payable, b.posted_payable
        FROM books AS b WHERE b.payable <> b.posted_payable
      UNION ALL
      SELECT 'journal-transit', b.id, b.seller_id, b.currency, b.in_transit, b.posted_in_transit
        FROM books AS b WHERE b.in_transit <> b.posted_in_transit
      UNION ALL
      SELECT 'journal-cash', b.id, b.seller_id, b.currency, b.cash, b.posted_cash
        FROM books AS b WHERE b.cash <> b.posted_cash
    )
    SELECT (SELECT g.id::text FROM page AS g ORDER BY g.id DESC LIMIT 1) AS last_id,
           (SELECT COUNT(*)::int4 FROM page) AS read,
           f.kind, f.subject_id::text AS subject_id, f.seller_id::text AS seller_id, f.currency,
           f.expected::text AS expected, f.actual::text AS actual
      FROM (SELECT 1) AS one
      LEFT JOIN faults AS f ON true
     ORDER BY f.kind, f.subject_id
     LIMIT ${limit}::int4`;
}

/** The statement of `commission-payouts.reward-book-faults`: the page, then the sum of its entries. */
export function rewardBookFaultsStatement(
  market: MarketContext,
  after: string,
  page: number,
  limit: number,
): Prisma.Sql {
  const { marketId, tenantId } = market;
  return Prisma.sql`
    WITH page AS (
      SELECT r.id, r.seller_id, r.currency, r.taken_minor
        FROM "commission_payouts"."commission_rewards" AS r
       WHERE r.market_id = ${marketId} AND r.tenant_id = ${tenantId} AND r.id > ${after}::uuid
       ORDER BY r.id
       LIMIT ${page}::int4
    ), given AS (
      SELECT e.reward_id,
             SUM(CASE WHEN e.kind = 'HOLD' THEN e.amount ELSE -e.amount END) AS total
        FROM page AS g
        JOIN "commission_payouts"."commission_reward_entries" AS e
          ON e.market_id = ${marketId} AND e.tenant_id = ${tenantId} AND e.reward_id = g.id
       GROUP BY e.reward_id
    ), faults AS (
      SELECT g.id, g.seller_id, g.currency, g.taken_minor, COALESCE(s.total, 0) AS total
        FROM page AS g
        LEFT JOIN given AS s ON s.reward_id = g.id
       WHERE g.taken_minor <> COALESCE(s.total, 0)
    )
    SELECT (SELECT g.id::text FROM page AS g ORDER BY g.id DESC LIMIT 1) AS last_id,
           (SELECT COUNT(*)::int4 FROM page) AS read,
           f.id::text AS reward_id, f.seller_id::text AS seller_id, f.currency,
           f.taken_minor::text AS taken, f.total::text AS entries
      FROM (SELECT 1) AS one
      LEFT JOIN faults AS f ON true
     ORDER BY f.id
     LIMIT ${limit}::int4`;
}

function assertBookFaultsPage(
  name: 'commission-payouts.payout-book-faults' | 'commission-payouts.reward-book-faults',
  params: { readonly after: string; readonly page: number; readonly limit: number },
): void {
  if (typeof params.after !== 'string' || !UUID.test(params.after)) {
    throw new NamedStatementRefusedError(name, 'ids-malformed');
  }
  if (
    !withinLimit(params.page, MAX_BOOK_FAULTS_PAGE) ||
    !withinLimit(params.limit, MAX_BOOK_FAULTS)
  ) {
    throw new RangeError(`${name}: page or limit out of range`);
  }
}

async function payoutBookFaults(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'commission-payouts.payout-book-faults'>,
): Promise<PayoutBookFault[]> {
  assertBookFaultsPage('commission-payouts.payout-book-faults', params);
  const rows = (await runner.query(
    payoutBookFaultsStatement(market, params.after, params.page, params.limit),
  )) as {
    last_id: string | null;
    read: number;
    kind: NonNullable<PayoutBookFault['fault']>['kind'] | null;
    subject_id: string;
    seller_id: string;
    currency: string;
    expected: string;
    actual: string;
  }[];
  return rows.map((row) => ({
    lastId: row.last_id,
    read: row.read,
    fault:
      row.kind === null
        ? null
        : {
            kind: row.kind,
            subjectId: row.subject_id,
            sellerId: row.seller_id,
            currency: row.currency,
            expected: BigInt(row.expected),
            actual: BigInt(row.actual),
          },
  }));
}

async function rewardBookFaults(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'commission-payouts.reward-book-faults'>,
): Promise<RewardBookFault[]> {
  assertBookFaultsPage('commission-payouts.reward-book-faults', params);
  const rows = (await runner.query(
    rewardBookFaultsStatement(market, params.after, params.page, params.limit),
  )) as {
    last_id: string | null;
    read: number;
    reward_id: string | null;
    seller_id: string;
    currency: string;
    taken: string;
    entries: string;
  }[];
  return rows.map((row) => ({
    lastId: row.last_id,
    read: row.read,
    fault:
      row.reward_id === null
        ? null
        : {
            rewardId: row.reward_id,
            sellerId: row.seller_id,
            currency: row.currency,
            taken: BigInt(row.taken),
            entries: BigInt(row.entries),
          },
  }));
}

const PAYOUT_BOOK_FAULTS_TEXT = payoutBookFaultsStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
  1,
  1,
).sql;
const REWARD_BOOK_FAULTS_TEXT = rewardBookFaultsStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
  1,
  1,
).sql;

const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const isUtcInstant = (value: unknown): value is string =>
  typeof value === 'string' && UTC_INSTANT.test(value);

/**
 * The statement of `commission-payouts.commission-outside`. The kinds that take from the balance are those of
 * `isCredit` in the module's ledger (a contract test compares them).
 */
export function commissionOutsideStatement(
  market: MarketContext,
  { sellerId, currency, limit }: NamedStatementParams<'commission-payouts.commission-outside'>,
): Prisma.Sql {
  const { marketId, tenantId } = market;
  return Prisma.sql`
    SELECT s.seller_order_id::text AS seller_order_id
      FROM (
        SELECT e.seller_order_id,
               sum(CASE WHEN e.kind IN ('commission', 'refund-sale', 'refund-shipping', 'dispute-debit',
                                        'cashback-seller', 'commission-tax', 'seller-points',
                                        'seller-points-tax')
                        THEN -e.amount ELSE e.amount END) AS net,
               sum(CASE WHEN e.kind IN ('commission', 'commission-tax') THEN e.amount
                        WHEN e.kind IN ('refund-commission', 'refund-commission-tax') THEN -e.amount
                        ELSE 0 END) AS commission_left,
               bool_or(e.kind IN ('commission-tax', 'refund-commission-tax')) AS taxed
          FROM "commission_payouts"."ledger_entries" AS e
         WHERE e.market_id = ${marketId} AND e.tenant_id = ${tenantId}
           AND e.seller_id = ${sellerId}::uuid AND e.currency = ${currency}
         GROUP BY e.seller_order_id) AS s
     WHERE s.taxed AND s.net <= 0 AND s.commission_left > 0
       AND NOT EXISTS (
         SELECT 1 FROM "commission_payouts"."payout_items" AS i
          WHERE i.market_id = ${marketId} AND i.tenant_id = ${tenantId}
            AND i.seller_order_id = s.seller_order_id AND i.freed_at IS NULL)
       AND NOT EXISTS (
         SELECT 1 FROM "commission_payouts"."commission_document_lines" AS l
          WHERE l.market_id = ${marketId} AND l.tenant_id = ${tenantId}
            AND l.seller_order_id = s.seller_order_id AND l.refund_id IS NULL)
     ORDER BY s.seller_order_id
     LIMIT ${limit}::int4`;
}

async function commissionOutside(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'commission-payouts.commission-outside'>,
): Promise<{ sellerOrderId: string }[]> {
  if (
    !UUID.test(params.sellerId) ||
    !isCurrency(params.currency) ||
    !withinLimit(params.limit, MAX_COMMISSION_OUTSIDE)
  ) {
    throw new RangeError('commission-payouts.commission-outside: seller, currency or limit');
  }
  const rows = (await runner.query(commissionOutsideStatement(market, params))) as {
    seller_order_id: string;
  }[];
  return rows.map((row) => ({ sellerOrderId: row.seller_order_id }));
}

const COMMISSION_OUTSIDE_TEXT = commissionOutsideStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  { sellerId: '', currency: '', limit: 1 },
).sql;

/** The statement of `commission-payouts.due-commission-returns`. */
export function dueCommissionReturnsStatement(
  market: MarketContext,
  { now, createdBefore, limit }: NamedStatementParams<'commission-payouts.due-commission-returns'>,
): Prisma.Sql {
  const { marketId, tenantId } = market;
  return Prisma.sql`
    SELECT t.refund_id::text AS refund_id, t.seller_id::text AS seller_id,
           t.seller_order_id::text AS seller_order_id, t.attempts
      FROM "commission_payouts"."commission_return_tasks" AS t
     WHERE t.market_id = ${marketId} AND t.tenant_id = ${tenantId} AND t.state = 'pending'
       AND t.next_attempt_at <= ${now}::timestamptz AND t.created_at <= ${createdBefore}::timestamptz
       AND EXISTS (
         SELECT 1 FROM "commission_payouts"."commission_document_lines" AS l
          WHERE l.market_id = ${marketId} AND l.tenant_id = ${tenantId}
            AND l.seller_order_id = t.seller_order_id AND l.refund_id IS NULL)
     ORDER BY t.next_attempt_at, t.refund_id
     LIMIT ${limit}::int4`;
}

async function dueCommissionReturns(
  runner: RawRunner,
  market: MarketContext,
  params: NamedStatementParams<'commission-payouts.due-commission-returns'>,
): Promise<DueCommissionReturn[]> {
  if (
    !isUtcInstant(params.now) ||
    !isUtcInstant(params.createdBefore) ||
    !withinLimit(params.limit, MAX_DUE_COMMISSION_RETURNS)
  ) {
    throw new RangeError(
      'commission-payouts.due-commission-returns: instant or limit out of range',
    );
  }
  const rows = (await runner.query(dueCommissionReturnsStatement(market, params))) as {
    refund_id: string;
    seller_id: string;
    seller_order_id: string;
    attempts: number;
  }[];
  return rows.map((row) => ({
    refundId: row.refund_id,
    sellerId: row.seller_id,
    sellerOrderId: row.seller_order_id,
    attempts: row.attempts,
  }));
}

const DUE_COMMISSION_RETURNS_TEXT = dueCommissionReturnsStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  { now: '', createdBefore: '', limit: 1 },
).sql;

/**
 * The statement of `reporting.own-tax-supplies`. The tax on a commission is a ledger row of its own,
 * whose base is the commission it taxes, posted with it: a seller order's commission of the period has
 * its tax on record when those bases cover it. A refund gives back a delivery at the tax frozen on its
 * order, so it has no tax on record only when the order has none.
 */
export function ownTaxSuppliesStatement(
  market: MarketContext,
  currency: string,
  from: string,
  to: string,
): Prisma.Sql {
  const { marketId, tenantId } = market;
  return Prisma.sql`
    WITH ledger AS (
      SELECT l.seller_order_id,
             CASE WHEN l.kind IN ('commission', 'commission-tax')
               THEN 'commission' ELSE 'commission-refund' END AS supply,
             COALESCE(SUM(l.amount)
               FILTER (WHERE l.kind IN ('commission', 'refund-commission')), 0) AS net,
             COALESCE(SUM(l.base_amount)
               FILTER (WHERE l.kind IN ('commission-tax', 'refund-commission-tax')), 0) AS taxed,
             COALESCE(SUM(l.amount)
               FILTER (WHERE l.kind IN ('commission-tax', 'refund-commission-tax')), 0) AS tax
        FROM "reporting"."ledger_entries" AS l
       WHERE l.market_id = ${marketId} AND l.tenant_id = ${tenantId} AND l.currency = ${currency}
         AND l.market_day BETWEEN ${from}::date AND ${to}::date
         AND l.kind IN ('commission', 'refund-commission', 'commission-tax', 'refund-commission-tax')
       GROUP BY 1, 2
    ), refunded AS (
      SELECT r.seller_order_id, r.shipping_amount - r.shipping_tax_amount AS net,
             r.shipping_tax_amount AS tax
        FROM "reporting"."refunds" AS r
       WHERE r.market_id = ${marketId} AND r.tenant_id = ${tenantId} AND r.currency = ${currency}
         AND r.refund_day BETWEEN ${from}::date AND ${to}::date AND r.shipping_amount <> 0
    ), supplies AS (
      SELECT g.supply, o.platform_status, g.taxed >= g.net AS tax_recorded, g.net, g.tax
        FROM ledger AS g
        LEFT JOIN "reporting"."seller_orders" AS o
          ON o.market_id = ${marketId} AND o.tenant_id = ${tenantId}
         AND o.seller_order_id = g.seller_order_id
       WHERE g.net <> 0 OR g.tax <> 0
      UNION ALL
      SELECT 'delivery', d.platform_status, COALESCE(d.shipping_tax_recorded, false),
             d.shipping_amount - d.shipping_tax_amount, d.shipping_tax_amount
        FROM "reporting"."seller_orders" AS d
       WHERE d.market_id = ${marketId} AND d.tenant_id = ${tenantId} AND d.currency = ${currency}
         AND d.paid_day BETWEEN ${from}::date AND ${to}::date AND d.shipping_amount <> 0
      UNION ALL
      SELECT 'delivery-refund', o.platform_status, COALESCE(o.shipping_tax_recorded, false),
             b.net, b.tax
        FROM refunded AS b
        LEFT JOIN "reporting"."seller_orders" AS o
          ON o.market_id = ${marketId} AND o.tenant_id = ${tenantId}
         AND o.seller_order_id = b.seller_order_id
    )
    SELECT s.supply, COALESCE(s.platform_status, 'unknown') AS platform_status, s.tax_recorded,
           COUNT(*)::int4 AS items, SUM(s.net)::text AS net, SUM(s.tax)::text AS tax
      FROM supplies AS s
     GROUP BY 1, 2, 3
     ORDER BY 1, 2, 3`;
}

async function ownTaxSupplies(
  runner: RawRunner,
  market: MarketContext,
  { currency, from, to }: NamedStatementParams<'reporting.own-tax-supplies'>,
): Promise<OwnTaxSupplyRow[]> {
  if (!isCurrency(currency) || !isDay(from) || !isDay(to) || from > to) {
    throw new RangeError('reporting.own-tax-supplies: currency or days out of range');
  }
  const rows = (await runner.query(ownTaxSuppliesStatement(market, currency, from, to))) as {
    supply: OwnTaxSupplyKind;
    platform_status: string;
    tax_recorded: boolean;
    items: number;
    net: string;
    tax: string;
  }[];
  return rows.map((row) => ({
    supply: row.supply,
    platformStatus: row.platform_status,
    taxRecorded: row.tax_recorded,
    items: row.items,
    net: BigInt(row.net),
    tax: BigInt(row.tax),
  }));
}

/** The text the guard recognises for `reporting.own-tax-supplies`. */
const OWN_TAX_SUPPLIES_TEXT = ownTaxSuppliesStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
  '',
  '',
).sql;

/**
 * The statement of `commission-payouts.owed-to-sellers`. `item` leaves out at once the seller orders
 * a payout took at what they are still worth: they are paid or on their way, and nearly all of the
 * ledger. What is left is open (in no payout), or worth something else than was paid.
 */
export function owedToSellersStatement(
  market: MarketContext,
  currency: string,
  now: string,
): Prisma.Sql {
  const { marketId, tenantId } = market;
  return Prisma.sql`
    WITH worth AS (
      SELECT l.seller_order_id, l.seller_id, SUM(${SIGNED_LEDGER_AMOUNT}) AS net
        FROM "commission_payouts"."ledger_entries" AS l
       WHERE l.market_id = ${marketId} AND l.tenant_id = ${tenantId} AND l.currency = ${currency}
       GROUP BY l.seller_order_id, l.seller_id
    ), item AS (
      SELECT w.seller_order_id, w.seller_id, w.net, i.payout_id, i.amount_minor
        FROM worth AS w
        LEFT JOIN "commission_payouts"."payout_items" AS i
          ON i.market_id = ${marketId} AND i.tenant_id = ${tenantId}
         AND i.seller_order_id = w.seller_order_id AND i.freed_at IS NULL
       WHERE i.payout_id IS NULL OR i.amount_minor <> w.net
    ), looks AS (
      SELECT c.seller_id, c.block_reason, c.next_slot_at
        FROM "commission_payouts"."payout_schedule_cursors" AS c
       WHERE c.market_id = ${marketId} AND c.tenant_id = ${tenantId}
    ), stops AS (
      SELECT DISTINCT h.seller_id, h.seller_order_id
        FROM "commission_payouts"."payout_holds" AS h
       WHERE h.market_id = ${marketId} AND h.tenant_id = ${tenantId} AND h.released_at IS NULL
    ), open_orders AS (
      SELECT o.seller_id, o.net, s.seller_order_id IS NOT NULL AS held, a.eligible_at,
             GREATEST(k.next_slot_at, ${now}::timestamptz) AS slot_at
        FROM item AS o
        LEFT JOIN "commission_payouts"."eligibility_anchors" AS a
          ON a.market_id = ${marketId} AND a.tenant_id = ${tenantId}
         AND a.seller_order_id = o.seller_order_id
        LEFT JOIN stops AS s ON s.seller_order_id = o.seller_order_id
        LEFT JOIN looks AS k ON k.seller_id = o.seller_id
       WHERE o.payout_id IS NULL AND o.net > 0
    ), owed AS (
      SELECT o.seller_id, COALESCE(SUM(o.net) FILTER (WHERE o.held), 0) AS held_orders,
             COALESCE(SUM(o.net) FILTER (
               WHERE NOT o.held AND o.eligible_at <= ${now}::timestamptz), 0) AS due_now,
             COALESCE(SUM(o.net) FILTER (
               WHERE NOT o.held AND o.eligible_at > ${now}::timestamptz
                 AND o.eligible_at <= o.slot_at), 0) AS due_by_slot,
             COALESCE(SUM(o.net) FILTER (
               WHERE NOT o.held AND (o.eligible_at IS NULL OR o.eligible_at > o.slot_at)), 0) AS later
        FROM open_orders AS o
       GROUP BY o.seller_id
    ), changed AS (
      SELECT d.seller_id, SUM(GREATEST(d.taken - d.net, 0)) AS shortfall,
             SUM(CASE WHEN d.counted THEN GREATEST(d.net - d.taken, 0) ELSE 0 END) AS underpaid,
             SUM(CASE WHEN d.counted AND d.held THEN GREATEST(d.net - d.taken, 0) ELSE 0 END)
               AS underpaid_held
        FROM (
          SELECT t.seller_id, t.net, p.id IS NOT NULL AS counted,
                 EXISTS (SELECT 1 FROM stops AS s WHERE s.seller_order_id = t.seller_order_id) AS held,
                 CASE WHEN p.id IS NULL THEN 0 ELSE t.amount_minor END AS taken
            FROM item AS t
            LEFT JOIN "commission_payouts"."payouts" AS p
              ON p.market_id = ${marketId} AND p.tenant_id = ${tenantId} AND p.id = t.payout_id
             AND p.state IN ('instructing', 'instructed', 'paid', 'settled-by-netting')
           WHERE t.payout_id IS NOT NULL OR t.net < 0
        ) AS d
       GROUP BY d.seller_id
    ), pay AS (
      SELECT p.seller_id,
             COALESCE(SUM(p.netted_minor) FILTER (WHERE p.state IN
               ('instructing', 'instructed', 'paid', 'settled-by-netting')), 0) AS netted,
             COALESCE(SUM(p.netted_minor) FILTER (WHERE p.state IN
               ('pending', 'awaiting-approval', 'queued', 'approved')), 0) AS live_netted,
             COALESCE(SUM(-p.netted_minor) FILTER (WHERE p.netted_minor < 0), 0) AS given_back,
             COALESCE(SUM(p.transfer_minor) FILTER (WHERE p.state IN
               ('pending', 'awaiting-approval', 'queued', 'approved', 'instructing')), 0) AS unsent,
             COALESCE(SUM(p.transfer_minor) FILTER (WHERE
               p.state IN ('pending', 'approved', 'instructing')
               OR (p.state = 'queued' AND p.approved_at IS NOT NULL)), 0) AS to_send
        FROM "commission_payouts"."payouts" AS p
       WHERE p.market_id = ${marketId} AND p.tenant_id = ${tenantId} AND p.currency = ${currency}
         AND p.state NOT IN ('failed', 'not-sent', 'voided')
       GROUP BY p.seller_id
    ), late AS (
      SELECT j.seller_id, SUM(j.receivable_minor) AS total
        FROM "commission_payouts"."payout_postings" AS j
       WHERE j.market_id = ${marketId} AND j.tenant_id = ${tenantId} AND j.currency = ${currency}
         AND j.kind IN ('transfer-after-abandon', 'late-transfer-returned')
       GROUP BY j.seller_id
    ), found AS (
      SELECT u.seller_id, SUM(u.held_orders) AS held_orders, SUM(u.due_now) AS due_now,
             SUM(u.due_by_slot) AS due_by_slot, SUM(u.later) AS later, SUM(u.balance) AS balance,
             SUM(u.underpaid) AS underpaid, SUM(u.underpaid_held) AS underpaid_held,
             SUM(u.live_netted) AS live_netted, SUM(u.given_back) AS given_back,
             SUM(u.unsent) AS unsent, SUM(u.to_send) AS to_send
        FROM (
          SELECT o.seller_id, o.held_orders, o.due_now, o.due_by_slot, o.later, 0 AS balance,
                 0 AS underpaid, 0 AS underpaid_held, 0 AS live_netted, 0 AS given_back,
                 0 AS unsent, 0 AS to_send
            FROM owed AS o
          UNION ALL
          SELECT d.seller_id, 0, 0, 0, 0, d.shortfall, d.underpaid, d.underpaid_held, 0, 0, 0, 0
            FROM changed AS d
          UNION ALL
          SELECT p.seller_id, 0, 0, 0, 0, -p.netted, 0, 0, p.live_netted, p.given_back,
                 p.unsent, p.to_send
            FROM pay AS p
          UNION ALL
          SELECT j.seller_id, 0, 0, 0, 0, j.total, 0, 0, 0, 0, 0, 0 FROM late AS j
        ) AS u
       GROUP BY u.seller_id
    )
    SELECT f.seller_id, k.block_reason,
           GREATEST(k.next_slot_at, ${now}::timestamptz) AS next_slot_at,
           EXISTS (SELECT 1 FROM stops AS s
                    WHERE s.seller_id = f.seller_id AND s.seller_order_id IS NULL) AS seller_held,
           f.held_orders::text AS held_orders, f.due_now::text AS due_now,
           f.due_by_slot::text AS due_by_slot, f.later::text AS later, f.balance::text AS balance,
           f.underpaid::text AS underpaid, f.underpaid_held::text AS underpaid_held,
           f.live_netted::text AS live_netted, f.given_back::text AS given_back,
           f.unsent::text AS unsent, f.to_send::text AS to_send
      FROM found AS f
      LEFT JOIN looks AS k ON k.seller_id = f.seller_id
     WHERE f.held_orders <> 0 OR f.due_now <> 0 OR f.due_by_slot <> 0 OR f.later <> 0
        OR f.balance <> 0 OR f.underpaid <> 0 OR f.live_netted <> 0 OR f.unsent <> 0`;
}

async function owedToSellers(
  runner: RawRunner,
  market: MarketContext,
  { currency, now }: NamedStatementParams<'commission-payouts.owed-to-sellers'>,
): Promise<OwedToSellerRow[]> {
  if (!isCurrency(currency) || !isInstantText(now)) {
    throw new RangeError('commission-payouts.owed-to-sellers: currency or instant out of range');
  }
  const rows = (await runner.query(owedToSellersStatement(market, currency, now))) as {
    seller_id: string;
    block_reason: string | null;
    next_slot_at: Date;
    seller_held: boolean;
    held_orders: string;
    due_now: string;
    due_by_slot: string;
    later: string;
    balance: string;
    underpaid: string;
    underpaid_held: string;
    live_netted: string;
    given_back: string;
    unsent: string;
    to_send: string;
  }[];
  return rows.map((row) => ({
    sellerId: row.seller_id,
    blockReason: row.block_reason,
    nextSlotAt: row.next_slot_at,
    sellerHeld: row.seller_held,
    heldOrders: BigInt(row.held_orders),
    dueNow: BigInt(row.due_now),
    dueBySlot: BigInt(row.due_by_slot),
    later: BigInt(row.later),
    balance: BigInt(row.balance),
    underpaid: BigInt(row.underpaid),
    underpaidHeld: BigInt(row.underpaid_held),
    liveNetted: BigInt(row.live_netted),
    givenBack: BigInt(row.given_back),
    unsent: BigInt(row.unsent),
    toSend: BigInt(row.to_send),
  }));
}

/** The text the guard recognises for `commission-payouts.owed-to-sellers`. */
const OWED_TO_SELLERS_TEXT = owedToSellersStatement(
  { marketId: 'XX', tenantId: 'x' } as MarketContext,
  '',
  '',
).sql;

/** Runs one named statement on the open read-write unit's transaction. */
export async function runNamedStatement<K extends NamedStatementName>(
  runner: RawRunner,
  market: MarketContext,
  name: K,
  params: NamedStatementParams<K>,
): Promise<NamedStatementRow<K>[]> {
  switch (name) {
    case 'inventory.lock-stock-items':
      return await lockStockItems(
        runner,
        market,
        params as NamedStatementParams<'inventory.lock-stock-items'>,
      );
    case 'reporting.lock-order-net-revenue':
      return await lockOrderNetRevenue(
        runner,
        market,
        params as NamedStatementParams<'reporting.lock-order-net-revenue'>,
      );
    case 'certification.share-pending-submission':
      return await sharePendingSubmission(
        runner,
        market,
        params as NamedStatementParams<'certification.share-pending-submission'>,
      );
    case 'certification.share-type':
      return await shareCertificationType(
        runner,
        market,
        params as NamedStatementParams<'certification.share-type'>,
      );
    case 'certification.share-issuer':
      return await shareCertificationIssuer(
        runner,
        market,
        params as NamedStatementParams<'certification.share-issuer'>,
      );
    case 'engagement.lock-account':
      return await lockEngagementAccount(
        runner,
        market,
        params as NamedStatementParams<'engagement.lock-account'>,
      );
    case 'commission-payouts.lock-dispute-case':
      return await lockDisputeCase(
        runner,
        market,
        params as NamedStatementParams<'commission-payouts.lock-dispute-case'>,
      );
    case 'commission-payouts.lock-seller-order':
      return await lockSellerOrder(
        runner,
        market,
        params as NamedStatementParams<'commission-payouts.lock-seller-order'>,
      );
    case 'commission-payouts.lock-payout-cursors':
      return await lockPayoutCursors(runner, market);
    case 'commission-payouts.lock-seller-rewards':
      return await lockSellerRewards(
        runner,
        market,
        params as NamedStatementParams<'commission-payouts.lock-seller-rewards'>,
      );
    case 'commission-payouts.lock-category-differences':
      return await lockCategoryDifferences(runner, market);
    case 'languages.lock-translation-sync':
      return await lockTranslationSync(runner, market);
    case 'blog.lock-categories':
      return await lockBlogCategories(runner, market);
    case 'blog.lock-tags':
      return await lockBlogTags(runner, market);
    case 'settings.lock-page':
      return await lockSettingsPage(
        runner,
        market,
        params as NamedStatementParams<'settings.lock-page'>,
      );
    case 'settings.lock-connection':
      return await lockConnection(
        runner,
        market,
        params as NamedStatementParams<'settings.lock-connection'>,
      );
    case 'shipping.lock-courier-invoices':
      return await lockCourierInvoices(
        runner,
        market,
        params as NamedStatementParams<'shipping.lock-courier-invoices'>,
      );
    case 'reviews.lock-account':
      return await lockReviewsAccount(
        runner,
        market,
        params as NamedStatementParams<'reviews.lock-account'>,
      );
    case 'catalog.lock-category-slug':
      return await lockCategorySlug(
        runner,
        market,
        params as NamedStatementParams<'catalog.lock-category-slug'>,
      );
    case 'catalog.lock-seller-shelves':
      return await lockSellerShelves(
        runner,
        market,
        params as NamedStatementParams<'catalog.lock-seller-shelves'>,
      );
    case 'catalog.lock-seller-products':
      return await lockSellerProducts(
        runner,
        market,
        params as NamedStatementParams<'catalog.lock-seller-products'>,
      );
    case 'customers.lock-address-book':
      return await lockAddressBook(
        runner,
        market,
        params as NamedStatementParams<'customers.lock-address-book'>,
      );
    case 'assistant.lock-account':
      return await lockAssistantAccount(
        runner,
        market,
        params as NamedStatementParams<'assistant.lock-account'>,
      );
    case 'ordering.lock-account-payments':
      return await lockAccountPayments(
        runner,
        market,
        params as NamedStatementParams<'ordering.lock-account-payments'>,
      );
    case 'identity.lock-invitation':
      return await lockInvitation(
        runner,
        market,
        params as NamedStatementParams<'identity.lock-invitation'>,
      );
    case 'agents.lock-join-code':
      return await lockJoinCode(
        runner,
        market,
        params as NamedStatementParams<'agents.lock-join-code'>,
      );
    case 'ordering.buyer-first-with-sellers':
      return await buyerFirstWithSellers(
        runner,
        market,
        params as NamedStatementParams<'ordering.buyer-first-with-sellers'>,
      );
    case 'sellers.lock-service-area-set':
      return await lockServiceAreaSet(
        runner,
        market,
        params as NamedStatementParams<'sellers.lock-service-area-set'>,
      );
    case 'wallet.balance-mismatches':
      return await walletBalanceMismatches(
        runner,
        market,
        params as NamedStatementParams<'wallet.balance-mismatches'>,
      );
    case 'reporting.own-tax-supplies':
      return await ownTaxSupplies(
        runner,
        market,
        params as NamedStatementParams<'reporting.own-tax-supplies'>,
      );
    case 'wallet.unbalanced-journals':
      return await walletUnbalancedJournals(
        runner,
        market,
        params as NamedStatementParams<'wallet.unbalanced-journals'>,
      );
    case 'commission-payouts.payout-book-faults':
      return await payoutBookFaults(
        runner,
        market,
        params as NamedStatementParams<'commission-payouts.payout-book-faults'>,
      );
    case 'commission-payouts.commission-outside':
      return await commissionOutside(
        runner,
        market,
        params as NamedStatementParams<'commission-payouts.commission-outside'>,
      );
    case 'commission-payouts.due-commission-returns':
      return await dueCommissionReturns(
        runner,
        market,
        params as NamedStatementParams<'commission-payouts.due-commission-returns'>,
      );
    case 'commission-payouts.reward-book-faults':
      return await rewardBookFaults(
        runner,
        market,
        params as NamedStatementParams<'commission-payouts.reward-book-faults'>,
      );
    case 'commission-payouts.owed-to-sellers':
      return await owedToSellers(
        runner,
        market,
        params as NamedStatementParams<'commission-payouts.owed-to-sellers'>,
      );
    default:
      throw new Error('Unknown named statement');
  }
}

/** Runs the `lockTimeoutMs` statement; kept beside the other approved builder. */
export async function setLockTimeout(runner: RawRunner, milliseconds: number): Promise<void> {
  await runner.execute(lockTimeoutStatement(milliseconds));
}
