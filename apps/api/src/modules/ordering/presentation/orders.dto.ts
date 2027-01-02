import { ApiProperty } from '@nestjs/swagger';
import type {
  AdminOrderListRow,
  AdminOrderListView,
  LabelledAdminOrderView,
  OrderPageView,
  OrderView,
  LabelledSellerOrderDetailView,
  SellerOrderListView,
  LabelledSellerOrderShipView,
  LabelledOrderView,
  LabelledOwnOrderView,
  LabelledSellerOrderView,
  OwnPickupAddressView,
  OwnPickupCodeView,
} from '../domain/order-views';
import { CANCEL_KINDS, REJECT_REASONS, type ShipTo } from '../domain/order';
import { SHIPMENT_STAGES } from '../domain/fulfilment-stage';
import { REFUND_REASONS } from '../domain/refund';
import { BUYER_DISCOUNT_KINDS, CODE_REFUSAL_REASONS } from '../../promotions';
import type {
  MethodPrice,
  SellerDeliveryOptions,
} from '../application/use-cases/delivery-quotes.use-case';
import type { OwnSavings } from '../application/use-cases/view-own-savings.use-case';
import type { WaitingOrdersView } from '../application/use-cases/seller-view-waiting-orders.use-case';
import { DeliveryDelayBody, deliveryDelayBody } from './delivery-delay.dto';
import { moneyBody } from './http-answers';

// Bodies and answers of the ordering routes. Ids, codes, minor-unit strings and instants only.

export class MoneyView {
  @ApiProperty({ description: 'Minor units as a string of digits.', example: '1999' })
  amount!: string;

  @ApiProperty({ description: 'ISO 4217, the Market currency.' })
  currency!: string;
}

export class CardPaymentStartedView {
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({
    enum: ['authorised', 'requires-action'],
    description:
      'authorised: the card holds the money and the order is confirmed a moment later (poll ' +
      'GET /orders/{orderId}). requires-action: finish the bank check with clientSecret in the ' +
      'browser, then poll the order.',
  })
  status!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Only for requires-action. A secret of this browser session: do not store or log.',
  })
  clientSecret!: string | null;
  @ApiProperty({ format: 'date-time', description: 'The order is held for payment until then.' })
  payBy!: string;
  @ApiProperty({ type: MoneyView }) total!: MoneyView;
}

/** The units of a cart line with a use-by or best-before date to tell the buyer. */
export class SummaryPackDateView {
  @ApiProperty({ enum: ['USE_BY', 'BEST_BEFORE'] }) kind!: string;
  @ApiProperty({ format: 'date', description: 'The day on the pack, `YYYY-MM-DD`.' }) date!: string;
  @ApiProperty({ description: 'How many of the units have this date.' }) units!: number;
}

/** One cart line's discount in the checkout summary. */
export class CheckoutSummaryLineView {
  @ApiProperty({ format: 'uuid' }) offerId!: string;
  @ApiProperty({ format: 'uuid' }) variantId!: string;
  @ApiProperty({ type: MoneyView, description: 'Off this line; zero when none applies.' })
  discount!: MoneyView;
  @ApiProperty({
    type: SummaryPackDateView,
    nullable: true,
    description:
      'The units a near-expiry sale sells, with the date on their pack: show it before Pay. Null ' +
      'for ordinary stock.',
  })
  packDate!: SummaryPackDateView | null;
}

export class FreeDeliveryView {
  @ApiProperty({ type: MoneyView, description: 'The goods amount at which delivery is free.' })
  threshold!: MoneyView;
  @ApiProperty({ type: MoneyView, description: 'What is still to add; zero once reached.' })
  remaining!: MoneyView;
  @ApiProperty() reached!: boolean;
}

export class SellerFreeDeliveryView extends FreeDeliveryView {
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
}

export class SummaryDiscountView {
  @ApiProperty({ enum: BUYER_DISCOUNT_KINDS }) kind!: string;
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'offer and gift: the seller whose offer it is; null for an offer of the site.',
  })
  sellerId!: string | null;
  @ApiProperty({ type: MoneyView }) amount!: MoneyView;
}

export class SummaryGiftView {
  @ApiProperty({ format: 'uuid', description: 'The store of the gift.' }) sellerId!: string;
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty() productName!: string;
  @ApiProperty({
    enum: ['given', 'earned', 'spend-more'],
    description:
      'given: it is in the cart and free. earned: it is free once the buyer adds it. spend-more: ' +
      'the goods of the store that count are `remaining` short. Stock is not checked here.',
  })
  state!: string;
  @ApiProperty({ description: 'The free units: those given, or those to add.' }) units!: number;
  @ApiProperty({ type: MoneyView, nullable: true, description: 'spend-more only.' })
  remaining!: MoneyView | null;
  @ApiProperty({
    type: MoneyView,
    description: 'The highest price of one unit: a dearer size of the product is not free.',
  })
  maxPrice!: MoneyView;
  @ApiProperty({ description: 'Only some goods of the store count toward the minimum.' })
  selectedGoods!: boolean;
}

export class DiscountCodeAnswerView {
  @ApiProperty({ enum: ['applied', 'refused'] }) status!: 'applied' | 'refused';
  @ApiProperty({
    type: String,
    enum: [...CODE_REFUSAL_REASONS, 'too-many-attempts'],
    nullable: true,
    description:
      'Null when applied. not-usable is one answer for every code this customer cannot use: ' +
      "one that does not exist, a group's code for somebody outside it, another person's, a used " +
      'single-use code. The other reasons are given only for a public code or one that is this ' +
      "customer's own.",
  })
  reason!: string | null;
  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description: 'minimum-spend only: what is still to add.',
  })
  remaining!: MoneyView | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'too-many-attempts only: the seconds until a code can be tried again.',
  })
  retryAfterSeconds!: number | null;
}

export class CheckoutCreditView {
  @ApiProperty({ type: MoneyView, description: 'What the customer can spend now.' })
  available!: MoneyView;
  @ApiProperty({
    type: MoneyView,
    description:
      'What this order would use. Send it back as expectedCredit of POST /orders/pay, with ' +
      'useCredit. It can be less than available: a card that pays the rest pays at least its ' +
      'minimum.',
  })
  usable!: MoneyView;
  @ApiProperty({
    type: MoneyView,
    description:
      'What the card pays when the credit is used: the total less usable. Zero: the credit pays ' +
      'the whole order, so Pay takes no confirmationToken.',
  })
  cardAmount!: MoneyView;
  @ApiProperty({
    type: MoneyView,
    description:
      "Set aside for the customer's orders that are not paid yet; part of no figure above.",
  })
  held!: MoneyView;
  @ApiProperty({
    enum: ['needed', 'not-needed'],
    description:
      'Whether Pay would ask for a confirmation code before it spends usable. The answer of Pay is ' +
      'the one that counts.',
  })
  confirmation!: 'needed' | 'not-needed';
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'The sign-in details changed lately: Pay refuses store credit until then. Null when it is ' +
      'not locked.',
  })
  lockedUntil!: string | null;
}

export class CouponRewardView {
  @ApiProperty({
    enum: ['percent', 'fixed', 'free-delivery'],
    description: 'free-delivery: one delivery charge of the order.',
  })
  kind!: 'percent' | 'fixed' | 'free-delivery';
  @ApiProperty({ type: Number, nullable: true, description: 'percent only: 1000 is 10%.' })
  bps!: number | null;
  @ApiProperty({ type: MoneyView, nullable: true, description: 'fixed only.' })
  amount!: MoneyView | null;
}

