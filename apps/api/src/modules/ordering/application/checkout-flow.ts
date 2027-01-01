import { Logger } from '@nestjs/common';
import type { SellerZones } from './ports/seller-zones';
import type { StoreSchedules } from './ports/store-schedules';
import { prepMinutesOf, readCartStoreHours, storeTakes } from './store-hours-flow';
import { err, ok, money, parseId } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  Money,
  Result,
  Temporal,
} from '@mondapac/shared-kernel';
import type { CartCheckoutFacade } from '../../cart';
import type {
  CommissionPayoutsFacade,
  CommissionPayoutsRewardsFacade,
  ExclusiveBuyer,
} from '../../commission-payouts';
import type { CustomersCheckoutFacade } from '../../customers';
import type {
  CodeRefusalReason,
  CodeTry,
  DiscountSummary,
  PromotionsFacade,
  RedeemFacadeFailure,
  RedeemRequest,
  RedeemResult,
} from '../../promotions';
import { openCodeTry } from '../../promotions';
import type { DeliveryGoods, QuotedDelivery, ShippingFacade } from '../../shipping';
import { goodsOfSellers } from './delivery-goods';
import type { OrderGoods } from './ports/order-goods';
import type { TaxFacade } from '../../tax';
import type {
  InsufficientReason,
  InventoryOrderingPort,
  ReserveFailure,
  ReserveResult,
} from '../../inventory/contracts/ordering-port';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  DEFAULT_DELIVERY_METHOD,
  parseDeliveryChoices,
  type DeliveryChoice,
} from '../domain/delivery-method';
import { acceptanceRefusalOf } from '../domain/acceptance';
import {
  addShipping,
  cancelOrder,
  type ChargedDeliveryQuote,
  parseSellerNotes,
  planOrder,
  type OrderLine,
  type OrderState,
  type Plan,
  type ShipTo,
} from '../domain/order';
import { orderCancelledEvent } from '../domain/events';
import {
  cardPaymentInFlight,
  secondsUntilSettled,
  unconfirmedCardIntents,
} from '../domain/card-payment';
import { ledgerLineAmount, NO_DISCOUNT } from '../domain/discounts';
import { splitCredit } from '../domain/store-credit';
import {
  checkCreditSpend,
  holdCheckoutCredit,
  readCheckoutCredit,
  releaseCheckoutCredit,
  type CheckoutCredit,
} from './checkout-credit-flow';
import { alreadyOrdered, oldestLineAddedAt, type CartUnit } from '../domain/repeat-checkout';
import {
  hasDiscounts,
  lineKeyOf,
  parseDiscountCode,
  priceOrder,
  type PricedOrder,
  type PricingInput,
} from './checkout-pricing';
import type { CheckoutGateway, PaymentIntentState } from './ports/checkout-gateway';
import type { DeliveryMethodPolicy } from './ports/delivery-method-policy';
import type { PaymentAttemptLimits } from './ports/payment-attempt-limits';
import type { PickupCodeVault } from './ports/pickup-code-vault';
import type { PickupCodeRepository } from './ports/pickup-code.repository';
import type { OrderLabels } from './ports/order-labels';
import type { OrderTaxCategories } from './ports/order-tax-categories';
import type { PlatformDiscountTaxRule } from './ports/platform-discount-tax-rule';
import type { OrderProducts } from './ports/order-products';
import type { OrderSources } from './ports/order-sources';
import type { OrderingPolicy } from './ports/ordering-policy';
import type { OrderRepository } from './ports/order.repository';
import type { CreditSpendCheck, IdentityFacade } from '../../identity';
import type { WalletFacade } from '../../wallet';
import type { OrderReferenceSource } from './ports/order-reference-source';
import type { RefundRepository } from './ports/refund.repository';
import type { ShipToCipher } from './ports/ship-to-cipher';

const logger = new Logger('OrderingCheckout');

export interface OrderingDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly orders: OrderRepository;
  /** Refunds of seller orders and their credit notes (tax step 3). */
  readonly refunds: RefundRepository;
  readonly gateway: CheckoutGateway;
  readonly policy: OrderingPolicy;
  readonly cart: CartCheckoutFacade;
  /** The customer's address book: checkout copies the chosen address onto the order. */
  readonly customers: CustomersCheckoutFacade;
  readonly shipTo: ShipToCipher;
  readonly inventory: InventoryOrderingPort;
  readonly shipping: ShippingFacade;
  readonly commission: CommissionPayoutsFacade;
  /** The commission rewards an order holds from the moment it is stored (marketing 3.6). */
  readonly commissionRewards: Pick<
    CommissionPayoutsRewardsFacade,
    'holdCommissionRewards' | 'staleRewardHolds' | 'settleRewardHolds'
  >;
  readonly tax: TaxFacade;
  readonly platformDiscountTax: PlatformDiscountTaxRule;
  /** The product's tax category of each Offer bought (catalog's published revision). */
  readonly taxCategories: OrderTaxCategories;
  /** The product of each Offer bought, for the promotions quote (package T2). */
  readonly products: OrderProducts;
  /** What the catalog says of the weight, size and temperature of the goods, for the couriers. */
  readonly goods: OrderGoods;
  /** The discounts of the order: quoted before the total, redeemed once the order is stored. */
  readonly promotions: PromotionsFacade;
  /**
   * The store credit of an order (marketing 3.1b): held by the buyer's own checkout, taken or given
   * back by the system actor alone.
   */
  readonly wallet: Pick<
    WalletFacade,
    | 'captureHold'
    | 'releaseHold'
    | 'returnCredit'
    | 'ownSpendableCredit'
    | 'ownSpendConfirmLimit'
    | 'holdOwnCredit'
    | 'releaseOwnCredit'
  >;
  /** Whether the buyer may spend store credit now (marketing 3.1e), and whether a shop is theirs. */
  readonly identity: Pick<
    IdentityFacade,
    'creditSpendCheck' | 'ownAccountTiedToSeller' | 'customerLanguageOf'
  >;
  /** Where the order came from, for marketing (advisory; never inside a unit). */
  readonly orderSources: OrderSources;
  readonly outbox: OutboxWriter;
  /** The audit of refunds (tax step 3). */
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
  /** Draws a new order reference (a CSPRNG in production). */
  readonly references: OrderReferenceSource;
  readonly clock: Clock;
  /** Display names for the panel order pages (advisory; never inside a unit). */
  readonly labels: OrderLabels;
  /** Which delivery methods a seller order may use (shipping's delivery settings, through the facade). */
  readonly deliveryMethods: DeliveryMethodPolicy;
  /** The pickup codes of seller orders the buyer collects in person (delivery models, package 2). */
  readonly pickupCodes: PickupCodeRepository;
  /** Makes, hashes and seals those codes under the buyer's key. */
  readonly pickupVault: PickupCodeVault;
  /** The zone each seller works in: the business clock of the acceptance deadline runs in it. */
  readonly sellerZones: SellerZones;
  /** The stores' own hours and status, read only while the Market's switch is on (ADR-0064). */
  readonly storeSchedules: StoreSchedules;
  /** The card payment attempts of one customer account per window (rate limit). */
  readonly attempts: PaymentAttemptLimits;
}

