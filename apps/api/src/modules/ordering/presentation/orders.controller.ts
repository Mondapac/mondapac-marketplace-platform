import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import { subtractMoney } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { DeliveryQuotes } from '../application/use-cases/delivery-quotes.use-case';
import { CountOwnOrders } from '../application/use-cases/count-own-orders.use-case';
import { ListOrders } from '../application/use-cases/list-orders.use-case';
import { RegeneratePickupCode } from '../application/use-cases/regenerate-pickup-code.use-case';
import { CustomerCancelSellerOrder } from '../application/use-cases/customer-cancel-seller-order.use-case';
import { PayByCard } from '../application/use-cases/pay-by-card.use-case';
import { CheckoutSummaryOf } from '../application/use-cases/checkout-summary.use-case';
import { ViewOrder } from '../application/use-cases/view-order.use-case';
import { ViewPickupAddresses } from '../application/use-cases/view-pickup-addresses.use-case';
import { ViewOwnSavings } from '../application/use-cases/view-own-savings.use-case';
import { ViewOrderInvoices } from '../application/use-cases/view-order-invoices.use-case';
import { ViewOrderDocument } from '../application/use-cases/view-order-document.use-case';
import { InvoicesBody, invoicesBody } from './invoices.dto';
import { OrderDocumentBody, orderDocumentBody } from './documents.dto';
import { clientAddressFrom } from '../../../platform/http/client-address';
import { clientOriginOf } from '../../../platform/rate-limit/client-origin';
import {
  closedBody,
  codeAnswerBody,
  couponOfferBody,
  creditBody,
  moneyBody,
  refusal,
} from './http-answers';
import { PartCancelBody, partCancelBody } from './refunds.dto';
import {
  CardPaymentStartedView,
  CheckoutSummaryRequest,
  CheckoutSummaryView,
  DeliveryQuoteRequest,
  DeliveryQuotesView,
  deliveryQuotesBody,
  OrderPageBody,
  OwnOrderBody,
  OwnPickupAddressesBody,
  OwnPickupCodeBody,
  PayByCardRequest,
  ownListOrderBody,
  ownOrderBody,
  ownPickupAddressesBody,
  ownPickupCodeBody,
  pageBody,
  OwnOrderTabCountsBody,
  OwnSavingsBody,
  ownSavingsBody,
} from './orders.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };

/** The `limit` query: absent is the default; anything else must be a whole number in range. */
const parseLimit = (value: unknown): number | undefined =>
  value === undefined
    ? undefined
    : typeof value === 'string' && /^[0-9]{1,6}$/.test(value)
      ? Number(value)
      : -1;

/**
 * The signed-in customer's checkout and orders over HTTP. A thin adapter: the customer comes from
 * the session, never from the body; one use case does the work behind its gate. Every answer is
 * `no-store`.
 */
@ApiTags('ordering')
@RoutePopulation('customer')
@ReadsSession()
@Controller('orders')
export class OrdersController {
  readonly #logger = new Logger('OrdersController');

  constructor(
    private readonly pay: PayByCard,
    private readonly summary: CheckoutSummaryOf,
    private readonly quotes: DeliveryQuotes,
    private readonly view: ViewOrder,
    private readonly list: ListOrders,
    private readonly countOwn: CountOwnOrders,
    private readonly viewSavings: ViewOwnSavings,
    private readonly documentOf: ViewOrderDocument,
    private readonly invoicesOf: ViewOrderInvoices,
    private readonly regenerate: RegeneratePickupCode,
    private readonly cancelPart: CustomerCancelSellerOrder,
    private readonly pickupAddresses: ViewPickupAddresses,
  ) {}