/** One of the customer's own coupons in the summary (marketing PR 1.3). */
export class SummaryCouponView {
  @ApiProperty({ description: 'Send it as `code` to use the coupon: one code per order.' })
  use!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The text of a public code the customer added to their account; else null.',
  })
  code!: string | null;
  @ApiProperty({ type: CouponRewardView }) reward!: CouponRewardView;
  @ApiProperty({ type: MoneyView, nullable: true, description: 'The most it takes off.' })
  cap!: MoneyView | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) endsAt!: string | null;
  @ApiProperty({ description: "The Market's IANA zone, for writing the end date." })
  timeZone!: string;
  @ApiProperty({ description: 'Good for some products or shops only.' }) limitedItems!: boolean;
  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description:
      'How much more comes off this cart with the coupon than with no code; null when it cannot ' +
      'be used now.',
  })
  saving!: MoneyView | null;
  @ApiProperty({
    type: String,
    enum: [...CODE_REFUSAL_REASONS.filter((reason) => reason !== 'not-usable'), 'held'],
    nullable: true,
    description: 'Why it cannot be used now (held: an unpaid order has it); null when it can.',
  })
  reason!: string | null;
  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description: 'minimum-spend only: what is still to add.',
  })
  remaining!: MoneyView | null;
}

export class CheckoutSummaryView {
  @ApiProperty({
    type: MoneyView,
    description: 'The goods at their unit prices, before discounts.',
  })
  items!: MoneyView;
  @ApiProperty({ type: MoneyView, description: 'Off the goods.' })
  itemDiscount!: MoneyView;
  @ApiProperty({ type: MoneyView, description: 'Every delivery before discounts; 0 for pickups.' })
  delivery!: MoneyView;
  @ApiProperty({ type: MoneyView, description: 'Off the delivery.' })
  deliveryDiscount!: MoneyView;
  @ApiProperty({
    type: MoneyView,
    description: 'All the tax of the order: what the prices include and any tax added on top.',
  })
  tax!: MoneyView;
  @ApiProperty({
    type: MoneyView,
    description: 'What Pay charges now. Send it back as expectedTotal of POST /orders/pay.',
  })
  total!: MoneyView;
  @ApiProperty({ type: [CheckoutSummaryLineView] }) lines!: CheckoutSummaryLineView[];
  @ApiProperty({
    type: FreeDeliveryView,
    nullable: true,
    description:
      'How far the goods (after discounts) are from free delivery in the delivery zone, from ' +
      "promotions' threshold. Null when there is nothing to show: no zone (a cart states its " +
      'postcode), no threshold, the platform money not yet allowed, or every seller on pickup.',
  })
  freeDelivery!: FreeDeliveryView | null;
  @ApiProperty({
    type: [SellerFreeDeliveryView],
    nullable: true,
    description:
      'The per-seller free-delivery mode: each seller that delivers (not pickup), against that ' +
      "seller's own threshold (its goods after discounts); only that seller's delivery is free. " +
      'Null in the whole-cart mode (see `freeDelivery`) and when there is nothing to show.',
  })
  sellerFreeDelivery!: SellerFreeDeliveryView[] | null;
  @ApiProperty({
    type: [SummaryDiscountView],
    description: 'Every discount by name; they add up to itemDiscount plus deliveryDiscount.',
  })
  discounts!: SummaryDiscountView[];
  @ApiProperty({
    type: [SummaryGiftView],
    description: 'The gifts with purchase of the stores in the cart, at most one per store.',
  })
  gifts!: SummaryGiftView[];
  @ApiProperty({
    type: DiscountCodeAnswerView,
    nullable: true,
    description: 'What became of the code that was sent; null without one.',
  })
  code!: DiscountCodeAnswerView | null;
  @ApiProperty({
    description: 'Whether discount codes can work in this Market now (promotions are on).',
  })
  discountCodes!: boolean;
  @ApiProperty({
    type: CheckoutCreditView,
    nullable: true,
    description:
      'Paying with store credit. Null when it cannot be used: not switched on in the Market, the ' +
      'wallet is stopped or did not answer, or a goods-only ask.',
  })
  credit!: CheckoutCreditView | null;
  @ApiProperty({
    type: [SummaryCouponView],
    nullable: true,
    description:
      "The customer's own coupons and added codes against this cart, the biggest saving first, then those that " +
      'cannot be used with the reason. At most 50; used, cancelled and ended ones are left out. ' +
      'Null when they could not be read.',
  })
  coupons!: SummaryCouponView[] | null;
}

export class CheckoutSummaryRequest {
  @ApiProperty({
    required: false,
    format: 'uuid',
    description:
      "The id of one of the customer's own addresses (GET /customers/me/addresses). Left out, " +
      'the summary prices the goods only (the cart): no delivery, no address, nothing of Pay is ' +
      'checked.',
  })
  addressId?: string;

  @ApiProperty({
    required: false,
    type: Object,
    description: 'The delivery choice per seller, as in POST /orders/pay (deliveryMethods).',
  })
  deliveryMethods?: Record<string, unknown>;

  @ApiProperty({ required: false, description: 'The discount code the buyer typed, as in Pay.' })
  code?: string;

  @ApiProperty({
    required: false,
    description:
      "Goods-only asks (no addressId): the postcode of the buyer's Deliver-to location, to find " +
      'the delivery zone for `freeDelivery`. It changes no price.',
  })
  postcode?: string;
}

export class OrderLineBody {
  @ApiProperty({ format: 'uuid' }) lineId!: string;
  @ApiProperty({ format: 'uuid' }) offerId!: string;
  @ApiProperty({ format: 'uuid' }) variantId!: string;
  @ApiProperty() quantity!: number;
  @ApiProperty({ type: MoneyView }) unitPrice!: MoneyView;
  @ApiProperty({ type: MoneyView, description: 'The unit price times the quantity.' })
  lineAmount!: MoneyView;
  @ApiProperty({
    type: MoneyView,
    description:
      'The discount on the line from promotions, frozen at placement; zero without one. The ' +
      'buyer paid lineAmount less discount. The tax can be the tax of a higher amount: not every ' +
      'discount lowers it. Read it, never work it out.',
  })
  discount!: MoneyView;
  @ApiProperty({ description: 'True when the unit price already includes GST.' })
  taxInclusive!: boolean;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'The tax rate in basis points frozen at placement; null on older orders.',
  })
  taxRateBps!: number | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "The product's tax category code frozen at placement; null on older orders.",
  })
  taxCategoryCode!: string | null;
  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description: 'The tax of the line, inside lineAmount when taxInclusive; null on older orders.',
  })
  tax!: MoneyView | null;
}