export type StartCheckoutFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  /** The chosen address is not one of the customer's (unknown, removed or another's). */
  | { readonly code: 'ordering.address-not-found' }
  /** The Market does not deliver to the chosen address's postcode (ServiceArea config). */
  | { readonly code: 'ordering.outside-delivery-area' }
  /** A seller of the cart does not offer the delivery method the buyer chose for it. */
  | {
      readonly code: 'ordering.delivery-method-unavailable';
      readonly methodSellerIds: readonly Id<'Seller'>[];
    }
  /** A seller the buyer chose in-person pickup for has no approved pickup address. */
  | {
      readonly code: 'ordering.pickup-unavailable';
      readonly methodSellerIds: readonly Id<'Seller'>[];
    }
  | { readonly code: 'ordering.cart-empty' }
  | { readonly code: 'ordering.cart-not-purchasable'; readonly lineIndexes: readonly number[] }
  | { readonly code: 'ordering.check-unavailable' }
  /** The cart is not ready: a seller is below its minimum order, or it cannot be checked. */
  | {
      readonly code: 'ordering.cart-not-ready';
      readonly sellers: readonly {
        readonly sellerId: Id<'Seller'>;
        readonly reason: 'below-minimum' | 'check-unavailable';
        readonly minimum: ReturnType<typeof money> | null;
      }[];
    }
  /**
   * The delivery price changed since the buyer saw it (its quote stopped holding and the fleets
   * now ask another price): nothing was reserved or charged; the buyer confirms the new price.
   */
  | {
      readonly code: 'ordering.delivery-quote-changed';
      readonly quotes: readonly {
        readonly sellerId: Id<'Seller'>;
        readonly quoteId: string;
        readonly total: Money;
        readonly validUntil: string;
      }[];
    }
  | {
      readonly code: 'ordering.stock-insufficient';
      readonly lines: readonly {
        readonly offerId: Id<'Offer'>;
        readonly variantId: Id<'Variant'>;
        readonly reason: InsufficientReason;
      }[];
    }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'conflict.retry' }
  | { readonly code: 'ordering.payment-unavailable' }
  /**
   * The total the buyer saw is not the total the server computed now (a price, a fee or a tax
   * moved): nothing was reserved or charged; the buyer confirms the new total.
   */
  | { readonly code: 'ordering.price-changed'; readonly total: ReturnType<typeof money> }
  /**
   * The store credit the buyer saw is not what this order can use now (it was spent, expired or the
   * wallet was stopped), so the card would pay another amount: nothing was charged. `credit` is what
   * could be used now; null when none can.
   */
  | { readonly code: 'ordering.credit-changed'; readonly credit: CheckoutCredit | null }
  /** The buyer's sign-in details changed lately: no store credit before `until`; a card still pays. */
  | { readonly code: 'ordering.credit-locked'; readonly until: Temporal.Instant }
  /** The buyer confirms with an emailed code before this much store credit is spent. */
  | { readonly code: 'ordering.credit-confirmation-required' }
  /** The discount code the buyer typed gives this cart nothing (unknown, used up, not eligible). */
  | {
      readonly code: 'ordering.discount-code-not-applied';
      readonly reason: CodeRefusalReason;
      /** `minimum-spend` only: what is still to add. */
      readonly remaining: Money | null;
    }
  /** The card is not one the Market accepts (Visa and Mastercard only). */
  | { readonly code: 'ordering.card-not-accepted' }
  /** The bank refused the card. Nothing was charged; the stock hold was released. */
  | { readonly code: 'ordering.card-declined' }
  /**
   * An earlier card payment of this customer may still be running or holds the money (BUG-041):
   * nothing was reserved or charged by this attempt. The buyer waits and looks at their orders.
   */
  | {
      readonly code: 'ordering.payment-in-progress';
      readonly retryAfterSeconds: number;
    }
  /**
   * The cart is the one a paid order of this customer was placed from (a unit of the cart was in
   * it when that order was placed): a repeat of a paid checkout, for example Pay pressed again
   * after a refresh before the cart was cleared (FE-20261128-checkout-idempotency-key). Nothing
   * was reserved or charged by this attempt; the buyer is shown that order.
   */
  | { readonly code: 'ordering.already-ordered'; readonly orderId: Id<'Order'> };

const chargedQuoteOf = (quote: QuotedDelivery | undefined): ChargedDeliveryQuote | null =>
  quote === undefined
    ? null
    : {
        quoteId: quote.quoteId,
        fleet: quote.fleet,
        quoteAmount: quote.quote.amount,
        marginAmount: quote.margin.amount,
        quotedAt: quote.quotedAt,
        expiresAt: quote.validUntil,
        parcel: quote.parcel,
      };

/** The wait a buyer is told while an authorised payment of theirs is being confirmed. */
const AUTHORISED_RETRY_SECONDS = 30;

/** Reads of the order tried when linking the provider's object to it loses a race. */
const LINK_ATTEMPTS = 3;

/** How many references checkout draws for one order before it gives up (a fault). */
const REFERENCE_ATTEMPTS = 3;

/** A lock timeout on reserve costs the holder's rate budget, so retry once at most. */
const RESERVE_ATTEMPTS = 2;

async function reserveWithRetry(
  deps: OrderingDependencies,
  context: CallContext,
  orderId: Id<'Order'>,
  lines: readonly { offerId: Id<'Offer'>; variantId: Id<'Variant'>; quantity: number }[],
  clientOrigin: string | null,
): Promise<Result<ReserveResult, ReserveFailure>> {
  let last: Result<ReserveResult, ReserveFailure> = err({ code: 'conflict.retry' });
  for (let attempt = 0; attempt < RESERVE_ATTEMPTS; attempt += 1) {
    last = await deps.inventory.reserve(context, { checkoutRef: orderId, lines, clientOrigin });
    if (last.ok || last.error.code !== 'conflict.retry') return last;
  }
  return last;
}

/** A lock timeout in promotions writes nothing, so the redemption is tried again a few times. */
const REDEEM_ATTEMPTS = 3;

async function redeemWithRetry(
  deps: OrderingDependencies,
  context: CallContext,
  request: RedeemRequest,
): Promise<Result<RedeemResult, RedeemFacadeFailure>> {
  let last: Result<RedeemResult, RedeemFacadeFailure> = err({ code: 'conflict.retry' });
  for (let attempt = 0; attempt < REDEEM_ATTEMPTS; attempt += 1) {
    last = await deps.promotions.redeem(context, request);
    if (last.ok || last.error.code !== 'conflict.retry') return last;
  }
  return last;
}

/**
 * What the customer sends to start checkout: the id of an address of their address book and,
 * optionally, a note to each seller (`{ [sellerId]: text }`, plain text, 200 characters at most).
 */
export interface StartCheckoutInput {
  readonly addressId: unknown;
  readonly sellerNotes?: unknown;
  /**
   * The buyer's delivery method per seller: `{ [sellerId]: { method, windowStart?, windowEnd?, quoteId? } }`.
   * A seller without an entry gets {@link DEFAULT_DELIVERY_METHOD} until the basket asks.
   */
  readonly deliveryMethods?: unknown;
  /** The one discount code the buyer typed (package T2); absent, null or empty for none. */
  readonly code?: unknown;
  /**
   * The checkout summary of a cart (no address) only: the postcode of the buyer's Deliver-to
   * location, to find the delivery zone whose free-delivery threshold the progress card shows. It
   * prices nothing and is never stored.
   */
  readonly postcode?: unknown;
  /**
   * Set by the controller, never read from the body: the client origin of the request (the IPv4
   * address or the IPv6 /64 of `clientOriginOf`), which inventory counts on its per-origin hold
   * limit (inventory design 5.4). Absent or `null`, the stock hold fails closed.
   * The tries of a discount code are counted per origin too.
   */
  readonly clientOrigin?: string | null;
  /**
   * Set by the controller from a header, never read from the body: the campaign link the buyer
   * site remembered for a buyer who agreed to it (marketing plan PR 4.3), unchecked. Statistics
   * only: it changes nothing of the order.
   */
  readonly campaignLink?: string | null;
}

/** The seller's zone for the acceptance checks; null when it cannot be read (fail closed). */
export async function sellerZoneOf(
  deps: Pick<OrderingDependencies, 'sellerZones'>,
  context: CallContext,
  sellerId: Id<'Seller'>,
): Promise<string | null> {
  try {
    return await deps.sellerZones.zoneOf(context, sellerId);
  } catch {
    return null;
  }
}

/**
 * Reads the chosen address from the customer's address book and checks that the Market delivers
 * there, before anything is reserved: no order is ever placed without an address in the
 * delivery area.
 */