  @Post('delivery-quotes')
  @HttpCode(200)
  @ApiOperation({
    summary: "The delivery methods and prices of the customer's basket for a saved address",
    description:
      'For each seller of the basket: the delivery methods open now (or the reason one is not), ' +
      'the price of each delivering method (the courier quote plus the Market margin, tax ' +
      'included, with the tax apart), the scheduled-window facts and the pickup postcode. The ' +
      'prices are stored on the server and held for ten minutes; send the `quoteId` back in ' +
      'checkout. The client never sends a price. Only the postcode, suburb and region of the ' +
      'saved address reach a courier.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: DeliveryQuoteRequest })
  @ApiOkResponse({ type: DeliveryQuotesView })
  @ApiBadRequestResponse({
    ...ERROR,
    description: 'validation.failed (addressId required or format)',
  })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'ordering.cart-not-ready (details.sellers) or conflict.retry',
  })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description:
      'ordering.address-not-found, ordering.outside-delivery-area, ordering.cart-empty or ' +
      'ordering.cart-not-purchasable',
  })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'ordering.check-unavailable or access.unavailable',
  })
  async deliveryQuotes(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['addressId']);
    if (invalid !== null) throw this.refused(invalid, context);
    const { addressId } = body as { addressId?: unknown };
    const result = await this.quotes.execute(context, { addressId });
    this.log('ordering.delivery-quotes-route', context, result.ok ? 'quoted' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return deliveryQuotesBody(result.value);
  }

  @Post('summary')
  @HttpCode(200)
  @ApiOperation({
    summary: 'What Pay would charge now: the priced checkout, with nothing reserved or charged',
    description:
      'Prices the cart exactly as POST /orders/pay does (the address, the delivery choices and ' +
      'their quotes, the discounts promotions gives now, the tax) and stops before the stock ' +
      'hold: nothing is reserved, stored or charged. Show these figures on the checkout page and ' +
      'send `total` back as the expectedTotal of Pay (BUG-054: a discount the cart does not ' +
      'show). Each ask counts on its own counter (30 per ten minutes), apart from the ' +
      'attempts of Pay, so asking often never throttles Pay. Without addressId it prices the ' +
      'goods only, for the cart (no delivery, no address, 60 per ten minutes on its own counter). ' +
      'A code that gives nothing does not refuse the ask: the cart is priced without it and ' +
      '`code` says why. Wrong codes are limited per customer and per address, together with Pay ' +
      '(10 and 30 per ten minutes); codes that work are not counted.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: CheckoutSummaryRequest })
  @ApiOkResponse({ type: CheckoutSummaryView })
  @ApiBadRequestResponse({
    ...ERROR,
    description: 'validation.failed (the fields of POST /orders/pay but the card)',
  })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'ordering.cart-not-ready, ordering.delivery-quote-changed, conflict.retry or ' +
      'ordering.payment-in-progress (Retry-After)',
  })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description: 'The address, delivery and cart refusals of POST /orders/pay',
  })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'request.throttled (Retry-After)' })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'ordering.check-unavailable or access.unavailable',
  })
  async checkoutSummary(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['addressId', 'deliveryMethods', 'code', 'postcode']);
    if (invalid !== null) throw this.refused(invalid, context);
    const { addressId, deliveryMethods, code, postcode } = body as Record<string, unknown>;
    const result = await this.summary.execute(context, {
      addressId,
      deliveryMethods,
      code,
      postcode,
      clientOrigin: clientOriginOf(clientAddressFrom(request)),
    });
    this.log('ordering.checkout-summary-route', context, result.ok ? 'priced' : result.error.code);
    if (!result.ok) {
      if (
        result.error.code === 'request.throttled' ||
        result.error.code === 'ordering.payment-in-progress'
      ) {
        response.setHeader('Retry-After', String(result.error.retryAfterSeconds));
      }
      throw refusal(result.error, context, this.#logger);
    }
    const {
      lines,
      freeDelivery,
      sellerFreeDelivery,
      discounts,
      code: answer,
      credit,
    } = result.value;
    const totals = result.value;
    return {
      items: moneyBody(totals.items),
      itemDiscount: moneyBody(totals.itemDiscount),
      delivery: moneyBody(totals.delivery),
      deliveryDiscount: moneyBody(totals.deliveryDiscount),
      tax: moneyBody(totals.tax),
      total: moneyBody(totals.total),
      lines: lines.map((line) => ({
        offerId: line.offerId,
        variantId: line.variantId,
        discount: moneyBody(line.discount),
        packDate: line.packDate,
      })),
      freeDelivery:
        freeDelivery === null
          ? null
          : {
              threshold: moneyBody(freeDelivery.threshold),
              remaining: moneyBody(freeDelivery.remaining),
              reached: freeDelivery.reached,
            },
      sellerFreeDelivery:
        sellerFreeDelivery === null
          ? null
          : sellerFreeDelivery.map((seller) => ({
              sellerId: seller.sellerId,
              threshold: moneyBody(seller.threshold),
              remaining: moneyBody(seller.remaining),
              reached: seller.reached,
            })),
      discounts: discounts.map((discount) => ({
        kind: discount.kind,
        sellerId: discount.sellerId,
        amount: moneyBody(discount.amount),
      })),
      gifts: totals.gifts.map((gift) => ({
        sellerId: gift.sellerId,
        productId: gift.productId,
        productName: gift.productName,
        state: gift.state,
        units: gift.units,
        remaining: gift.remaining === null ? null : moneyBody(gift.remaining),
        maxPrice: moneyBody(gift.maxPrice),
        selectedGoods: gift.selectedGoods,
      })),
      code: answer === null ? null : codeAnswerBody(answer),
      discountCodes: result.value.discountCodes,
      credit:
        credit === null
          ? null
          : {
              ...creditBody(credit),
              cardAmount: moneyBody(subtractMoney(totals.total, credit.usable)),
              confirmation: credit.needsConfirmation ? 'needed' : 'not-needed',
              lockedUntil: credit.lockedUntil?.toString() ?? null,
            },
      coupons: result.value.coupons?.map(couponOfferBody) ?? null,
    };
  }

  @Post('pay')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Pay by card: the cart becomes a pending order and the card is authorised',
    description:
      "Copies the chosen address of the customer's address book onto the order (a later change " +
      'of the address book never touches it) after checking the Market delivers to its ' +
      'postcode, keeps the optional note to each seller with it, reserves the stock for the ' +
      'whole cart, stores the order with its seller split, and authorises the card paid on the ' +
      'MondaPac page: send the ConfirmationToken of the Payment Element. The server ' +
      'prices everything again; the client never sends a price, fee, discount or tax. Visa and ' +
      'Mastercard only (read from Stripe, not from the client). The money is only held here ' +
      '(manual capture); the order is confirmed and captured when the signed Stripe event ' +
      'arrives. Store credit can pay a part, or the whole order: then no card is used, no ' +
      'ConfirmationToken is sent, and the order is confirmed a moment later all the same. A ' +
      'customer has a few attempts per ten minutes.',
  })
  @ApiHeader(CSRF)
  @ApiHeader({
    name: 'Campaign-Link',
    required: false,
    description:
      'The campaign link the site remembered for a buyer who agreed, <slug>.<unix seconds>. ' +
      'Statistics only; one that cannot be read is ignored.',
  })
  @ApiBody({ type: PayByCardRequest })
  @ApiOkResponse({ type: CardPaymentStartedView })
  @ApiBadRequestResponse({
    ...ERROR,
    description:
      'validation.failed (details.fields: confirmationToken required, format or invalid; ' +
      'expectedTotal required (with useCredit) or format; useCredit type; expectedCredit required or format; addressId required or format; sellerNotes type, range, format or ' +
      'length; deliveryMethods.<sellerId>.method, windowStart, windowEnd or quoteId; code format)',
  })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'ordering.price-changed (details.total: the total now; also when the discounts no longer ' +
      'held when they were redeemed, then the order was cancelled and nothing was charged), ' +
      'ordering.credit-changed (details.credit: available and usable now, or null when no store ' +
      'credit can be used; nothing was charged), ' +
      'ordering.credit-locked (details.until: the sign-in details changed lately, so no store ' +
      'credit before then; paying by card alone works), ordering.credit-confirmation-required ' +
      '(ask for a code at POST /identity/customer/credit-confirmation, verify it, then Pay again; ' +
      'nothing was charged and no credit held), ' +
      'ordering.stock-insufficient (details.lines), ordering.cart-not-ready (details.sellers: ' +
      'sellerId, reason below-minimum or check-unavailable, minimum), ' +
      'ordering.delivery-quote-changed (details.quotes: sellerId, quoteId, total, validUntil; ' +
      'the delivery price moved, nothing was charged), conflict.retry or ' +
      'ordering.payment-in-progress (an earlier card payment of the customer may still be ' +
      'running or holds the money; nothing was charged by this attempt; Retry-After; also the ' +
      'answer over the attempt limit while such a payment may hold money, BUG-046) or ' +
      'ordering.already-ordered (details.orderId: a paid order of the customer was placed from ' +
      'this cart, whose units are still in it; nothing was reserved or charged)',
  })
  @ApiResponse({
    status: 402,
    ...ERROR,
    description: 'ordering.card-declined: the bank refused the card; nothing was charged',
  })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description:
      'ordering.card-not-accepted (Visa and Mastercard only), ' +
      "ordering.address-not-found (not one of the customer's addresses), " +
      'ordering.outside-delivery-area (the Market does not deliver to its postcode), ' +
      'ordering.delivery-method-unavailable (details.methodSellerIds: the seller does not offer ' +
      'the chosen method), ordering.pickup-unavailable (details.methodSellerIds: the seller has ' +
      'no approved pickup address), ordering.discount-code-not-applied (details.reason: ' +
      'not-usable, ended, own-limit-reached, minimum-spend, no-saving or delivery-not-chosen, as in the summary; ' +
      'details.remaining: what is still to add for minimum-spend, else null), ordering.cart-empty or ordering.cart-not-purchasable (details.lineIndexes)',
  })
  @ApiTooManyRequestsResponse({
    ...ERROR,
    description:
      'request.throttled (Retry-After): over the attempt limit, or over the stock holds of the ' +
      'account or of this network address (inventory design 5.4), and no earlier card payment ' +
      'of the customer may hold money, so nothing has been charged',
  })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'ordering.check-unavailable, ordering.payment-unavailable or access.unavailable',
  })
  async payByCard(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, [
      'addressId',
      'sellerNotes',
      'deliveryMethods',
      'code',
      'confirmationToken',
      'expectedTotal',
      'useCredit',
      'expectedCredit',
    ]);
    if (invalid !== null) throw this.refused(invalid, context);
    const {
      addressId,
      sellerNotes,
      deliveryMethods,
      code,
      confirmationToken,
      expectedTotal,
      useCredit,
      expectedCredit,
    } = body as Record<string, unknown>;
    const campaignLink = request.headers['campaign-link'];
    const result = await this.pay.execute(context, {
      addressId,
      sellerNotes,
      deliveryMethods,
      code,
      confirmationToken,
      expectedTotal,
      useCredit,
      expectedCredit,
      clientOrigin: clientOriginOf(clientAddressFrom(request)),
      campaignLink: campaignLink === undefined ? null : String(campaignLink),
    });
    // Only the outcome: never the token, the secret or anything of the card.
    this.log(
      'ordering.pay-by-card-route',
      context,
      result.ok ? result.value.status : result.error.code,
    );
    if (!result.ok) {
      if (
        result.error.code === 'request.throttled' ||
        result.error.code === 'ordering.payment-in-progress'
      ) {
        response.setHeader('Retry-After', String(result.error.retryAfterSeconds));
      }
      throw refusal(result.error, context, this.#logger);
    }
    return {
      orderId: result.value.orderId,
      status: result.value.status,
      clientSecret: result.value.clientSecret,
      payBy: result.value.payBy.toString(),
      total: moneyBody(result.value.total),
    };
  }

  @Get()
  @ApiOperation({ summary: "The customer's own orders, newest first" })
  @ApiQuery({
    name: 'cursor',
    required: false,
    description: 'The `nextCursor` of the previous page.',
  })
  @ApiQuery({ name: 'limit', required: false, description: '1 to 100; default 25.' })
  @ApiOkResponse({ type: OrderPageBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async orders(
    @Call() context: CallContext,
    @Query('cursor') cursor: unknown,
    @Query('limit') limit: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, { cursor, limit: parseLimit(limit) });
    this.log('ordering.list-orders-route', context, result.ok ? 'listed' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return pageBody(result.value, ownListOrderBody);
  }

  @Get('counts')
  @ApiOperation({
    summary: "The customer's paid orders per Orders tab (all, in progress, delivered, cancelled)",
  })
  @ApiOkResponse({ type: OwnOrderTabCountsBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async orderCounts(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.countOwn.execute(context, {});
    this.log('ordering.count-own-orders-route', context, result.ok ? 'counted' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }

  @Get('savings')
  @ApiOperation({
    summary: 'What the customer saved this calendar year',
    description:
      "Since 1 January in the Market's time zone, on paid orders: discounts on goods, discounts on " +
      'delivery and promo store credit spent. Cancelled orders and refunded items are left out, and ' +
      'so is store credit from refunds. A part that cannot be read fails the whole answer (503).',
  })
  @ApiOkResponse({ type: OwnSavingsBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'access.unavailable or ordering.check-unavailable',
  })
  async savings(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewSavings.execute(context, {});
    this.log('ordering.view-own-savings-route', context, result.ok ? 'read' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return ownSavingsBody(result.value);
  }

  @Get(':orderId')
  @ApiOperation({ summary: "One of the customer's own orders" })
  @ApiParam({ name: 'orderId', format: 'uuid' })
  @ApiOkResponse({ type: OwnOrderBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiNotFoundResponse({
    ...ERROR,
    description: "ordering.order-not-found (also another customer's order)",
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async one(
    @Call() context: CallContext,
    @Param('orderId') orderId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, { orderId });
    this.log('ordering.view-order-route', context, result.ok ? 'read' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return ownOrderBody(result.value);
  }

  @Get(':orderId/pickup-addresses')
  @ApiOperation({
    summary: "Where the customer collects the pickup parts of one of the customer's own orders",
    description:
      'One entry per pickup part of a paid order that is not collected, cancelled or refunded in ' +
      "full yet; empty for any other order. The seller's approved address as it is now. Personal " +
      'data: never cache or log the answer.',
  })
  @ApiParam({ name: 'orderId', format: 'uuid' })
  @ApiOkResponse({ type: OwnPickupAddressesBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiNotFoundResponse({
    ...ERROR,
    description: "ordering.order-not-found (also another customer's order)",
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async pickupAddressesOf(
    @Call() context: CallContext,
    @Param('orderId') orderId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.pickupAddresses.execute(context, { orderId });
    this.log(
      'ordering.view-pickup-addresses-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return ownPickupAddressesBody(result.value);
  }

  @Get(':orderId/invoices')
  @ApiOperation({
    summary: "The invoices of one of the customer's own orders",
    description:
      'Own orders only. One invoice per shop, for its goods, issued shortly after the payment while ' +
      'invoices are open in the Market; an empty list when there is none.',
  })
  @ApiParam({ name: 'orderId', format: 'uuid' })
  @ApiOkResponse({ type: InvoicesBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiNotFoundResponse({
    ...ERROR,
    description: "ordering.order-not-found (also another customer's order)",
  })
  async invoices(
    @Call() context: CallContext,
    @Param('orderId') orderId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.invoicesOf.execute(context, { orderId });
    this.log('ordering.view-order-invoices-route', context, result.ok ? 'read' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return invoicesBody(result.value);
  }

  @Get(':orderId/document')
  @ApiOperation({
    summary: "The document of one of the customer's own paid orders",
    description:
      'Own orders only. Built from the values frozen at placement. An order confirmation (no number).',
  })
  @ApiParam({ name: 'orderId', format: 'uuid' })
  @ApiOkResponse({ type: OrderDocumentBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiNotFoundResponse({
    ...ERROR,
    description: "ordering.order-not-found (also another customer's order)",
  })
  @ApiConflictResponse({ ...ERROR, description: 'ordering.document-not-available (not paid)' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'access.unavailable',
  })
  async document(
    @Call() context: CallContext,
    @Param('orderId') orderId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.documentOf.execute(context, { orderId });
    this.log('ordering.view-order-document-route', context, result.ok ? 'read' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return orderDocumentBody(result.value);
  }

  @Post(':orderId/pickup/:sellerId/regenerate')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Get a new pickup code for one pickup part of an own order',
    description:
      'Own orders only. For a part the customer collects in person that the seller has marked ' +
      'ready and that is not collected yet: the old code stops working, the wrong-try count goes ' +
      'back to zero and a lock is lifted. The body is an empty JSON object. The new code is ' +
      'answered here, to the customer only.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'orderId', format: 'uuid' })
  @ApiParam({ name: 'sellerId', format: 'uuid' })
  @ApiBody({ schema: { type: 'object', additionalProperties: false } })
  @ApiOkResponse({ type: OwnPickupCodeBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({
    ...ERROR,
    description: "ordering.order-not-found (also another customer's order)",
  })
  @ApiConflictResponse({
    ...ERROR,
    description: 'ordering.fulfilment-conflict (not a ready pickup part, or already collected)',
  })
  async regeneratePickup(
    @Call() context: CallContext,
    @Param('orderId') orderId: string,
    @Param('sellerId') sellerId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body);
    if (invalid !== null) throw invalid;
    const result = await this.regenerate.execute(context, { orderId, sellerId });
    this.log(
      'ordering.regenerate-pickup-code-route',
      context,
      result.ok ? 'regenerated' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return ownPickupCodeBody(result.value);
  }

  @Post(':orderId/seller-orders/:sellerOrderId/cancel')
  @HttpCode(200)
  @ApiOperation({
    summary: "Cancel one shop's part of an own paid order, free of charge",
    description:
      'Own orders only. Until the shop marks its part ready the customer may cancel it: the part ' +
      'is refunded in full at once, shipping included, and the other shops of the order go on. ' +
      'From ready on it is 409 ordering.cancel-too-late. The body is an empty JSON object. Off ' +
      'while tax.refundCredit.enabled is (409 ordering.refund-disabled). Idempotent: a repeat ' +
      'answers the cancellation already made.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'orderId', format: 'uuid' })
  @ApiParam({ name: 'sellerOrderId', format: 'uuid' })
  @ApiBody({ schema: { type: 'object', additionalProperties: false } })
  @ApiOkResponse({ type: PartCancelBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({
    ...ERROR,
    description:
      "ordering.order-not-found (also another customer's order, or another order's part)",
  })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'ordering.cancel-too-late, ordering.seller-order-cancelled (cancelled another way), ' +
      'ordering.refund-disabled, ordering.refund-not-allowed, ordering.refund-in-progress or ' +
      'conflict.retry',
  })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description: 'ordering.refund-tax-unknown or ordering.refund-rejected',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'ordering.refund-tax-unavailable or access.unavailable',
  })
  async cancelSellerOrder(
    @Call() context: CallContext,
    @Param('orderId') orderId: string,
    @Param('sellerOrderId') sellerOrderId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body);
    if (invalid !== null) throw invalid;
    const result = await this.cancelPart.execute(context, { orderId, sellerOrderId });
    this.log(
      'ordering.customer-cancel-seller-order-route',
      context,
      result.ok ? 'cancelled' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return partCancelBody(result.value);
  }

  private refused(error: HttpException, context: CallContext): HttpException {
    this.log('ordering.checkout-route', context, 'refused-before-use-case');
    return error;
  }

  private log(msg: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