export class SellerOrderBody {
  @ApiProperty({
    description:
      "The seller order's reference: the order's reference and the seller's place in the order. " +
      'What the seller panel, the emails and support quote.',
    example: 'MP-7K3D-9QXA-2',
  })
  reference!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ type: MoneyView }) subtotal!: MoneyView;
  @ApiProperty({ type: MoneyView, description: "The seller's flat delivery fee at placement." })
  shipping!: MoneyView;
  @ApiProperty({
    type: MoneyView,
    description: "The sum of the lines' discounts (promotions); zero without any.",
  })
  discount!: MoneyView;
  @ApiProperty({
    type: MoneyView,
    description: 'The discount on the delivery fee (promotions); zero without one.',
  })
  shippingDiscount!: MoneyView;
  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description: 'The tax on the delivery fee frozen at placement; null on older orders.',
  })
  shippingTax!: MoneyView | null;
  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description:
      "The tax of the seller's lines plus the delivery tax where it was recorded; null when any line is from before tax was recorded.",
  })
  tax!: MoneyView | null;
  @ApiProperty({
    type: MoneyView,
    description: 'Goods plus delivery, plus any tax a price excludes.',
  })
  total!: MoneyView;
  @ApiProperty({ enum: ['to-ship', 'shipped', 'delivered'] }) fulfilment!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Set once shipped.' })
  carrier!: string | null;
  @ApiProperty({ type: String, nullable: true }) trackingRef!: string | null;
  @ApiProperty({ format: 'date-time', nullable: true }) shippedAt!: string | null;
  @ApiProperty({ format: 'date-time', nullable: true }) deliveredAt!: string | null;
  @ApiProperty({
    enum: ['pickup', 'instant', 'same_day', 'scheduled'],
    description: "The buyer's delivery method for this part of the order, chosen at checkout.",
  })
  deliveryMethod!: string;
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    description: "Start of the buyer's window (scheduled only), a UTC instant.",
  })
  deliveryWindowStart!: string | null;
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    description: "End of the buyer's window (scheduled only), a UTC instant.",
  })
  deliveryWindowEnd!: string | null;
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    description:
      'When the seller accepted the paid order; null while it waits for the answer. Where the ' +
      'Market has no acceptance step it is the payment time.',
  })
  acceptedAt!: string | null;
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    description:
      "The seller's deadline to accept or reject, fixed at payment; null where the Market has " +
      'no acceptance step.',
  })
  acceptBy!: string | null;
  @ApiProperty({
    enum: [
      'awaiting-acceptance',
      'preparing',
      'ready',
      'shipped',
      'delivered',
      'rejected',
      'expired',
      'cancelled',
    ],
    nullable: true,
    description:
      'Where this part of the order stands, derived from its times: null for a part of an order ' +
      'nobody paid (it never reached its seller); awaiting-acceptance until ' +
      'the seller answers, preparing once accepted, then ready, shipped and delivered; rejected ' +
      '(the seller rejected it), expired (the seller did not answer by acceptBy, or did not get ' +
      'it ready in time; the platform cancelled and refunded it) and cancelled (by the customer ' +
      'or an admin) are final.',
  })
  stage!: string | null;
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    description: 'When the seller said the order is ready; null until then.',
  })
  readyAt!: string | null;
  @ApiProperty({
    enum: [
      'no-carrier',
      'carrier-unknown',
      'cancel-unknown',
      'carrier-exception',
      'carrier-cancelled',
    ],
    nullable: true,
    description:
      'Set when the platform must look at the delivery: no-carrier (no fleet can carry it), ' +
      'carrier-unknown (a fleet may already hold the booking) or cancel-unknown (a cancel was not ' +
      'confirmed), carrier-exception (a failed or returned delivery) or carrier-cancelled (the ' +
      'fleet cancelled the booking). The seller never delivers instead.',
  })
  deliveryAttention!: string | null;
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    description:
      'When this part was cancelled (cancelKind says by whom); null otherwise. Final: the seller ' +
      'order is never marked ready, and its stock goes back to inventory.',
  })
  cancelledAt!: string | null;
  @ApiProperty({
    enum: CANCEL_KINDS,
    nullable: true,
    type: String,
    description:
      'Who cancelled this part: admin (Cancel and refund), seller-rejected (the seller rejected ' +
      'it before accepting), customer (the buyer cancelled it before ready), expired (the ' +
      'platform, because the seller did not answer by acceptBy), not-ready (the platform, ' +
      'because the accepted part was not ready in time) or uncollected (the platform, because ' +
      'the buyer did not collect the ready pickup part in time); null while not cancelled.',
  })
  cancelKind!: string | null;
  @ApiProperty({
    enum: REJECT_REASONS,
    nullable: true,
    type: String,
    description: "The seller's reason, set only when cancelKind is seller-rejected.",
  })
  rejectReason!: string | null;
  @ApiProperty({ type: [OrderLineBody] }) lines!: OrderLineBody[];
}

export class OrderBody {
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({
    description:
      "The order's reference: unique in the Market, set at placement, never changed. What the " +
      'storefront, the emails and support quote. Not a secret and never an access key.',
    example: 'MP-7K3D-9QXA',
  })
  reference!: string;
  @ApiProperty({ enum: ['pending-payment', 'confirmed', 'cancelled'] }) status!: string;
  @ApiProperty({
    enum: [
      'expired',
      'payment-failed',
      'stock-unavailable',
      'superseded',
      'provider-failed',
      'discount-changed',
      'admin-cancelled',
      'customer-cancelled',
      'seller-rejected',
      'acceptance-expired',
      'not-ready-in-time',
      'not-collected',
      'cancelled-in-parts',
    ],
    nullable: true,
    description:
      'Why the order is cancelled. For a paid order every part of which was cancelled (its ' +
      'status stays confirmed, and cancelledAt is when): admin-cancelled (Cancel and refund), ' +
      'customer-cancelled (the buyer, before it was ready), seller-rejected (every seller ' +
      'rejected its part), acceptance-expired (no seller answered by its deadline), ' +
      'not-ready-in-time (no seller got its accepted part ready in time), ' +
      'not-collected (no ready pickup part was collected in time), ' +
      'cancelled-in-parts (the parts were cancelled by different people).',
  })
  cancelReason!: string | null;
  @ApiProperty({ enum: ['none', 'authorised', 'captured', 'voided'] }) paymentState!: string;
  @ApiProperty({ type: MoneyView }) total!: MoneyView;
  @ApiProperty({
    type: MoneyView,
    description: 'The part of the total paid with store credit; zero without any.',
  })
  storeCredit!: MoneyView;
  @ApiProperty({
    type: MoneyView,
    description: 'The part of the total the card pays: the total less the store credit.',
  })
  cardAmount!: MoneyView;
  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description: 'The tax of the order; null when any line is from before tax was recorded.',
  })
  tax!: MoneyView | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true }) confirmedAt!: string | null;
  @ApiProperty({ format: 'date-time', nullable: true }) cancelledAt!: string | null;
  @ApiProperty({ format: 'date-time', nullable: true, description: 'Set while payment is open.' })
  payBy!: string | null;
  @ApiProperty({ type: [SellerOrderBody] }) sellerOrders!: SellerOrderBody[];
}

/** The delivery address copied onto the order at checkout. Personal data: never logged. */
export class ShipToBody {
  @ApiProperty() recipientFirstName!: string;
  @ApiProperty() recipientLastName!: string;
  @ApiProperty({ description: 'An optional leading + and digits.' }) phone!: string;
  @ApiProperty() line1!: string;
  @ApiProperty({ type: String, nullable: true }) line2!: string | null;
  @ApiProperty() suburb!: string;
  @ApiProperty({ type: String, nullable: true, description: "One of the Market's regions." })
  region!: string | null;
  @ApiProperty() postcode!: string;
  @ApiProperty({ type: String, nullable: true, description: 'A note for the courier.' })
  deliveryNotes!: string | null;
  @ApiProperty({ description: 'ISO 3166 country of the address.' }) countryCode!: string;
}

/** How a shop knows the customer of its own order (owner decision 2026-11-17). */
export class SellerOrderCustomerBody {
  @ApiProperty({ example: 'K7QM-2XTR', description: "The customer's code for this shop." })
  code!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The first word of the display name (escape it); null when there is none.',
  })
  firstName!: string | null;
}

const SHIP_TO_DESCRIPTION =
  'The delivery address chosen at checkout, fixed on the order; null on orders placed before ' +
  'it was recorded and once the account was erased.';

/** What the seller panel may know about a pickup order's code: never the code itself. */
export class PickupStatusBody {
  @ApiProperty({ description: 'Wrong codes still allowed before the order is locked (0 to 5).' })
  attemptsLeft!: number;
  @ApiProperty({
    description:
      'True after five wrong codes: the seller cannot try again until the customer asks for a new code.',
  })
  locked!: boolean;
}

/** One ready pickup part's code, in the customer's own order only. SECRET: never logged. */
export class OwnPickupCodeBody extends PickupStatusBody {
  @ApiProperty({ format: 'uuid', description: 'The seller whose part this code opens.' })
  sellerId!: string;
  @ApiProperty({ description: 'The 4-digit code to show the seller at the handover.' })
  code!: string;
}