export async function readShipTo(
  deps: OrderingDependencies,
  context: CallContext,
  addressId: unknown,
): Promise<Result<ShipTo, StartCheckoutFailure>> {
  if (addressId === undefined || addressId === null) {
    return err({ code: 'validation.failed', fields: [{ path: 'addressId', code: 'required' }] });
  }
  const address = await deps.customers.deliveryAddress(context, addressId);
  if (!address.ok) {
    switch (address.error.code) {
      case 'access.denied':
        return err({ code: 'access.denied' });
      case 'validation.failed':
        return err({ code: 'validation.failed', fields: [{ path: 'addressId', code: 'format' }] });
      case 'customers.address-not-found':
        return err({ code: 'ordering.address-not-found' });
      default:
        return err({ code: 'ordering.check-unavailable' });
    }
  }
  const a = address.value;
  const shipTo: ShipTo = {
    recipientFirstName: a.recipientFirstName,
    recipientLastName: a.recipientLastName,
    phone: a.phone,
    line1: a.line1,
    line2: a.line2,
    suburb: a.suburb,
    region: a.region,
    postcode: a.postcode,
    deliveryNotes: a.deliveryNotes,
    countryCode: a.countryCode,
  };
  const delivers = await deps.shipping.deliversTo(context, a.postcode);
  if (!delivers.ok) {
    // A stored postcode the area check cannot read is outside every area; a failed read is not.
    return err(
      delivers.error.code === 'validation.failed'
        ? { code: 'ordering.outside-delivery-area' }
        : { code: 'ordering.check-unavailable' },
    );
  }
  return delivers.value ? ok(shipTo) : err({ code: 'ordering.outside-delivery-area' });
}

/** An order stored, its stock held and its payment started by a {@link PaymentStep}. */
export interface PlacedOrder<T> {
  readonly order: OrderState;
  readonly payBy: Temporal.Instant;
  readonly answer: T;
}

/** What a payment step is given once the order is stored and its stock is held. */
export interface ChargeRequest {
  readonly order: OrderState;
  /** Where Stripe sends the buyer back after a bank check (3D Secure) done as a redirect. */
  readonly returnUrl: string;
  readonly payBy: Temporal.Instant;
}

/** What a payment step answers: how to link the provider's object to the order, and the answer. */
export interface Charged<T> {
  readonly link: (order: OrderState) => OrderState;
  /** Whether the order already carries this provider object (a webhook got there first). */
  readonly isLinked: (order: OrderState) => boolean;
  /** Further writes of the unit that links, once the linked order is saved. */
  readonly linked?: (saved: OrderState) => Promise<void>;
  readonly answer: T;
}

/** The shape of a postcode a cart may state (the zone lookup does the real check). */
const POSTCODE_SHAPE = /^[0-9A-Za-z -]{3,10}$/;

/** What checkout priced, before anything is reserved: the plan with delivery and its prices. */
export interface PricedCheckout {
  readonly plan: Plan;
  readonly prices: PricedOrder;
  /** What became of the typed code; null without one. */
  readonly code: CodeAnswer | null;
  /** The delivery zone of the address (or of a cart's Deliver-to postcode); null for none. */
  readonly zone: string | null;
  /** Every seller delivers by pickup (a cart with no address never says so): no delivery to pay. */
  readonly allPickup: boolean;
  /** The sellers the buyer collects from (pickup): no delivery of theirs to make free. */
  readonly pickupSellers: ReadonlySet<Id<'Seller'>>;
  /** What the buyer could pay with store credit; null when the step did not ask or none can be used. */
  readonly credit: CheckoutCredit | null;
  /** Whether they may spend it now; null without credit to spend. */
  readonly creditSpend: CreditSpendCheck | null;
}

/** The answer of a step that only wanted the prices (the checkout summary): nothing goes on. */
export const PRICED_ONLY = 'priced-only' as const;
export type PricedOnly = typeof PRICED_ONLY;

/**
 * The part of checkout that differs between its callers: the card payment on our own page
 * (`pay-by-card`) and the checkout summary, which only prices. Everything before it (address,
 * cart, prices, delivery, tax, stock) is shared, so the order is always priced on the server and
 * never takes a price from the client.
 */
export interface PaymentStep<T> {
  /**
   * After the total is known, before anything is reserved: a refusal here costs nothing. The
   * checkout summary (BUG-054) answers {@link PRICED_ONLY}: it keeps the prices and stops here.
   */
  precheck(total: Money, priced: PricedCheckout): Promise<StartCheckoutFailure | PricedOnly | null>;
  /**
   * True: a code that gives nothing (or that may not be tried now) does not stop the checkout; it
   * is priced without the code and {@link PricedCheckout.code} says why. Only a step that answers
   * {@link PRICED_ONLY} may set it: Pay never places an order at another price than the buyer
   * asked for without telling them first.
   */
  readonly keepsRefusedCode?: boolean;
  /** True: the prices also say which gifts the buyer has, or could have. Pay does not need them. */
  readonly giftHints?: boolean;
  /**
   * True: price the goods only, for the cart (BUG-054 part 2). No address is read, nothing is
   * asked of a fleet, every seller counts as a pickup (no delivery to price or discount), and
   * the checks that guard a payment (a payment in flight, a repeat of a paid cart) are left to
   * Pay. Only a step that answers {@link PRICED_ONLY} may set it, so Pay can never run on it.
   */
  readonly goodsOnly?: boolean;
  /**
   * Store credit: `show` reads what the buyer could use; `spend` also pays with it. A step that spends
   * must refuse in {@link precheck} a credit that is not exactly the one the buyer saw.
   */
  readonly credit?: 'show' | 'spend';
  /** After the order is stored and its stock is held. */
  charge(request: ChargeRequest): Promise<Result<Charged<T>, StartCheckoutFailure>>;
  /** The link could not be stored: stop whatever {@link charge} opened. Best effort. */
  undo(charged: Charged<T>): Promise<void>;
}

/**
 * The shared checkout: in order, the address, the cart, the plan and prices, the stock hold, the
 * stored order, then the payment step's charge and the link of its object to the order.
 */
