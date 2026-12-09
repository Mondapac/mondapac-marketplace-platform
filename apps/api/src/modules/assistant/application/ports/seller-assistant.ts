import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SellerAssistantSettings } from '../../domain/seller-assistant-settings';
import type { SellerReadToolRequest } from '../../domain/seller-tools';
import type { ModelAnswer, RuntimeAvailability } from './assistant-runtime';
import type { ModelRequest } from '../../../../platform/ai/model-provider';

/** One stored version of a Market's seller assistant settings. */
export interface SellerSettingsRecord {
  readonly version: number;
  readonly settings: SellerAssistantSettings;
  readonly changedAt: Temporal.Instant;
}

/**
 * `assistant.seller_settings` (insert-only). Every method runs inside the caller's unit of work and
 * is scoped by the Market.
 */
export interface SellerSettingsRepository {
  /** The newest version, or null before the first admin change. */
  latest(market: MarketContext): Promise<SellerSettingsRecord | null>;
  /** Appends the next version; false when that version already exists (a concurrent change). */
  append(
    market: MarketContext,
    record: SellerSettingsRecord & {
      readonly changedBy: Id<'Account'>;
      /** Only on a version that switches the assistant off. */
      readonly offReason: string | null;
    },
  ): Promise<boolean>;
}

export const SELLER_SETTINGS_REPOSITORY = Symbol('SELLER_SETTINGS_REPOSITORY');

/**
 * A seller team's use of the assistant: messages per month of the Market's calendar, spend per day.
 * Every method runs inside the caller's unit of work and is scoped by the Market.
 */
export interface SellerUsageRepository {
  /** Messages the seller's team sent in the month that starts on `month` (its first day). */
  messagesIn(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    month: Temporal.PlainDate,
  ): Promise<number>;
  /**
   * Counts one message when the month's count is below `limit`, in one statement (two requests
   * never pass the cap together); false when the month is full.
   */
  takeMessage(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    month: Temporal.PlainDate,
    limit: number,
  ): Promise<boolean>;
  /** What the assistant cost the seller on one Market day, in micro US dollars. */
  spendOn(market: MarketContext, sellerId: Id<'Seller'>, day: Temporal.PlainDate): Promise<number>;
  addSpend(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    day: Temporal.PlainDate,
    microUsd: number,
  ): Promise<void>;
}

export const SELLER_USAGE_REPOSITORY = Symbol('SELLER_USAGE_REPOSITORY');

/** The seller's `assistant.seller` entitlement, as this module needs it. */
export interface SellerAssistantGrant {
  readonly messagesPerMonth: number;
  readonly filesPerMonth: number;
  readonly rowsPerFile: number;
  readonly features: readonly string[];
  readonly dailySpendCapMicroUsd: number;
  /** Where it comes from: the seller's plan, or an admin override (a pilot seller). */
  readonly source: 'plan' | 'override';
}

/**
 * What the calling seller is entitled to (design section 13, owner decision Q4): read only through
 * the memberships module's single "what is this account entitled to" function, on every request.
 * Fails closed: null when the seller has no `assistant.seller` entitlement or anything fails.
 */
export interface SellerAssistantEntitlements {
  own(context: CallContext): Promise<SellerAssistantGrant | null>;
}

export const SELLER_ASSISTANT_ENTITLEMENTS = Symbol('SELLER_ASSISTANT_ENTITLEMENTS');

/**
 * The model for the seller assistant, through `platform/ai`'s gateway and the
 * `assistant.seller-chat` capability (seller-scoped: the gateway also checks the seller's own AI
 * switch, SEL-25, and the acting-as state). Never called inside a UnitOfWork.
 */
export interface SellerAssistantRuntime {
  availability(context: CallContext, sellerId: Id<'Seller'>): Promise<RuntimeAvailability>;
  complete(
    context: CallContext,
    sellerId: Id<'Seller'>,
    request: ModelRequest,
    timeoutMs: number,
    turnId: string,
  ): Promise<ModelAnswer>;
}

export const SELLER_ASSISTANT_RUNTIME = Symbol('SELLER_ASSISTANT_RUNTIME');

/**
 * The model for reading a picture or PDF of a price list (phase 4): the `assistant.seller-read-file`
 * capability on `platform/ai`'s gateway, seller-scoped like the chat. One call, no tools. Never
 * called inside a UnitOfWork.
 */
export interface SellerFileRuntime {
  availability(context: CallContext, sellerId: Id<'Seller'>): Promise<RuntimeAvailability>;
  read(
    context: CallContext,
    sellerId: Id<'Seller'>,
    request: ModelRequest,
    timeoutMs: number,
  ): Promise<ModelAnswer>;
}

export const SELLER_FILE_RUNTIME = Symbol('SELLER_FILE_RUNTIME');

/** A seller tool run: the JSON the model reads (data, never instructions). */
export interface SellerToolOutcome {
  readonly forModel: string;
  readonly isError: boolean;
}

/**
 * The seller assistant's READ tools (phase 0 PR 2b), each through catalog's seller-assistant
 * facade with the seller's own `CallContext` unchanged (ADR-0019 R3): the model sees only what the
 * seller's own Offers list and Offer page show, as codes and names, never a price, cost or stock.
 */
export interface SellerAssistantTools {
  run(context: CallContext, request: SellerReadToolRequest): Promise<SellerToolOutcome>;
}

export const SELLER_ASSISTANT_TOOLS = Symbol('SELLER_ASSISTANT_TOOLS');