/** Until when the customer can collect one ready pickup part. */
export class OwnPickupDeadlineBody {
  @ApiProperty({ format: 'uuid', description: 'The seller whose part is collected.' })
  sellerId!: string;
  @ApiProperty({
    format: 'date-time',
    description:
      'The last instant to collect it; after it the platform cancels the part and refunds it in full.',
  })
  collectBy!: string;
}

export class PickupConfirmRequest {
  @ApiProperty({
    description: "The buyer's 4-digit pickup code, exactly 4 digits.",
    example: '0427',
  })
  code!: string;
}

/** Where the customer collects one pickup part. Personal data of the seller: never logged. */
export class OwnPickupAddressBody {
  @ApiProperty({ format: 'uuid', description: 'The seller whose part is collected there.' })
  sellerId!: string;
  @ApiProperty({
    type: [String],
    nullable: true,
    description:
      "The address as display lines (seller text: escape it), in the Market's order; null when " +
      'it cannot be read now.',
  })
  lines!: string[] | null;
}

export class OwnPickupAddressesBody {
  @ApiProperty({ type: [OwnPickupAddressBody] }) pickupAddresses!: OwnPickupAddressBody[];
}

export class OwnTrackingLinkBody {
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({
    type: String,
    description: "The carrier's tracking page: an absolute https URL, shown as a plain link.",
  })
  url!: string;
}

export class OwnDeliveryDelayBody extends DeliveryDelayBody {
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
}

export class OwnOrderBody extends OrderBody {
  @ApiProperty({ type: () => [OwnSellerOrderBody] }) declare sellerOrders: OwnSellerOrderBody[];

  @ApiProperty({ type: ShipToBody, nullable: true, description: SHIP_TO_DESCRIPTION })
  shipTo!: ShipToBody | null;

  @ApiProperty({
    type: Object,
    additionalProperties: { type: 'string' },
    description:
      "The customer's note to each seller, keyed by seller id; empty when none was written, " +
      'on older orders and once the account was erased.',
  })
  sellerNotes!: Record<string, string>;

  @ApiProperty({
    type: [OwnPickupCodeBody],
    description:
      'The pickup codes of the order parts the customer collects in person that the seller has ' +
      'marked ready and that are not collected yet. Only the customer who placed the order ever ' +
      'receives a code.',
  })
  pickupCodes!: OwnPickupCodeBody[];

  @ApiProperty({
    type: [OwnPickupDeadlineBody],
    description:
      'Until when each ready pickup part can be collected. A part that the platform does not ' +
      'cancel by itself, or whose deadline cannot be read now, has no entry.',
  })
  pickupDeadlines!: OwnPickupDeadlineBody[];

  @ApiProperty({
    type: [OwnTrackingLinkBody],
    description:
      'The tracking link of each shipped order part that a delivery fleet gave one for. Empty ' +
      'when there is none.',
  })
  trackingLinks!: OwnTrackingLinkBody[];

  @ApiProperty({
    type: [OwnDeliveryDelayBody],
    description:
      'The order parts their courier will bring late, with the new time. Empty when none.',
  })
  deliveryDelays!: OwnDeliveryDelayBody[];
}

export class CheckoutRequest {
  @ApiProperty({
    format: 'uuid',
    description: "The id of one of the customer's own addresses (GET /customers/me/addresses).",
  })
  addressId!: string;

  @ApiProperty({
    required: false,
    type: Object,
    additionalProperties: { type: 'string' },
    description:
      'A note to each seller, keyed by seller id: plain text, trimmed, 200 characters at most, ' +
      'line breaks allowed, no other control character. An empty note is dropped, and so is a ' +
      'note to a seller who is not in the cart any more.',
  })
  sellerNotes?: Record<string, string>;

  @ApiProperty({
    required: false,
    type: Object,
    additionalProperties: {
      type: 'object',
      properties: {
        method: { type: 'string', enum: ['pickup', 'instant', 'same_day', 'scheduled'] },
        windowStart: { type: 'string', format: 'date-time' },
        windowEnd: { type: 'string', format: 'date-time' },
      },
      required: ['method'],
    },
    description:
      "The buyer's delivery method per seller, keyed by seller id: pickup (in person), instant " +
      '(under 2 hours), same_day (before the cut-off) or scheduled (a future window, ' +
      'windowStart and windowEnd as ISO instants, start in the future and end after it). A ' +
      'seller without an entry gets instant. The seller has no say in the method.',
  })
  deliveryMethods?: Record<
    string,
    { method: string; windowStart?: string; windowEnd?: string; quoteId?: string }
  >;

  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    maxLength: 64,
    description:
      'The one discount code the buyer typed, printable characters, 64 at most; absent, null or ' +
      'empty for none. The server works out what it is worth; a code that gives nothing is ' +
      'refused (ordering.discount-code-not-applied) before anything is reserved.',
  })
  code?: string | null;
}

export class PayByCardRequest extends CheckoutRequest {
  @ApiProperty({
    required: false,
    type: String,
    description:
      "The ConfirmationToken id (ctoken_...) from Stripe's Payment Element. The only thing of " +
      'the card that reaches the server; single use. Required, but for an order store credit pays ' +
      'in full (useCredit with expectedCredit equal to expectedTotal), where no card is used.',
  })
  confirmationToken?: string;

  @ApiProperty({
    required: false,
    type: MoneyView,
    description:
      'The total the buyer saw. Only compared with the total the server computes now; a ' +
      'difference is refused (ordering.price-changed) before anything is reserved or charged. ' +
      'Required with useCredit.',
  })
  expectedTotal?: MoneyView;

  @ApiProperty({
    required: false,
    type: Boolean,
    description:
      'True: pay with store credit as far as it goes; the card pays the rest. Needs expectedTotal ' +
      'and expectedCredit.',
  })
  useCredit?: boolean;

  @ApiProperty({
    required: false,
    type: MoneyView,
    description:
      'The credit the buyer saw (`credit.usable` of the summary). Only compared with what the ' +
      'server works out now; a difference is refused (ordering.credit-changed) before anything is ' +
      'reserved or charged.',
  })
  expectedCredit?: MoneyView;
}

export class LabelledOrderLineBody extends OrderLineBody {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The published product name; null when unknown. Seller text: escape it.',
  })
  productName!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The published Variant label; null when none or unknown.',
  })
  variantLabel!: string | null;
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      "The product's primary category (published); for the picture only; null if unknown.",
  })
  categoryId!: string | null;
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'The product of the line; for the thumbnail only; null if unknown.',
  })
  productId!: string | null;
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      "The product's first clean published photo, or null. Panels serve it as a thumbnail: the " +
      'seller panel at catalog/public-images/{market}/{productId}/{primaryImageId}/thumb, the ' +
      'admin panel at catalog/admin/products/{productId}/images/{primaryImageId}/thumb.',
  })
  primaryImageId!: string | null;
}

export class OwnSellerOrderBody extends SellerOrderBody {
  @ApiProperty({
    format: 'uuid',
    description:
      "The seller order's id: the key of the buyer's own cancel route " +
      '(POST /orders/:orderId/seller-orders/:sellerOrderId/cancel).',
  })
  sellerOrderId!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "The seller's public store name; null when unknown.",
  })
  storeName!: string | null;
  @ApiProperty({ type: [LabelledOrderLineBody] }) declare lines: LabelledOrderLineBody[];
}

export class AdminSellerOrderBody extends SellerOrderBody {
  @ApiProperty({
    format: 'uuid',
    description: "The seller order's id: the one the refund routes take.",
  })
  sellerOrderId!: string;
  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description:
      'The delivery fee as paid, tax included: the most a refund gives back of it. Null when ' +
      'the delivery tax was not recorded (an older order; such a fee is not refunded here).',
  })
  shippingGross!: MoneyView | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "The seller's public store name; null when unknown.",
  })
  storeName!: string | null;
  @ApiProperty({ type: [LabelledOrderLineBody] }) declare lines: LabelledOrderLineBody[];
}