export async function placeOrder<T>(
  deps: OrderingDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  input: StartCheckoutInput,
  step: PaymentStep<T>,
): Promise<Result<PlacedOrder<T>, StartCheckoutFailure>> {
  const notes = parseSellerNotes(input?.sellerNotes);
  if (!notes.ok) {
    return err({ code: 'validation.failed', fields: [{ path: notes.path, code: notes.code }] });
  }
  const choices = parseDeliveryChoices(input?.deliveryMethods, deps.clock.now());
  if (!choices.ok) return err({ code: 'validation.failed', fields: choices.fields });
  const code = parseDiscountCode(input?.code);
  if (!code.ok)
    return err({ code: 'validation.failed', fields: [{ path: 'code', code: 'format' }] });
  // A card payment of this customer that may still be running, or that holds the money, stops a
  // new one (BUG-041): the browser may have given up waiting while the server was still paying.
  // An order that cannot be read refuses the attempt (fail closed).
  const goodsOnly = step.goodsOnly === true;
  const inFlight = goodsOnly
    ? ok<readonly OrderState[]>([])
    : await deps.unitOfWork.run<readonly OrderState[], never>(
        context.market,
        async () => ok(await deps.orders.findPending(context.market, accountId)),
        { readOnly: true },
      );
  if (!inFlight.ok) return err({ code: 'ordering.check-unavailable' });
  const running = cardPaymentInFlight(inFlight.value, deps.clock.now());
  if (running !== null) {
    return err({
      code: 'ordering.payment-in-progress',
      retryAfterSeconds:
        running.paymentState === 'authorised'
          ? AUTHORISED_RETRY_SECONDS
          : secondsUntilSettled(running, deps.clock.now()),
    });
  }
  // A card payment linked to its order may hold the money before Stripe's signed event reaches
  // the order (BUG-046: the second tab was charged a declined card, then throttled, each answer
  // saying "nothing was charged", while the first tab's card was held). Stripe is asked; one that
  // holds, is taking or took the money stops this attempt before anything is reserved or charged.
  // One Stripe cannot tell about stops it too (fail closed: it may hold money).
  if (await linkedPaymentMayHoldMoney(deps, inFlight.value)) {
    return err({
      code: 'ordering.payment-in-progress',
      retryAfterSeconds: AUTHORISED_RETRY_SECONDS,
    });
  }
  const address = goodsOnly ? null : await readShipTo(deps, context, input?.addressId);
  if (address !== null && !address.ok) return address;
  const read = await deps.cart.checkoutLines(context);
  if (!read.ok) {
    if (read.error.code === 'cart.not-ready') {
      return err({ code: 'ordering.cart-not-ready', sellers: read.error.details.sellers });
    }
    return err(
      read.error.code === 'access.denied'
        ? { code: 'access.denied' }
        : { code: 'ordering.check-unavailable' },
    );
  }
  // The same cart as a paid order (FE-20261128-checkout-idempotency-key): nothing is reserved or
  // charged again. An order that cannot be read refuses the attempt (fail closed).
  const repeat = goodsOnly
    ? ok<null>(null)
    : await paidRepeatOf(deps, context, accountId, read.value);
  if (!repeat.ok) return repeat;
  if (repeat.value !== null) {
    return err({ code: 'ordering.already-ordered', orderId: repeat.value.id });
  }
  // An order that claimed one of these units is half paid (for example disputed at the bank). Until it
  // is settled no other payment for the unit is taken, so none is held on the card either.
  if (!goodsOnly) {
    const claimed = await deps.unitOfWork.run<boolean, never>(
      context.market,
      async () => ok(await deps.orders.hasClaimedUnit(context.market, accountId, read.value)),
      { readOnly: true },
    );
    if (!claimed.ok) return err({ code: 'ordering.check-unavailable' });
    if (claimed.value) {
      return err({
        code: 'ordering.payment-in-progress',
        retryAfterSeconds: AUTHORISED_RETRY_SECONDS,
      });
    }
  }
  const planned = planOrder(read.value, { maxLines: deps.policy.maxLines() });
  if (!planned.ok) return err(planned.error);
  // The buyer's method per seller (a choice for a seller not in the cart is dropped), checked
  // against the delivery-method policy before anything is reserved.
  const choiceOf = (sellerId: Id<'Seller'>): DeliveryChoice =>
    goodsOnly
      ? { method: 'pickup', window: null }
      : (choices.choices.get(sellerId) ?? { method: DEFAULT_DELIVERY_METHOD, window: null });
  const refused: Id<'Seller'>[] = [];
  // The preparation minutes the Market gives each seller, frozen on its seller order.
  const prepMinutes = new Map<Id<'Seller'>, number | null>();
  // The seller's acceptance step limits the choice too (owner decisions of 30 Nov 2026): no fast
  // method outside the seller's business hours, no scheduled window that opens before the seller's
  // acceptance time would end. Unreadable settings refuse the checkout (no guess).
  const acceptanceRules = goodsOnly ? null : await deps.policy.acceptanceRules(context);
  if (!goodsOnly && acceptanceRules === null) return err({ code: 'ordering.check-unavailable' });
  // With the Market's switch on, each store's own hours and status decide instead (ADR-0064), one
  // read for the whole cart. The moment they are judged at is this one: a pause or a closing that
  // begins before the payment arrives does not undo the order (decision 4).
  const storeHours =
    acceptanceRules?.storeHoursEnabled === true
      ? await readCartStoreHours(
          deps,
          context,
          acceptanceRules,
          planned.plan.sellers.map((seller) => seller.sellerId),
        )
      : undefined;
  if (storeHours === null) return err({ code: 'ordering.check-unavailable' });
  const checkedAt = deps.clock.now();
  for (const { sellerId } of goodsOnly ? [] : planned.plan.sellers) {
    const choice = choiceOf(sellerId);
    if (!(await deps.deliveryMethods.allows(context, sellerId, choice.method, choice.window))) {
      refused.push(sellerId);
      continue;
    }
    if (storeHours !== undefined) {
      if (!storeTakes(storeHours, sellerId, choice, checkedAt)) {
        refused.push(sellerId);
        continue;
      }
    } else if (acceptanceRules !== null && acceptanceRules.enabled && choice.method !== 'pickup') {
      const zone = await sellerZoneOf(deps, context, sellerId);
      if (zone === null || acceptanceRefusalOf(acceptanceRules, choice, checkedAt, zone) !== null) {
        refused.push(sellerId);
        continue;
      }
    }
    const minutes = await deps.deliveryMethods.readyPrepMinutes(
      context,
      sellerId,
      choice.method,
      choice.window,
    );
    prepMinutes.set(
      sellerId,
      storeHours === undefined
        ? minutes
        : prepMinutesOf(storeHours, sellerId, choice.method, minutes, checkedAt),
    );
  }
  if (refused.length > 0) {
    return err({ code: 'ordering.delivery-method-unavailable', methodSellerIds: refused });
  }
  // In-person pickup (owner decision): offered by every seller with an approved pickup address,
  // free of any delivery fee. A failed read refuses the checkout; it is never "no address".
  const pickupSellers = planned.plan.sellers
    .map((seller) => seller.sellerId)
    .filter((sellerId) => choiceOf(sellerId).method === 'pickup');
  if (pickupSellers.length > 0 && !goodsOnly) {
    const available = await deps.shipping.pickupAvailability(context, pickupSellers);
    if (!available.ok) {
      return err(
        available.error.code === 'access.denied'
          ? { code: 'access.denied' }
          : { code: 'ordering.check-unavailable' },
      );
    }
    const without = pickupSellers.filter((sellerId) => !available.value.has(sellerId));
    if (without.length > 0) {
      return err({ code: 'ordering.pickup-unavailable', methodSellerIds: without });
    }
  }
  // The delivery price of each seller order is the fleet's live quote plus the Market's margin,
  // asked and stored by shipping (never a price the client sends), for the sellers that deliver;
  // a pickup is free. Only the postcode, suburb and region of the saved address go to a fleet.
  const dropoff =
    address === null || !address.ok
      ? null
      : {
          postcode: address.value.postcode,
          locality: address.value.suburb,
          region: address.value.region,
        };
  // A pickup needs no courier, so nothing is read for it.
  const delivering =
    dropoff === null
      ? []
      : planned.plan.sellers.filter((seller) => choiceOf(seller.sellerId).method !== 'pickup');
  const goods =
    delivering.length === 0
      ? new Map<Id<'Seller'>, readonly DeliveryGoods[]>()
      : await goodsOfSellers(deps, context, delivering);
  // Unreadable goods are never priced as ordinary ones: chilled food would get a warm van.
  if (goods === null) return err({ code: 'ordering.check-unavailable' });
  const charges = new Map<Id<'Seller'>, QuotedDelivery>();
  const changed: {
    sellerId: Id<'Seller'>;
    quoteId: string;
    total: Money;
    validUntil: string;
  }[] = [];
  const noFleet: Id<'Seller'>[] = [];
  const unknownQuote: string[] = [];
  for (const seller of planned.plan.sellers) {
    const choice = choiceOf(seller.sellerId);
    if (choice.method === 'pickup' || dropoff === null) continue;
    const charged = await deps.shipping.chargeDelivery(context, {
      seller: {
        sellerId: seller.sellerId,
        itemCount: seller.lines.reduce((count, line) => count + line.quantity, 0),
        declaredValueMinor: Number(seller.subtotal),
        goods: goods.get(seller.sellerId)!,
      },
      method: choice.method,
      quoteId: choice.quoteId ?? null,
      dropoff,
    });
    if (charged.ok) {
      charges.set(seller.sellerId, charged.value);
      continue;
    }
    switch (charged.error.code) {
      case 'access.denied':
        return err({ code: 'access.denied' });
      case 'shipping.quote-changed':
        changed.push({
          sellerId: seller.sellerId,
          quoteId: charged.error.quote.quoteId,
          total: charged.error.quote.total,
          validUntil: charged.error.quote.validUntil.toString(),
        });
        break;
      case 'shipping.quote-unavailable':
        noFleet.push(seller.sellerId);
        break;
      case 'shipping.quote-not-found':
        unknownQuote.push(`deliveryMethods.${seller.sellerId}.quoteId`);
        break;
      default:
        return err({ code: 'ordering.check-unavailable' });
    }
  }
  if (unknownQuote.length > 0) {
    return err({
      code: 'validation.failed',
      fields: unknownQuote.map((path) => ({ path, code: 'unknown' })),
    });
  }
  if (noFleet.length > 0) {
    return err({ code: 'ordering.delivery-method-unavailable', methodSellerIds: noFleet });
  }
  if (changed.length > 0) return err({ code: 'ordering.delivery-quote-changed', quotes: changed });
  const fees = new Map<Id<'Seller'>, Money>(
    planned.plan.sellers.map((seller) => [
      seller.sellerId,
      charges.get(seller.sellerId)?.total ?? money(0n, planned.plan.currency),
    ]),
  );
  const priced = addShipping(planned.plan, fees);
  if (!priced.ok) {
    // A quote in another currency than the cart's: shipping and the cart disagree on the Market.
    return err({ code: 'ordering.check-unavailable' });
  }
  const plan = priced.plan;
  // A note to a seller that is no longer in the cart is dropped: the cart may have changed since
  // the page was drawn, and the note has nobody to go to.
  const sellerNotes = Object.fromEntries(
    plan.sellers.flatMap(({ sellerId }) => {
      const note = notes.notes.get(sellerId);
      return note === undefined ? [] : [[sellerId, note] as const];
    }),
  );
  // The address and the notes are sealed under the account's key before anything is reserved.
  const shipToSealed =
    address === null || !address.ok
      ? null
      : await deps.shipTo.seal(context.market, accountId, {
          ...address.value,
          ...(Object.keys(sellerNotes).length > 0 ? { sellerNotes } : {}),
        });
  // The account was erased between the read and the seal: its address is gone.
  if (shipToSealed !== null && !shipToSealed.ok) return err({ code: 'ordering.address-not-found' });
  // The buyer's exclusive seller (customers phase 4b), asked once. Any failure means none: the
  // standard rate (fail closed on the platform's side, never a lower rate by mistake).
  const exclusive: ExclusiveBuyer | null = await deps.customers.ownExclusiveSeller(context).then(
    (read) => (read.ok ? read.value : null),
    () => null,
  );
  // The commission rate of each line is frozen on it now (COM-04), with the difference of its product's
  // category in it (ADR-0077); no rate, no order.
  // The exclusive seller's lines get the Market's lower rate while its window is open.
  const rates = await deps.commission.commissionRates(
    context,
    plan.sellers.map(({ sellerId, lines }) => ({
      sellerId,
      offerIds: lines.map(({ offerId }) => offerId),
    })),
    exclusive,
  );
  if (!rates.ok) {
    return err(
      rates.error.code === 'access.denied'
        ? { code: 'access.denied' }
        : { code: 'ordering.check-unavailable' },
    );
  }
  const rateOf = (sellerId: Id<'Seller'>, offerId: Id<'Offer'>) =>
    rates.value.get(sellerId)?.offers.get(offerId);
  const everyLineHasRate = plan.sellers.every(({ sellerId, lines }) =>
    lines.every(({ offerId }) => rateOf(sellerId, offerId) !== undefined),
  );
  if (!everyLineHasRate) return err({ code: 'ordering.check-unavailable' });

  // The tax of each line is frozen on it now (ADR-0039 decision 4); no tax answer, no order.
  const planLines = plan.sellers.flatMap((seller) => seller.lines);
  let categories: ReadonlyMap<Id<'Offer'>, string>;
  let products: ReadonlyMap<Id<'Offer'>, Id<'Product'>>;
  try {
    const offerIds = planLines.map((line) => line.offerId);
    categories = await deps.taxCategories.categoriesOf(context, offerIds);
    // Promotions target products: each line's product goes into the quote (package T2).
    products = await deps.products.productsOf(context, offerIds);
  } catch {
    return err({ code: 'ordering.check-unavailable' });
  }
  // A bought Offer has a published product, so its category is known; one that is not is a
  // failed check, never a silent default rate.
  if (planLines.some((line) => !categories.has(line.offerId) || !products.has(line.offerId))) {
    return err({ code: 'ordering.check-unavailable' });
  }
  // Whether this is the customer's first order comes from ordering's own paid orders only.
  const history = await deps.unitOfWork.run<boolean, never>(
    context.market,
    async () => ok(await deps.orders.hasPaidOrder(context.market, accountId)),
    { readOnly: true },
  );
  if (!history.ok) return err({ code: 'ordering.check-unavailable' });
  const pricing: PricingInput = {
    accountId,
    plan,
    rates: rates.value,
    categories,
    products,
    methodOf: (sellerId) => choiceOf(sellerId).method,
    // Goods only: no address, so no delivery zone (a promotion limited to a zone gives nothing).
    zone:
      address === null || !address.ok
        ? null
        : await deps.policy.deliveryZone(context.market, address.value.postcode),
    code: code.code,
    isFirstOrder: !history.value,
    giftHints: step.giftHints === true,
  };
  // The discounts, then the tax and the totals (package T2).
  const keepsRefusedCode = step.keepsRefusedCode === true;
  const tried = await priceWithCode(
    deps,
    context,
    pricing,
    input?.clientOrigin ?? null,
    keepsRefusedCode,
  );
  if (!tried.ok) return tried;
  const { prices, code: codeAnswer } = tried.value;
  // A code that gives nothing is refused before anything is reserved: the buyer typed it to pay
  // less, so the order is never placed at the full price without telling them.
  if (codeAnswer?.status === 'refused' && !keepsRefusedCode) {
    return err(
      codeAnswer.reason === 'too-many-attempts'
        ? { code: 'request.throttled', retryAfterSeconds: codeAnswer.retryAfterSeconds }
        : {
            code: 'ordering.discount-code-not-applied',
            reason: codeAnswer.reason,
            remaining: codeAnswer.remaining,
          },
    );
  }
  const { discounts, lineTax, shippingTax, shippingInclusive, sellerTotals, total } = prices;
  const lineDiscount = (line: { offerId: Id<'Offer'>; variantId: Id<'Variant'> }) =>
    discounts.lines.get(lineKeyOf(line)) ?? NO_DISCOUNT;
  const shippingDiscount = (sellerId: Id<'Seller'>): bigint =>
    discounts.shipping.get(sellerId) ?? 0n;
  // An order the discounts make free has nothing to charge, and a card payment needs an amount:
  // it is refused before anything is reserved or redeemed (orders at no cost are not built).
  if (total <= 0n) return err({ code: 'ordering.check-unavailable' });
  // What the buyer could pay with store credit. A summary without it is still right; a payment that
  // asked for it stops.
  const sellerIds = plan.sellers.map((seller) => seller.sellerId);
  const asked =
    step.credit === undefined || goodsOnly
      ? null
      : await readCheckoutCredit(deps, context, money(total, plan.currency), sellerIds);
  if (asked === 'unreadable' && step.credit === 'spend') {
    return err({ code: 'ordering.check-unavailable' });
  }
  const readable = asked === 'unreadable' ? null : asked;
  // Whether they may spend it now (marketing 3.1e). An answer that is missing refuses the credit.
  const allowance =
    readable === null || readable.usable.amount === 0n
      ? null
      : await checkCreditSpend(deps, context, accountId, readable.usable);
  if (allowance === 'unavailable' && step.credit === 'spend') {
    return err({ code: 'ordering.payment-unavailable' });
  }
  const credit = allowance === 'unavailable' ? null : readable;
  const creditSpend = allowance === 'unavailable' ? null : allowance;
  // The payment step may refuse now (the total moved, the card is not accepted): nothing is
  // reserved yet, so a refusal here costs nothing.
  const postcode = typeof input?.postcode === 'string' ? input.postcode : '';
  const turnedDown = await step.precheck(money(total, plan.currency), {
    plan,
    prices,
    code: codeAnswer,
    zone: !goodsOnly
      ? pricing.zone
      : POSTCODE_SHAPE.test(postcode)
        ? await deps.policy.deliveryZone(context.market, postcode)
        : null,
    allPickup:
      !goodsOnly && plan.sellers.every((seller) => choiceOf(seller.sellerId).method === 'pickup'),
    pickupSellers: new Set(
      goodsOnly
        ? []
        : plan.sellers
            .filter((seller) => choiceOf(seller.sellerId).method === 'pickup')
            .map((seller) => seller.sellerId),
    ),
    credit,
    creditSpend,
  });
  // The summary's step holds the prices itself; it never reads this answer.
  if (turnedDown === PRICED_ONLY) return err({ code: 'ordering.check-unavailable' });
  if (turnedDown !== null) return err(turnedDown);
  // Only a step that stopped at the prices may skip the address; a paying step never does.
  if (shipToSealed === null) return err({ code: 'ordering.check-unavailable' });

  const spent = money(step.credit === 'spend' ? (credit?.usable.amount ?? 0n) : 0n, plan.currency);
  if (spent.amount > 0n && creditSpend?.code !== 'allowed') return err(creditRefusal(creditSpend));
  const creditParts = splitCredit(
    spent,
    plan.sellers.map((seller) => sellerTotals.get(seller.sellerId)!),
  );

  const orderId = deps.ids.next<'Order'>();
  const returnUrl = deps.policy.returnUrl(context.market, orderId);
  if (returnUrl === null) return err({ code: 'ordering.payment-unavailable' });
  // Before the goods are held: a limit that cannot be read opens no order.
  const windowMinutes = await deps.policy.paymentWindowMinutes(context);
  if (windowMinutes === null) return err({ code: 'ordering.check-unavailable' });

  const reserved = await reserveWithRetry(
    deps,
    context,
    orderId,
    plan.sellers.flatMap((seller) =>
      seller.lines.map(({ offerId, variantId, quantity }) => ({ offerId, variantId, quantity })),
    ),
    typeof input?.clientOrigin === 'string' ? input.clientOrigin : null,
  );
  if (!reserved.ok) {
    const failure = reserved.error;
    switch (failure.code) {
      case 'inventory.insufficient':
        return err({ code: 'ordering.stock-insufficient', lines: failure.details.lines });
      case 'request.throttled':
        return err(failure);
      case 'access.unavailable':
        return err(failure);
      case 'conflict.retry':
        return err(failure);
      case 'access.denied':
        return err(failure);
      default:
        // Validation, batch size: the plan already respects them, so this is a fault.
        return err({ code: 'ordering.check-unavailable' });
    }
  }
  const reservation = reserved.value;
  const reservationLine = new Map(
    reservation.lines.map((line) => [`${line.offerId}/${line.variantId}`, line.reservationLineId]),
  );

  const now = deps.clock.now();
  // Another general commission rate or category difference started while the buyer was checking out: the lines would carry
  // the rate that ended. Nothing is charged yet, so the check fails and the buyer tries again.
  const rateEnded = [...rates.value.values()].some(
    ({ validUntil }) =>
      validUntil !== undefined && now.epochMilliseconds >= validUntil.epochMilliseconds,
  );
  if (rateEnded) {
    await deps.inventory.releaseOwnReservation(context, {
      reservationId: reservation.reservationId,
    });
    return err({ code: 'ordering.check-unavailable' });
  }
  const payBy = now.add({ minutes: windowMinutes });
  const sellerOrders = plan.sellers.map((seller) => ({
    id: deps.ids.next<'SellerOrder'>(),
    seller,
  }));
  const lines: OrderLine[] = [];
  for (const { id: sellerOrderId, seller } of sellerOrders) {
    for (const line of seller.lines) {
      const rate = rateOf(seller.sellerId, line.offerId);
      const reservationLineId = reservationLine.get(lineKeyOf(line));
      const tax = lineTax.get(lineKeyOf(line))!;
      const discount = lineDiscount(line);
      if (reservationLineId === undefined || rate === undefined) {
        await deps.inventory.releaseOwnReservation(context, {
          reservationId: reservation.reservationId,
        });
        return err({ code: 'ordering.check-unavailable' });
      }
      lines.push({
        id: deps.ids.next<'OrderLine'>(),
        sellerOrderId,
        offerId: line.offerId,
        variantId: line.variantId,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        lineAmount: line.unitPrice.amount * BigInt(line.quantity),
        discountAmount: discount.amount,
        discountSellerShare: discount.sellerShare,
        discountPlatformShare: discount.platformShare,
        taxInclusive: line.taxInclusive,
        reservationLineId,
        commissionRateBps: rate.rateBps,
        commissionRateReason: rate.reason,
        commissionStandardRateBps: rate.reason === 'exclusive' ? rate.standardRateBps : null,
        commissionCategoryDifferenceBps: rate.categoryDifferenceBps,
        exclusiveSeller: exclusive !== null && exclusive.sellerId === seller.sellerId,
        taxRateBps: tax.rateBps,
        taxAmount: tax.tax,
        taxCategoryCode: categories.get(line.offerId)!,
      });
    }
  }
  const draft: OrderState = {
    id: orderId,
    reference: deps.references.next(),
    marketId: context.market.marketId,
    accountId,
    status: 'pending-payment',
    cancelReason: null,
    paymentState: 'none',
    total: money(total, plan.currency),
    ...(spent.amount === 0n ? {} : { credit: spent.amount }),
    reservationId: reservation.reservationId,
    stripeIdempotencyKey: `checkout-${orderId}`,
    stripePaymentIntentId: null,
    paymentExpiresAt: payBy,
    createdAt: now,
    confirmedAt: null,
    cancelledAt: null,
    version: 1,
    taxStrategyId: prices.taxStrategyId,
    platformRegistered: prices.ownRegistration.registered,
    platformRegistrationPeriodId: prices.ownRegistration.periodId,
    ...(prices.platformDiscountTax === null
      ? {}
      : { platformDiscountTax: prices.platformDiscountTax }),
    ...(prices.commissionTax === null ? {} : { commissionTax: prices.commissionTax }),
    shipToSealed: shipToSealed.value,
    // The plan lists the sellers in id order: that order gives each part its position.
    sellerOrders: sellerOrders.map(({ id, seller }, index) => ({
      id,
      sellerId: seller.sellerId,
      position: index + 1,
      subtotal: seller.subtotal,
      shipping: seller.shipping,
      discount: seller.lines.reduce((sum, line) => sum + lineDiscount(line).amount, 0n),
      shippingDiscount: shippingDiscount(seller.sellerId),
      freeDeliveryReason: discounts.shippingReasons.get(seller.sellerId) ?? null,
      shippingTaxRateBps: shippingTax.get(seller.sellerId)!.rateBps,
      shippingTax: shippingTax.get(seller.sellerId)!.tax,
      shippingTaxInclusive: shippingInclusive.get(seller.sellerId)!,
      sellerRegistered: prices.registrations.get(seller.sellerId)!.registered,
      registrationPeriodId: prices.registrations.get(seller.sellerId)!.periodId,
      total: sellerTotals.get(seller.sellerId)!,
      ...(creditParts[index] === 0n ? {} : { credit: creditParts[index]! }),
      fulfilment: 'to-ship' as const,
      carrier: null,
      trackingRef: null,
      shippedAt: null,
      deliveredAt: null,
      inventoryRecordedAt: null,
      cancelledAt: null,
      ledgerState: 'pending' as const,
      deliveryMethod: choiceOf(seller.sellerId).method,
      deliveryWindow: choiceOf(seller.sellerId).window,
      readyAt: null,
      readyPrepMinutes: prepMinutes.get(seller.sellerId) ?? null,
      acceptedAt: null,
      acceptBy: null,
      acceptTargetAt: null,
      readyDeadlineAt: null,
      collectDeadlineAt: null,
      cancelKind: null,
      rejectReason: null,
      deliveryAttention: null,
      deliveryQuote: chargedQuoteOf(charges.get(seller.sellerId)),
      // Decided when the payment is confirmed.
      buyerFirst: null,
    })),
    lines,
  };

  // The order, with its idempotency key, is stored before the provider is called.
  // A reference already taken (about one chance in 10^12 per order at launch volumes) is drawn
  // again in the same unit; a source that keeps answering taken codes is a fault, not a retry.
  let placed = draft;
  const stored = await deps.unitOfWork.run<true, StartCheckoutFailure>(context.market, async () => {
    for (let attempt = 0; attempt < REFERENCE_ATTEMPTS; attempt += 1) {
      if ((await deps.orders.insert(context.market, placed)) === 'inserted') {
        return ok(true as const);
      }
      placed = { ...placed, reference: deps.references.next() };
    }
    return err({ code: 'ordering.check-unavailable' });
  });
  if (!stored.ok) {
    await deps.inventory.releaseOwnReservation(context, {
      reservationId: reservation.reservationId,
    });
    return stored;
  }
  const order = placed;

  // Two checkouts of the customer at the same moment (two tabs, a double tap) can both pass the
  // check above before either order is stored. Now that this one is stored (committed), any other
  // order still being paid stops this one before anything is charged (BUG-041). Whichever stores
  // second sees the first; if both see each other, both stop and nothing is charged.
  const rivals = await deps.unitOfWork.run<readonly OrderState[], never>(
    context.market,
    async () => ok(await deps.orders.findPending(context.market, accountId)),
    { readOnly: true },
  );
  const earlier = rivals.ok
    ? cardPaymentInFlight(
        rivals.value.filter((other) => other.id !== orderId),
        deps.clock.now(),
      )
    : null;
  if (!rivals.ok || earlier !== null) {
    await abandon(deps, context, order, 'superseded');
    await deps.inventory.releaseOwnReservation(context, {
      reservationId: reservation.reservationId,
    });
    if (!rivals.ok) return err({ code: 'ordering.check-unavailable' });
    return err({
      code: 'ordering.payment-in-progress',
      retryAfterSeconds: secondsUntilSettled(earlier!, deps.clock.now()),
    });
  }
  // The first checks ran before this order was stored; an earlier payment of the same cart may
  // have been confirmed since, or its card held, when its signed event landed in between (a
  // refresh and Pay again while the first payment finished). Asked again now that this order is
  // stored, so whichever of the two stores second sees the first one (FE-20261128).
  const others = rivals.value.filter((other) => other.id !== orderId);
  const repeatNow = await paidRepeatOf(deps, context, accountId, read.value);
  const holdsNow =
    !repeatNow.ok || repeatNow.value !== null
      ? false
      : await linkedPaymentMayHoldMoney(deps, others);
  if (!repeatNow.ok || repeatNow.value !== null || holdsNow) {
    await abandon(deps, context, order, 'superseded');
    await deps.inventory.releaseOwnReservation(context, {
      reservationId: reservation.reservationId,
    });
    if (!repeatNow.ok) return repeatNow;
    return repeatNow.value !== null
      ? err({ code: 'ordering.already-ordered', orderId: repeatNow.value.id })
      : err({ code: 'ordering.payment-in-progress', retryAfterSeconds: AUTHORISED_RETRY_SECONDS });
  }
  // Two orders of different carts can both pass the 24 hour limit above before either is stored. This
  // one is stored now and counts itself, so whichever of the two stores second sees the other one; if
  // both do, both ask for the code and nothing is held or charged.
  if (spent.amount > 0n) {
    const recheck = await checkCreditSpend(deps, context, accountId, money(0n, plan.currency));
    if (recheck === 'unavailable' || recheck.code !== 'allowed') {
      await abandon(deps, context, order, 'superseded');
      await deps.inventory.releaseOwnReservation(context, {
        reservationId: reservation.reservationId,
      });
      return err(
        recheck === 'unavailable'
          ? { code: 'ordering.payment-unavailable' }
          : creditRefusal(recheck),
      );
    }
  }

  // The order's discounts are reserved before anything is charged (package T2): promotions prices
  // the cart again under its locks and reserves exactly what the stored order holds, or refuses.
  // A refusal cancels the order (its event releases whatever was held) and frees the stock; the
  // buyer is told the new total and nothing is charged.
  if (hasDiscounts(discounts.summary)) {
    const redeemed = await redeemWithRetry(deps, context, {
      orderId,
      customerAccountId: accountId,
      request: discounts.request,
      expected: discounts.summary,
    });
    if (!redeemed.ok) {
      await abandon(deps, context, order, 'discount-changed');
      await deps.inventory.releaseOwnReservation(context, {
        reservationId: reservation.reservationId,
      });
      switch (redeemed.error.code) {
        case 'promotions.quote-changed':
        case 'promotions.redemption-released': {
          // The quote promotions answered used the old commission: price everything again.
          const again = await priceOrder(deps, context, pricing);
          if (!again.ok) return again;
          return err({
            code: 'ordering.price-changed',
            total: money(again.value.total, plan.currency),
          });
        }
        case 'conflict.retry':
          return err({ code: 'conflict.retry' });
        case 'access.denied':
          return err({ code: 'access.denied' });
        default:
          return err({ code: 'ordering.check-unavailable' });
      }
    }
  }

  await holdCommissionRewards(deps, context, order, discounts.rewards);

  // The credit is held last before the card: from here only the card can still say no.
  if (spent.amount > 0n) {
    const hold = await holdCheckoutCredit(deps, context, order, credit?.withoutPromo !== false);
    if (hold !== 'held') {
      await abandon(deps, context, order, 'payment-failed');
      await deps.inventory.releaseOwnReservation(context, {
        reservationId: reservation.reservationId,
      });
      if (hold === 'unknown') return err({ code: 'ordering.payment-unavailable' });
      const again = await readCheckoutCredit(deps, context, order.total, sellerIds);
      return err({
        code: 'ordering.credit-changed',
        credit: again === 'unreadable' ? null : again,
      });
    }
  }

  const charged = await step.charge({ order, returnUrl, payBy });
  if (!charged.ok) {
    if (await abandon(deps, context, order, 'provider-failed')) {
      await releaseCheckoutCredit(deps, context, order);
    }
    await deps.inventory.releaseOwnReservation(context, {
      reservationId: reservation.reservationId,
    });
    return charged;
  }

  let alreadyCancelled = false;
  const linked = await deps.unitOfWork.run<OrderState, StartCheckoutFailure>(
    context.market,
    async () => {
      // A signed webhook can land between this read and the save (the card was authorised and
      // the order confirmed already). A stale save then reads the order again: if it already
      // carries this payment, the link is done and the payment must not be undone.
      for (let attempt = 0; attempt < LINK_ATTEMPTS; attempt += 1) {
        const fresh = await deps.orders.findById(context.market, orderId);
        if (fresh === null) return err({ code: 'ordering.payment-unavailable' } as const);
        if (charged.value.isLinked(fresh)) {
          // The webhook confirmed and then cancelled the order (stock gone, capture refused):
          // it already voided the payment and released the stock. The buyer is told it failed.
          if (fresh.status === 'cancelled') {
            alreadyCancelled = true;
            return err({ code: 'ordering.payment-unavailable' } as const);
          }
          return ok(fresh);
        }
        // Another checkout of this customer superseded the order before the link: the payment
        // is undone (void, release) and the buyer is told it did not go through.
        if (fresh.status !== 'pending-payment') {
          return err({ code: 'ordering.payment-unavailable' } as const);
        }
        const next = charged.value.link(fresh);
        if ((await deps.orders.save(context.market, next)) === 'saved') {
          const saved = { ...next, version: next.version + 1 };
          await charged.value.linked?.(saved);
          return ok(saved);
        }
      }
      return err({ code: 'conflict.retry' } as const);
    },
  );
  if (!linked.ok && alreadyCancelled) return linked;
  if (!linked.ok) {
    await step.undo(charged.value);
    // The card was stopped as best effort only: the cancelled order's event releases its credit.
    await abandon(deps, context, order, 'provider-failed');
    await deps.inventory.releaseOwnReservation(context, {
      reservationId: reservation.reservationId,
    });
    return linked;
  }

  await supersedeOthers(deps, context, accountId, orderId);
  await deps.orderSources.record(context, {
    orderId,
    promotionIds: promotionIdsOf(discounts.summary),
    campaignLink: typeof input?.campaignLink === 'string' ? input.campaignLink : null,
  });
  return ok({ order: linked.value, payBy, answer: charged.value.answer });
}