export class OrderCustomerBody {
  @ApiProperty({ type: String, nullable: true, description: 'Null when the customer gave none.' })
  displayName!: string | null;
  @ApiProperty({ description: 'The sign-in address. Personal data.' }) email!: string;
}

export class AdminOrderBody extends OrderBody {
  @ApiProperty({ format: 'uuid' }) accountId!: string;
  @ApiProperty({
    type: OrderCustomerBody,
    nullable: true,
    description: 'Null when unknown or without identity.customer-account.view.',
  })
  customer!: OrderCustomerBody | null;
  @ApiProperty({ type: String, nullable: true }) paymentIntentId!: string | null;
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      "The tax rate version in force at placement; null for the Market's built-in rates.",
  })
  taxStrategyId!: string | null;
  @ApiProperty({ type: [AdminSellerOrderBody] }) declare sellerOrders: AdminSellerOrderBody[];
}

export class OwnOrderListItemBody extends OrderBody {
  @ApiProperty({ type: [OwnSellerOrderBody] }) declare sellerOrders: OwnSellerOrderBody[];
}

const ACTIONS_DESCRIPTION =
  'The row Actions menu: the ids of the actions the caller may run on this row, in menu order, ' +
  'from the caller’s permissions and the row’s state. The action checks its key again when it runs.';

/** One seller part of an order, as the admin Orders list's Sellers column shows it. */
export class AdminOrderPartBody {
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ description: 'The part’s reference as people see it (`MP-7K3D-9QXA-2`).' })
  reference!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ type: String, nullable: true }) storeName!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: [...SHIPMENT_STAGES],
    description: 'Where the part stands; null for a part of an order nobody paid.',
  })
  stage!: string | null;
  @ApiProperty({ type: String }) deliveryMethod!: string;
  @ApiProperty({ type: String, nullable: true }) deliveryAttention!: string | null;
  @ApiProperty({
    description: 'The platform’s fallback fleet cost passed the cap and the part is still open.',
  })
  costOverCap!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'ISO instant: the seller’s deadline to answer, while the part awaits it.',
  })
  acceptBy!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'ISO instant: when the platform cancels a ready pickup nobody collected.',
  })
  collectBy!: string | null;
}

/** One row of the admin Orders list: the order with the actions the caller may run on it. */
export class AdminOrderListItemBody extends AdminOrderBody {
  @ApiProperty({
    type: [AdminOrderPartBody],
    description: 'Every seller part, in order position (the Sellers column and its stage badges).',
  })
  parts!: AdminOrderPartBody[];
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'ISO instant: the soonest of the parts’ acceptBy and collectBy; null when none is open.',
  })
  nextDeadline!: string | null;
  @ApiProperty({
    type: [String],
    enum: ['open', 'print-document', 'copy-number', 'add-note', 'refund', 'cancel'],
    description: ACTIONS_DESCRIPTION,
  })
  actions!: string[];
}

const PAGING_DESCRIPTION =
  'Page mode: `pages` (page numbers with the total) or `prev-next` (Previous and Next, no total). ' +
  'Null in cursor mode.';

export class OrderPageBody {
  @ApiProperty({ type: [OwnOrderListItemBody] }) orders!: OwnOrderListItemBody[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}

export class OwnOrderTabCountsBody {
  @ApiProperty({ description: 'Every paid order of the customer; the sum of the other three.' })
  all!: number;
  @ApiProperty() inProgress!: number;
  @ApiProperty() delivered!: number;
  @ApiProperty() cancelled!: number;
}

/** What the customer saved in one calendar year. Every amount is minor units as a string of digits. */
export class OwnSavingsBody {
  @ApiProperty({ description: "The calendar year, in the Market's time zone.", example: 2026 })
  year!: number;
  @ApiProperty({ description: 'ISO 4217, the Market currency.' }) currency!: string;
  @ApiProperty({ description: 'Discounts on goods, without refunded items.', example: '4200' })
  discountMinor!: string;
  @ApiProperty({ description: 'Discounts on delivery.', example: '1500' })
  deliveryMinor!: string;
  @ApiProperty({ description: 'Promo store credit spent on orders.', example: '720' })
  creditMinor!: string;
  @ApiProperty({ description: 'The three together.', example: '6420' }) totalMinor!: string;
}

export const ownSavingsBody = (savings: OwnSavings): OwnSavingsBody => ({
  year: savings.year,
  currency: savings.currency,
  discountMinor: savings.goodsMinor.toString(),
  deliveryMinor: savings.deliveryMinor.toString(),
  creditMinor: savings.creditMinor.toString(),
  totalMinor: (savings.goodsMinor + savings.deliveryMinor + savings.creditMinor).toString(),
});

export class OrderStatusCountsBody {
  @ApiProperty() pendingPayment!: number;
  @ApiProperty() confirmed!: number;
  @ApiProperty() cancelled!: number;
}

export class OrderStageCountsBody {
  @ApiProperty({ description: 'Every order of the Market, paid or not.' }) all!: number;
  @ApiProperty({ description: 'Group: also the menu badge.', name: 'needs-action' })
  'needs-action'!: number;
  @ApiProperty({ name: 'in-progress' }) 'in-progress'!: number;
  @ApiProperty() closed!: number;
  @ApiProperty({ name: 'awaiting-acceptance' }) 'awaiting-acceptance'!: number;
  @ApiProperty({ name: 'pickup-waiting' }) 'pickup-waiting'!: number;
  @ApiProperty({ name: 'courier-problems' }) 'courier-problems'!: number;
  @ApiProperty({ name: 'cost-over-cap' }) 'cost-over-cap'!: number;
  @ApiProperty({ name: 'awaiting-payment' }) 'awaiting-payment'!: number;
  @ApiProperty({ name: 'to-prepare' }) 'to-prepare'!: number;
  @ApiProperty() ready!: number;
  @ApiProperty() shipped!: number;
  @ApiProperty() delivered!: number;
  @ApiProperty() cancelled!: number;
  @ApiProperty() refunded!: number;
}

export class AdminOrderPageBody {
  @ApiProperty({ type: [AdminOrderListItemBody] }) orders!: AdminOrderListItemBody[];
  @ApiProperty({
    type: OrderStageCountsBody,
    description:
      'Orders per stage chip and group, over the whole Market whatever the page or filter. An ' +
      'order is counted in every stage it matches, so chips can add up to more than `all`.',
  })
  stages!: OrderStageCountsBody;
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
  @ApiProperty({
    type: OrderStatusCountsBody,
    description: "The Market's orders per status, whatever the page or filter.",
  })
  counts!: OrderStatusCountsBody;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Page mode `pages` only: the orders that match the filter. Null in `prev-next` and cursor mode.',
  })
  total!: number | null;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: ['pages', 'prev-next'],
    description: PAGING_DESCRIPTION,
  })
  paging!: 'pages' | 'prev-next' | null;
  @ApiProperty({
    type: Boolean,
    description: 'Whether a page after this one exists (cursor mode: whether nextCursor is set).',
  })
  hasNext!: boolean;
  @ApiProperty({ type: Number, nullable: true, description: 'Page mode only: this page, from 1.' })
  page!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Page mode only: rows per page.' })
  pageSize!: number | null;
  @ApiProperty({
    type: Boolean,
    description:
      'True when `search` matched more than 200 customers or stores, so some matches are left ' +
      'out; ask the person to type a longer text.',
  })
  searchCapped!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: ['customers-and-stores', 'stores'],
    description:
      'What `search` looked in; `stores` when the admin lacks identity.customer-account.view, so customer names were not searched. Null without `search`.',
  })
  searchScope!: 'customers-and-stores' | 'stores' | null;
}

type SellerOrderLike = OrderView['sellerOrders'][number];

const lineBody = (line: SellerOrderLike['lines'][number]): OrderLineBody => ({
  lineId: line.lineId,
  offerId: line.offerId,
  variantId: line.variantId,
  quantity: line.quantity,
  unitPrice: moneyBody(line.unitPrice),
  lineAmount: moneyBody(line.lineAmount),
  discount: moneyBody(line.discount),
  taxInclusive: line.taxInclusive,
  taxRateBps: line.taxRateBps,
  taxCategoryCode: line.taxCategoryCode,
  tax: line.tax === null ? null : moneyBody(line.tax),
});

const labelledLineBody = (
  line: LabelledSellerOrderDetailView['lines'][number],
): LabelledOrderLineBody => ({
  ...lineBody(line),
  productName: line.productName,
  variantLabel: line.variantLabel,
  categoryId: line.categoryId,
  productId: line.productId,
  primaryImageId: line.primaryImageId,
});

const sellerOrderBody = (seller: SellerOrderLike): SellerOrderBody => ({
  reference: seller.reference,
  sellerId: seller.sellerId,
  subtotal: moneyBody(seller.subtotal),
  shipping: moneyBody(seller.shipping),
  discount: moneyBody(seller.discount),
  shippingDiscount: moneyBody(seller.shippingDiscount),
  shippingTax: seller.shippingTax === null ? null : moneyBody(seller.shippingTax),
  tax: seller.tax === null ? null : moneyBody(seller.tax),
  total: moneyBody(seller.total),
  fulfilment: seller.fulfilment,
  carrier: seller.carrier,
  trackingRef: seller.trackingRef,
  shippedAt: seller.shippedAt?.toString() ?? null,
  deliveredAt: seller.deliveredAt?.toString() ?? null,
  deliveryMethod: seller.deliveryMethod,
  deliveryWindowStart: seller.deliveryWindow?.start.toString() ?? null,
  deliveryWindowEnd: seller.deliveryWindow?.end.toString() ?? null,
  acceptedAt: seller.acceptedAt?.toString() ?? null,
  acceptBy: seller.acceptBy?.toString() ?? null,
  stage: seller.stage,
  readyAt: seller.readyAt?.toString() ?? null,
  deliveryAttention: seller.deliveryAttention,
  cancelledAt: seller.cancelledAt?.toString() ?? null,
  cancelKind: seller.cancelKind,
  rejectReason: seller.rejectReason,
  lines: seller.lines.map(lineBody),
});

export class SellerOrderDetailBody extends SellerOrderBody {
  @ApiProperty({ type: [LabelledOrderLineBody] }) declare lines: LabelledOrderLineBody[];
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({ format: 'date-time', description: 'When the customer paid.' }) paidAt!: string;
}

/** One row of the seller Orders list: the seller order with the actions the caller may run. */
export class SellerOrderListItemBody extends SellerOrderDetailBody {
  @ApiProperty({
    type: [String],
    enum: [
      'open',
      'packing-slip',
      'copy-number',
      'accept',
      'reject',
      'ready',
      'hand-over',
      'mark-delivered',
      'report-unavailable',
    ],
    description: ACTIONS_DESCRIPTION,
  })
  actions!: string[];
}

export class SellerOrderRefundLineBody {
  @ApiProperty({ format: 'uuid' }) orderLineId!: string;
  @ApiProperty() quantity!: number;
}

export class SellerOrderRefundBody {
  @ApiProperty({ format: 'uuid' }) refundId!: string;
  @ApiProperty({
    enum: ['admin', 'seller', 'customer', 'system'],
    description:
      'seller: units the shop marked unavailable, or its rejection. customer: the buyer cancelled ' +
      'it. system: the platform cancelled it because the shop did not answer in time.',
  })
  requestedBy!: string;
  @ApiProperty({
    enum: ['pending', 'succeeded', 'failed'],
    description: 'failed: nothing went back and the units count as not refunded.',
  })
  state!: string;
  @ApiProperty({ enum: REFUND_REASONS }) reason!: string;
  @ApiProperty({ type: MoneyView, description: 'Given back to the customer, tax included.' })
  amount!: MoneyView;
  @ApiProperty({ type: MoneyView, nullable: true, description: 'The shipping part, if any.' })
  shipping!: MoneyView | null;
  @ApiProperty({ type: [SellerOrderRefundLineBody] }) lines!: SellerOrderRefundLineBody[];
  @ApiProperty({ format: 'date-time' }) requestedAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true }) settledAt!: string | null;
}

export class SellerOrderShipBody extends SellerOrderDetailBody {
  @ApiProperty({
    type: [SellerOrderRefundBody],
    description: 'Every refund of this seller order, oldest first, failed ones included.',
  })
  refunds!: SellerOrderRefundBody[];

  @ApiProperty({
    type: SellerOrderCustomerBody,
    nullable: true,
    description:
      "The customer as this shop knows them: the customer's code for the shop and first name " +
      'only, as on the Customers list. Never the delivery address, the full name, the phone or ' +
      'the email: the platform books the delivery. Null while the code is not given yet (it ' +
      'follows the payment) or when it could not be read.',
  })
  customer!: SellerOrderCustomerBody | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "The customer's note to this seller (plain text, 200 characters at most; escape it). " +
      'Null when none was written, on older orders, once the account was erased, once every ' +
      'unit is refunded, 30 days after delivery and 60 days after an undelivered shipment.',
  })
  buyerNote!: string | null;

  @ApiProperty({
    type: PickupStatusBody,
    nullable: true,
    description:
      'For a ready pickup order not collected yet: the tries left and whether it is locked. ' +
      'Never the code. Null for every other order.',
  })
  pickup!: PickupStatusBody | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'ISO instant: when the platform cancels a ready pickup its buyer has not collected. Null for ' +
      'every other order or when the automatic cancel is off.',
  })
  collectBy!: string | null;
  @ApiProperty({
    type: DeliveryDelayBody,
    nullable: true,
    description: 'The courier said it will be late; null when on time, over or not known.',
  })
  deliveryDelay!: DeliveryDelayBody | null;
}

export class SellerOrderCountsBody {
  @ApiProperty() toShip!: number;
  @ApiProperty({
    description:
      "The part of toShip that waits for the seller's answer (not accepted, not cancelled).",
  })
  awaitingAcceptance!: number;
  @ApiProperty({ description: 'The part of toShip accepted and not ready yet.' })
  preparing!: number;
  @ApiProperty({ description: 'The part of toShip marked ready and not handed over yet.' })
  ready!: number;
  @ApiProperty({
    description:
      'Cancelled orders (the Closed tab): rejected, expired, or cancelled by an admin or the buyer.',
  })
  cancelled!: number;
  @ApiProperty() shipped!: number;
  @ApiProperty() delivered!: number;
}

export class SellerOrderPageBody {
  @ApiProperty({ type: [SellerOrderListItemBody] }) sellerOrders!: SellerOrderListItemBody[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
  @ApiProperty({
    type: SellerOrderCountsBody,
    description: "The shop's paid orders per fulfilment step, whatever the page or filter.",
  })
  counts!: SellerOrderCountsBody;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Page mode `pages` only: how many orders match the filter. Null in `prev-next` and cursor mode.',
  })
  total!: number | null;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: ['pages', 'prev-next'],
    description: PAGING_DESCRIPTION,
  })
  paging!: 'pages' | 'prev-next' | null;
  @ApiProperty({
    type: Boolean,
    description: 'Whether a page after this one exists (cursor mode: whether nextCursor is set).',
  })
  hasNext!: boolean;
  @ApiProperty({ type: Number, nullable: true, description: 'Page mode only: this page, from 1.' })
  page!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Page mode only: rows per page.' })
  pageSize!: number | null;
}