/**
 * Holds the commission rewards the prices counted with. Never a reason to refuse the order: with
 * nothing held, or less, the seller's commission is simply higher, and the event of a cancelled order
 * or the sweep gives back what is held.
 */
async function holdCommissionRewards(
  deps: OrderingDependencies,
  context: CallContext,
  order: OrderState,
  quoted: ReadonlyMap<string, bigint>,
): Promise<void> {
  const expected = [...quoted.values()].reduce((sum, amount) => sum + amount, 0n);
  if (expected === 0n) return;
  const fields = { orderId: order.id, marketId: context.market.marketId };
  try {
    const held = await deps.commissionRewards.holdCommissionRewards(context, {
      orderId: order.id,
      sellerOrders: order.sellerOrders.map((sellerOrder) => ({
        sellerOrderId: sellerOrder.id,
        sellerId: sellerOrder.sellerId,
        lines: order.lines
          .filter((line) => line.sellerOrderId === sellerOrder.id)
          .map((line) => ({
            orderLineId: line.id,
            lineAmount: ledgerLineAmount(line),
            taxInclusive: line.taxInclusive,
            taxRateBps: line.taxRateBps,
            commissionRateBps: line.commissionRateBps!,
            quotedReward: quoted.get(lineKeyOf(line)) ?? 0n,
          })),
      })),
    });
    if (held.ok && held.value.heldMinor >= expected) return;
    logger.warn({
      msg: held.ok ? 'ordering.commission-rewards-short' : 'ordering.commission-rewards-not-held',
      ...fields,
      ...(held.ok ? {} : { code: held.error.code }),
    });
  } catch (error) {
    // The kind of error alone: a full lock queue is normal, anything else is a fault to look at.
    logger.warn({
      msg: 'ordering.commission-rewards-not-held',
      ...fields,
      error: error instanceof Error ? error.name : 'unknown',
    });
  }
}