export const sellerOrderDetailBody = (
  order: LabelledSellerOrderDetailView,
): SellerOrderDetailBody => ({
  ...sellerOrderBody(order),
  lines: order.lines.map(labelledLineBody),
  sellerOrderId: order.sellerOrderId,
  orderId: order.orderId,
  paidAt: order.paidAt.toString(),
});

const shipToBody = (shipTo: ShipTo | null): ShipToBody | null =>
  shipTo === null
    ? null
    : {
        recipientFirstName: shipTo.recipientFirstName,
        recipientLastName: shipTo.recipientLastName,
        phone: shipTo.phone,
        line1: shipTo.line1,
        line2: shipTo.line2,
        suburb: shipTo.suburb,
        region: shipTo.region,
        postcode: shipTo.postcode,
        deliveryNotes: shipTo.deliveryNotes,
        countryCode: shipTo.countryCode,
      };

export const sellerOrderShipBody = (order: LabelledSellerOrderShipView): SellerOrderShipBody => ({
  ...sellerOrderDetailBody(order),
  customer:
    order.customer === null
      ? null
      : { code: order.customer.code, firstName: order.customer.firstName },
  refunds: order.refunds.map((refund) => ({
    refundId: refund.refundId,
    requestedBy: refund.requestedBy,
    state: refund.state,
    reason: refund.reason,
    amount: moneyBody(refund.amount),
    shipping: refund.shipping === null ? null : moneyBody(refund.shipping),
    lines: refund.lines.map((line) => ({ orderLineId: line.orderLineId, quantity: line.quantity })),
    requestedAt: refund.requestedAt.toString(),
    settledAt: refund.settledAt?.toString() ?? null,
  })),
  // A seller reads its own note only (picked in the flow).
  buyerNote: order.buyerNote,
  pickup:
    order.pickup === null
      ? null
      : { attemptsLeft: order.pickup.attemptsLeft, locked: order.pickup.locked },
  collectBy: order.collectBy?.toString() ?? null,
  deliveryDelay: order.deliveryDelay === null ? null : deliveryDelayBody(order.deliveryDelay),
});

export const sellerOrderPageBody = (page: SellerOrderListView): SellerOrderPageBody => ({
  sellerOrders: page.sellerOrders.map((order) => ({
    ...sellerOrderDetailBody(order),
    actions: [...order.actions],
  })),
  nextCursor: page.nextCursor,
  counts: { ...page.counts },
  total: page.paging?.total ?? null,
  paging: page.paging?.mode ?? null,
  hasNext: page.paging?.hasNext ?? page.nextCursor !== null,
  page: page.paging?.page ?? null,
  pageSize: page.paging?.pageSize ?? null,
});

export const orderBody = (order: OrderView): OrderBody => ({
  orderId: order.orderId,
  reference: order.reference,
  status: order.status,
  cancelReason: order.cancelReason,
  paymentState: order.paymentState,
  total: moneyBody(order.total),
  storeCredit: moneyBody(order.storeCredit),
  cardAmount: moneyBody(order.cardAmount),
  tax: order.tax === null ? null : moneyBody(order.tax),
  createdAt: order.createdAt.toString(),
  confirmedAt: order.confirmedAt?.toString() ?? null,
  cancelledAt: order.cancelledAt?.toString() ?? null,
  payBy: order.payBy?.toString() ?? null,
  sellerOrders: order.sellerOrders.map(sellerOrderBody),
});

export const ownPickupCodeBody = (view: OwnPickupCodeView): OwnPickupCodeBody => ({
  sellerId: view.sellerId,
  code: view.code,
  attemptsLeft: view.attemptsLeft,
  locked: view.locked,
});

export const ownPickupAddressesBody = (
  views: readonly OwnPickupAddressView[],
): OwnPickupAddressesBody => ({
  pickupAddresses: views.map(({ sellerId, lines }) => ({
    sellerId,
    lines: lines === null ? null : [...lines],
  })),
});

const ownSellerOrderBody = (seller: LabelledSellerOrderView): OwnSellerOrderBody => ({
  ...sellerOrderBody(seller),
  sellerOrderId: seller.sellerOrderId,
  storeName: seller.storeName,
  lines: seller.lines.map(labelledLineBody),
});

/** One of the customer's own orders in their list, with product and store names. */
export const ownListOrderBody = (order: LabelledOrderView): OwnOrderListItemBody => ({
  ...orderBody(order),
  sellerOrders: order.sellerOrders.map(ownSellerOrderBody),
});

export const ownOrderBody = (order: LabelledOwnOrderView): OwnOrderBody => ({
  ...orderBody(order),
  sellerOrders: order.sellerOrders.map(ownSellerOrderBody),
  shipTo: shipToBody(order.shipTo),
  sellerNotes: { ...(order.shipTo?.sellerNotes ?? {}) },
  pickupCodes: order.pickupCodes.map(ownPickupCodeBody),
  pickupDeadlines: order.pickupDeadlines.map(({ sellerId, collectBy }) => ({
    sellerId,
    collectBy: collectBy.toString(),
  })),
  trackingLinks: order.trackingLinks.map((link) => ({
    sellerOrderId: link.sellerOrderId,
    sellerId: link.sellerId,
    url: link.url,
  })),
  deliveryDelays: order.deliveryDelays.map((delay) => ({
    sellerOrderId: delay.sellerOrderId,
    sellerId: delay.sellerId,
    ...deliveryDelayBody(delay),
  })),
});

export const adminOrderBody = (order: LabelledAdminOrderView): AdminOrderBody => ({
  ...orderBody(order),
  accountId: order.accountId,
  customer:
    order.customer === null
      ? null
      : { displayName: order.customer.displayName, email: order.customer.email },
  paymentIntentId: order.paymentIntentId,
  taxStrategyId: order.taxStrategyId,
  sellerOrders: order.sellerOrders.map((seller) => ({
    ...sellerOrderBody(seller),
    sellerOrderId: seller.sellerOrderId,
    shippingGross: seller.shippingGross === null ? null : moneyBody(seller.shippingGross),
    storeName: seller.storeName,
    lines: seller.lines.map(labelledLineBody),
  })),
});

export const adminOrderPageBody = (page: AdminOrderListView): AdminOrderPageBody => ({
  ...pageBody(page, (order: AdminOrderListRow) => ({
    ...adminOrderBody(order),
    actions: [...order.actions],
    parts: order.parts.map((part) => ({
      sellerOrderId: part.sellerOrderId,
      reference: part.reference,
      sellerId: part.sellerId,
      storeName: part.storeName,
      stage: part.stage,
      deliveryMethod: part.deliveryMethod,
      deliveryAttention: part.deliveryAttention,
      costOverCap: part.costOverCap,
      acceptBy: part.acceptBy?.toString() ?? null,
      collectBy: part.collectBy?.toString() ?? null,
    })),
    nextDeadline: order.nextDeadline?.toString() ?? null,
  })),
  stages: { ...page.stages },
  counts: { ...page.counts },
  total: page.paging?.total ?? null,
  paging: page.paging?.mode ?? null,
  hasNext: page.paging?.hasNext ?? page.nextCursor !== null,
  page: page.paging?.page ?? null,
  pageSize: page.paging?.pageSize ?? null,
  searchCapped: page.searchCapped,
  searchScope: page.searchScope,
});

export const pageBody = <V, B>(
  page: OrderPageView<V>,
  map: (order: V) => B,
): { orders: B[]; nextCursor: string | null } => ({
  orders: page.orders.map(map),
  nextCursor: page.nextCursor,
});