/** Why the buyer's credit cannot be spent now. */
const creditRefusal = (check: CreditSpendCheck | null): StartCheckoutFailure =>
  check?.code === 'locked'
    ? { code: 'ordering.credit-locked', until: check.until }
    : { code: 'ordering.credit-confirmation-required' };

/** The promotions behind the discounts of an order, each once. */
function promotionIdsOf(summary: DiscountSummary): readonly Id<'Promotion'>[] {
  return [...new Set(summary.applied.map((one) => one.promotionId))].flatMap((raw) => {
    const id = parseId<'Promotion'>(raw);
    return id.ok ? [id.value] : [];
  });
}

/**
 * Saves an order just cancelled with its {@link OrderCancelled} event, in the caller's unit:
 * promotions releases what the order reserved (package T2). False when another unit saved the
 * order first (nothing is written then).
 */
async function saveCancelled(
  deps: OrderingDependencies,
  context: CallContext,
  cancelled: OrderState,
): Promise<boolean> {
  if ((await deps.orders.save(context.market, cancelled)) !== 'saved') return false;
  await deps.outbox.append(context, [
    orderCancelledEvent({ id: cancelled.id, version: cancelled.version + 1 }, deps.clock.now()),
  ]);
  return true;
}

/** What Stripe says of a PaymentIntent whose order a new checkout may supersede. */
const HOLDS_NOTHING: ReadonlySet<PaymentIntentState> = new Set(['unpaid', 'cancelled', 'returned']);