export class DeliveryQuoteRequest {
  @ApiProperty({
    format: 'uuid',
    description: "The id of one of the customer's own addresses (GET /customers/me/addresses).",
  })
  addressId!: string;
}

export class DeliveryPriceBody {
  @ApiProperty({
    enum: ['free', 'quoted', 'no-fleet', 'failed'],
    description:
      'free: an in-person pickup. quoted: the price below, held until validUntil. no-fleet: no ' +
      'courier can carry this order the way it is asked. failed: no courier gave a price now; ' +
      'ask again.',
  })
  state!: string;
  @ApiProperty({
    required: false,
    format: 'uuid',
    description: 'Send it back in checkout as `deliveryMethods.<sellerId>.quoteId`.',
  })
  quoteId?: string;
  @ApiProperty({
    required: false,
    type: MoneyView,
    description: 'What the buyer pays for delivery, tax included.',
  })
  total?: MoneyView;
  @ApiProperty({
    required: false,
    type: MoneyView,
    description: 'The tax inside `total`, to show apart (the Market tax strategy, never fixed).',
  })
  tax?: MoneyView;
  @ApiProperty({ required: false, description: 'The tax rate of `tax` in basis points.' })
  taxRateBps?: number;
  @ApiProperty({ required: false, nullable: true, type: Number })
  etaMinutes?: number | null;
  @ApiProperty({ required: false, format: 'date-time' }) validUntil?: string;
}

export class DeliveryMethodOptionBody {
  @ApiProperty({ enum: ['pickup', 'instant', 'same_day', 'scheduled'] }) method!: string;
  @ApiProperty({ description: 'False: show the method disabled with the reason.' })
  available!: boolean;
  @ApiProperty({
    nullable: true,
    type: String,
    enum: ['seller-unsupported', 'past-cut-off', 'no-pickup-address'],
    description:
      'Why the method cannot be chosen. A method the Market switched off, and instant or same ' +
      "day outside the seller's business hours while acceptance is Manual, are not listed at all.",
  })
  reason!: string | null;
  @ApiProperty({ nullable: true, type: DeliveryPriceBody })
  price!: DeliveryPriceBody | null;
}

export class OpenTimeBody {
  @ApiProperty({ format: 'date-time' }) start!: string;
  @ApiProperty({ format: 'date-time' }) end!: string;
}

export class SellerDeliveryOptionsBody {
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ description: "The seller's IANA zone: same-day and scheduled use its clock." })
  zone!: string;
  @ApiProperty({ example: '12:00', description: 'Same-day orders close at this local time.' })
  sameDayCutoff!: string;
  @ApiProperty({ description: 'A scheduled window may start up to this many days ahead.' })
  scheduledDaysAhead!: number;
  @ApiProperty({ description: 'The length of a scheduled window, in minutes.' })
  scheduledWindowMinutes!: number;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The postcode where a pickup is collected (never the street); null: no pickup.',
  })
  pickupPostcode!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description:
      'The earliest start of a scheduled window the buyer may pick, so the seller has the whole ' +
      'acceptance time before the window opens; null: no limit (acceptance is Automatic).',
  })
  earliestWindowStart!: string | null;
  @ApiProperty({
    nullable: true,
    type: [OpenTimeBody],
    description:
      'The stretches of time a scheduled window must lie whole inside, from now to the last day on ' +
      "offer (the store's opening hours, without its pauses and closed days); null: no limit.",
  })
  scheduledOpenTimes!: OpenTimeBody[] | null;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description:
      'From when a pickup order placed now can be collected, by the opening hours, the preparation ' +
      'time and the status of the store: an estimate, not a promise; null: nothing to say.',
  })
  collectFrom!: string | null;
  @ApiProperty({ type: [DeliveryMethodOptionBody] }) methods!: DeliveryMethodOptionBody[];
}

export class DeliveryQuotesView {
  @ApiProperty({ type: [SellerDeliveryOptionsBody] }) sellers!: SellerDeliveryOptionsBody[];
}

const priceBody = (price: MethodPrice): DeliveryPriceBody =>
  price.state === 'quoted'
    ? {
        state: 'quoted',
        quoteId: price.price.quoteId,
        total: moneyBody(price.price.total),
        tax: moneyBody(price.price.tax),
        taxRateBps: price.price.taxRateBps,
        etaMinutes: price.price.etaMinutes,
        validUntil: price.price.validUntil,
      }
    : { state: price.state };

export const deliveryQuotesBody = (
  sellers: readonly SellerDeliveryOptions[],
): DeliveryQuotesView => ({
  sellers: sellers.map((seller) => ({
    sellerId: seller.sellerId,
    zone: seller.availability.zone,
    sameDayCutoff: seller.availability.sameDayCutoff,
    scheduledDaysAhead: seller.availability.scheduledDaysAhead,
    scheduledWindowMinutes: seller.availability.scheduledWindowMinutes,
    pickupPostcode: seller.pickupPostcode,
    earliestWindowStart: seller.earliestWindowStart,
    scheduledOpenTimes:
      seller.scheduledOpenTimes?.map(({ start, end }) => ({ start, end })) ?? null,
    collectFrom: seller.collectFrom,
    // A method the Market switched off, or a fast method outside the seller's business hours while
    // acceptance is Manual (owner decision of 30 Nov 2026), is not part of the answer; neither is
    // what the store's hours or status close (ADR-0064, ADR-0069).
    methods: seller.availability.methods
      .filter(
        (entry) => entry.reason !== 'platform-off' && entry.reason !== 'outside-business-hours',
      )
      .map((entry) => {
        const price =
          entry.method === 'pickup'
            ? entry.available
              ? ({ state: 'free' } as const)
              : null
            : entry.available
              ? (seller.prices[entry.method] ?? null)
              : null;
        return {
          method: entry.method,
          available: entry.available,
          reason: entry.reason,
          price:
            price === null ? null : price.state === 'free' ? { state: 'free' } : priceBody(price),
        };
      }),
  })),
});

const INSTANT_OR_NULL = { type: String, nullable: true, format: 'date-time' } as const;

/** What makes the seller panel ring (panel sound, phase 1): counts and times, never an order. */
export class SellerWaitingOrdersBody {
  @ApiProperty({
    enum: ['manual', 'automatic'],
    description: "The Market's acceptance mode; in `automatic` new orders do not wait.",
  })
  acceptance!: 'manual' | 'automatic';
  @ApiProperty({ description: 'Paid orders waiting for an answer, their deadline not passed.' })
  waiting!: number;
  @ApiProperty({
    description:
      'Those that ring repeatedly now: instant and same_day always, scheduled and pickup only ' +
      "inside business hours in the seller's zone.",
  })
  repeating!: number;
  @ApiProperty({ ...INSTANT_OR_NULL, description: 'The soonest answer deadline of `waiting`.' })
  nearestAcceptBy!: string | null;
  @ApiProperty({
    ...INSTANT_OR_NULL,
    description:
      "From when the reminder sounds: the Market's reminder time before the soonest deadline of " +
      '`repeating`. Null when nothing repeats or the reminder is off.',
  })
  remindFrom!: string | null;
  @ApiProperty({ ...INSTANT_OR_NULL, description: 'When the newest of `waiting` was paid.' })
  newestPaidAt!: string | null;
  @ApiProperty({ type: String, format: 'date-time', description: "The server's clock." })
  now!: string;
}

export const sellerWaitingOrdersBody = (view: WaitingOrdersView): SellerWaitingOrdersBody => ({
  acceptance: view.manual ? 'manual' : 'automatic',
  waiting: view.waiting,
  repeating: view.repeating,
  nearestAcceptBy: view.nearestAcceptBy?.toString() ?? null,
  remindFrom: view.remindFrom?.toString() ?? null,
  newestPaidAt: view.newestPaidAt?.toString() ?? null,
  now: view.now.toString(),
});