/**
 * Whether a pending order of the customer has a PaymentIntent, not yet authorised on the order,
 * that Stripe says holds, is taking or took the money, or whose state Stripe cannot tell now
 * (BUG-046). One whose PaymentIntent never
 * reached the money (a bank step left, a 3D Secure check failed) is not one: the new checkout
 * supersedes it as before.
 */
async function linkedPaymentMayHoldMoney(
  deps: OrderingDependencies,
  pending: readonly OrderState[],
): Promise<boolean> {
  for (const intentId of unconfirmedCardIntents(pending)) {
    const state = await deps.gateway.paymentIntentState(intentId);
    if (!state.ok || !HOLDS_NOTHING.has(state.value)) return true;
  }
  return false;
}

/**
 * The customer's paid order this cart repeats, or null (FE-20261128-checkout-idempotency-key, see
 * {@link alreadyOrdered}). Only orders placed since the cart's oldest line can hold one of its
 * units. An order that cannot be read is `ordering.check-unavailable` (fail closed).
 */
async function paidRepeatOf(
  deps: OrderingDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  cart: readonly CartUnit[],
): Promise<Result<OrderState | null, { readonly code: 'ordering.check-unavailable' }>> {
  const since = oldestLineAddedAt(cart);
  if (since === null) return ok(null);
  try {
    const paid = await deps.unitOfWork.run<readonly OrderState[], never>(
      context.market,
      async () => ok(await deps.orders.findConfirmedSince(context.market, accountId, since)),
      { readOnly: true },
    );
    if (!paid.ok) return err({ code: 'ordering.check-unavailable' });
    return ok(alreadyOrdered(cart, paid.value));
  } catch {
    return err({ code: 'ordering.check-unavailable' });
  }
}

/**
 * What became of the code the buyer typed. A refusal carries one of promotions' closed reasons, or
 * `too-many-attempts` when the customer or their address tried too many wrong codes: nothing about
 * the code is said then.
 */
export type CodeAnswer =
  | { readonly status: 'applied' }
  | {
      readonly status: 'refused';
      readonly reason: CodeRefusalReason;
      /** `minimum-spend` only: what is still to add. */
      readonly remaining: Money | null;
    }
  | {
      readonly status: 'refused';
      readonly reason: 'too-many-attempts';
      readonly retryAfterSeconds: number;
    };

/**
 * Prices the checkout with the typed code. Whether a code applies is an answer about the code, so
 * each try is counted (promotions' {@link openCodeTry}, shared by the summaries and Pay) and only
 * a wrong guess stays counted. Over the limit the summary (`keepsRefusedCode`) is priced without the
 * code and Pay is refused before any price is asked. A counter that cannot be read refuses the
 * checkout (fail closed).
 */
async function priceWithCode(
  deps: OrderingDependencies,
  context: CallContext,
  pricing: PricingInput,
  origin: string | null,
  keepsRefusedCode: boolean,
): Promise<
  Result<{ readonly prices: PricedOrder; readonly code: CodeAnswer | null }, StartCheckoutFailure>
> {
  if (pricing.code === null) {
    const prices = await priceOrder(deps, context, pricing);
    return prices.ok ? ok({ prices: prices.value, code: null }) : prices;
  }
  let attempt: CodeTry;
  try {
    attempt = await openCodeTry(deps.attempts, {
      marketId: context.market.marketId,
      accountId: pricing.accountId,
      origin,
    });
  } catch {
    return err({ code: 'ordering.check-unavailable' });
  }
  if (attempt.kind === 'throttled') {
    const { retryAfterSeconds } = attempt;
    if (!keepsRefusedCode) return err({ code: 'request.throttled', retryAfterSeconds });
    const without = await priceOrder(deps, context, { ...pricing, code: null });
    if (!without.ok) return without;
    return ok({
      prices: without.value,
      code: { status: 'refused', reason: 'too-many-attempts', retryAfterSeconds },
    });
  }
  const prices = await priceOrder(deps, context, pricing);
  // A code that gave nothing takes nothing off, so these prices are the ones without it.
  const refusal =
    !prices.ok || prices.value.discounts.codeApplied
      ? null
      : (prices.value.discounts.codeRefusal ?? { reason: 'not-usable' as const, remaining: null });
  await attempt.settle(refusal?.reason === 'not-usable');
  if (!prices.ok) return prices;
  return ok({
    prices: prices.value,
    code:
      refusal === null
        ? { status: 'applied' }
        : {
            status: 'refused',
            reason: refusal.reason,
            remaining:
              refusal.remaining === null ? null : money(refusal.remaining, pricing.plan.currency),
          },
  });
}

/** Cancels the stored order after a failure that follows its insert; false when it was settled. */
async function abandon(
  deps: OrderingDependencies,
  context: CallContext,
  order: OrderState,
  reason: 'provider-failed' | 'payment-failed' | 'discount-changed' | 'superseded',
): Promise<boolean> {
  const done = await deps.unitOfWork.run<boolean, never>(context.market, async () => {
    const fresh = await deps.orders.findById(context.market, order.id);
    const cancelled = fresh === null ? null : cancelOrder(fresh, reason, 'none', deps.clock.now());
    return ok(cancelled !== null && (await saveCancelled(deps, context, cancelled)));
  });
  return done.ok && done.value;
}

/**
 * The customer's earlier unpaid orders can no longer be paid: their stock hold was replaced by
 * this checkout's, and a card payment linked to one is stopped. Best effort; a late payment of an
 * old order is voided when it arrives.
 */
async function supersedeOthers(
  deps: OrderingDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  keep: Id<'Order'>,
): Promise<void> {
  const pending = await deps.unitOfWork.run<readonly OrderState[], never>(
    context.market,
    async () => ok(await deps.orders.findPending(context.market, accountId)),
    { readOnly: true },
  );
  if (!pending.ok) return;
  for (const old of pending.value.filter((order) => order.id !== keep)) {
    const done = await deps.unitOfWork.run<boolean, never>(context.market, async () => {
      const fresh = await deps.orders.findById(context.market, old.id);
      const cancelled =
        fresh === null
          ? null
          : cancelOrder(fresh, 'superseded', fresh.paymentState, deps.clock.now());
      if (cancelled === null) return ok(false);
      return ok(await saveCancelled(deps, context, cancelled));
    });
    // A card payment of the old order is stopped too (the same key as a cancel, so a repeat is
    // one call to Stripe). Best effort: Stripe refuses a PaymentIntent that is already cancelled.
    if (done.ok && done.value && old.stripePaymentIntentId !== null) {
      await deps.gateway.voidAuthorisation(
        old.stripePaymentIntentId,
        `void-${old.stripePaymentIntentId}`,
      );
    }
  }
}
