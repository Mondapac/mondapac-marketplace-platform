import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  Logger,
  Param,
  Post,
  Put,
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
  ApiServiceUnavailableResponse,
  ApiTooManyRequestsResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext, Money } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { clientAddressFrom } from '../../../platform/http/client-address';
import { clientOriginOf } from '../../../platform/rate-limit/client-origin';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import type {
  CartView,
  GuestCookie,
  LineDisplay,
  LineWritten,
} from '../application/use-cases/view-cart.use-case';
import { AddGuestItem } from '../application/use-cases/add-guest-item.use-case';
import { AddItem } from '../application/use-cases/add-item.use-case';
import { MergeGuestCart } from '../application/use-cases/merge-guest-cart.use-case';
import { RemoveGuestItem } from '../application/use-cases/remove-guest-item.use-case';
import { RemoveItem } from '../application/use-cases/remove-item.use-case';
import { SetGuestLineQuantity } from '../application/use-cases/set-guest-line-quantity.use-case';
import { SetLineQuantity } from '../application/use-cases/set-line-quantity.use-case';
import { ViewCart } from '../application/use-cases/view-cart.use-case';
import { ViewGuestCart } from '../application/use-cases/view-guest-cart.use-case';
import { MoveSavedToCart } from '../application/use-cases/move-saved-to-cart.use-case';
import { RemoveSaved } from '../application/use-cases/remove-saved.use-case';
import { SaveForLater } from '../application/use-cases/save-for-later.use-case';
import { ViewSaved, type SavedItemView } from '../application/use-cases/view-saved.use-case';
import {
  AddItemRequest,
  CartViewBody,
  LineWrittenView,
  MergedView,
  RemovedView,
  SaveForLaterRequest,
  SavedListView,
  SavedView,
  SetQuantityRequest,
} from './cart.dto';
import { clearedGuestCookie, guestCookie, guestTokenOf } from './guest-cookie';
import { closedBody, fail } from './http-answers';

/** The HTTP status of each refusal of the cart routes. */
export const CART_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'cart.line-not-found': 404,
  'cart.saved-not-found': 404,
  'cart.saved-full': 422,
  'cart.offer-not-purchasable': 422,
  'cart.too-many-lines': 422,
  'conflict.stale': 409,
  'request.throttled': 429,
  'cart.check-unavailable': 503,
});

const CSRF = {
  name: CSRF_HEADER,
  required: false,
  description: 'The CSRF token of the session; required for a signed-in customer on a write',
};
const ERROR = { type: Object };

const money = (value: Money) => ({ amount: value.amount.toString(), currency: value.currency });

const displayBody = (display: LineDisplay | null) =>
  display === null
    ? null
    : {
        productId: display.productId,
        productName: display.productName,
        variantLabel: display.variantLabel,
        imageId: display.imageId,
        categoryId: display.categoryId,
      };

const viewBody = (view: CartView) => ({
  groups: view.groups.map((group) => ({
    sellerId: group.sellerId,
    sellerName: group.sellerName,
    storeSlug: group.storeSlug,
    logo:
      group.storeLogo === null
        ? null
        : {
            id: group.storeLogo.id,
            width: group.storeLogo.width,
            height: group.storeLogo.height,
          },
    subtotal: group.subtotal === null ? null : money(group.subtotal),
    minimumOrder: {
      state: group.minimumOrder.state,
      minimum: group.minimumOrder.minimum === null ? null : money(group.minimumOrder.minimum),
    },
    lines: group.lines.map((line) => ({
      lineId: line.lineId,
      offerId: line.offerId,
      variantId: line.variantId,
      quantity: line.quantity,
      state: line.state,
      reason: line.reason,
      unitPrice: line.unitPrice === null ? null : money(line.unitPrice),
      previousPrice: line.priceChanged === null ? null : money(line.priceChanged.previous),
      availability: line.availability,
      display: displayBody(line.display),
    })),
  })),
  lineCount: view.lineCount,
  includedTax: view.includedTax === null ? null : money(view.includedTax),
  discount: view.discount === null ? null : money(view.discount),
});

/**
 * The cart over HTTP (cart design 6): a signed-in customer's cart or a guest's, chosen by the
 * session. A thin adapter: the customer comes from the session and the guest from the
 * `__Host-cart-guest-<market>` cookie, never from the body; one use case does the work behind its
 * gate. Every answer is `no-store`. The guest cookie is set or cleared only on a success.
 */
@ApiTags('cart')
@RoutePopulation('customer')
@Controller('cart')
export class CartController {
  readonly #logger = new Logger('CartController');

  constructor(
    private readonly viewAccount: ViewCart,
    private readonly viewGuest: ViewGuestCart,
    private readonly addAccount: AddItem,
    private readonly addGuest: AddGuestItem,
    private readonly setAccount: SetLineQuantity,
    private readonly setGuest: SetGuestLineQuantity,
    private readonly removeAccount: RemoveItem,
    private readonly removeGuest: RemoveGuestItem,
    private readonly merge: MergeGuestCart,
    private readonly viewSaved: ViewSaved,
    private readonly saveLater: SaveForLater,
    private readonly moveSaved: MoveSavedToCart,
    private readonly removeSaved: RemoveSaved,
  ) {}

  @Get('saved')
  @ReadsSession()
  @ApiOperation({
    summary: "The signed-in customer's saved-for-later list, newest first",
    description:
      'Each item with its current price and stock state, checked like a cart line. A guest keeps ' +
      'its list in the browser, so this route needs a session.',
  })
  @ApiOkResponse({ type: SavedListView })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async saved(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    const result = await this.viewSaved.execute(context, {});
    return this.answer('cart.view-saved', context, response, result, (items) => ({
      body: { items: items.map(savedBody) },
      cookie: null,
    }));
  }

  @Post('saved')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Move a line of the cart to the saved-for-later list',
    description:
      'The line leaves the cart and the sell unit is saved, or neither. A unit already saved ' +
      'moves to the top. At most 100 items.',
  })
  @ApiHeader({ ...CSRF, required: true })
  @ApiBody({ type: SaveForLaterRequest })
  @ApiOkResponse({ type: SavedView })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'cart.line-not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'conflict.stale' })
  @ApiUnprocessableEntityResponse({ ...ERROR, description: 'cart.saved-full' })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  async save(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const input = closedBody(request, body, ['lineId']);
    if (input instanceof HttpException) throw this.refused('cart.save-for-later', context, input);
    const result = await this.saveLater.execute(context, { lineId: input.lineId });
    return this.answer('cart.save-for-later', context, response, result, (value) => ({
      body: { savedId: value.savedId },
      cookie: null,
    }));
  }

  @Post('saved/:savedId/move-to-cart')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Move a saved item back to the cart, one of it',
    description:
      'Adds through the same checks as POST /cart/items; a refused add leaves the item saved.',
  })
  @ApiHeader({ ...CSRF, required: true })
  @ApiParam({ name: 'savedId', format: 'uuid' })
  @ApiOkResponse({ type: LineWrittenView })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'cart.saved-not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'conflict.stale' })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description: 'cart.offer-not-purchasable (details.reason) or cart.too-many-lines',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'cart.check-unavailable or access.unavailable',
  })
  async moveToCart(
    @Call() context: CallContext,
    @Param('savedId') savedId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.moveSaved.execute(context, { savedId });
    return this.answer('cart.move-saved-to-cart', context, response, result, written);
  }

  @Delete('saved/:savedId')
  @ReadsSession()
  @ApiOperation({ summary: 'Remove an item from the saved-for-later list' })
  @ApiHeader({ ...CSRF, required: true })
  @ApiParam({ name: 'savedId', format: 'uuid' })
  @ApiOkResponse({ type: RemovedView })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'cart.saved-not-found' })
  async unsave(
    @Call() context: CallContext,
    @Param('savedId') savedId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.removeSaved.execute(context, { savedId });
    return this.answer('cart.remove-saved', context, response, result, () => ({
      body: { removed: true as const },
      cookie: null,
    }));
  }

  @Get()
  @ReadsSession()
  @ApiOperation({ summary: 'The cart, grouped by seller, with the current price and stock state' })
  @ApiOkResponse({ type: CartViewBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'session.invalid' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async view(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result =
      context.actor.kind === 'authenticated'
        ? await this.viewAccount.execute(context, {})
        : await this.viewGuest.execute(context, {
            token: guestTokenOf(request.headers.cookie, context.market.marketId),
          });
    return this.answer('cart.view', context, response, result, (view) => ({
      body: viewBody(view),
      cookie: view.cookie,
    }));
  }

  @Post('items')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Add a sell unit to the cart',
    description:
      'Adds to an existing line. The quantity is limited to the Market maximum or what is left; ' +
      'clamped says which. A guest cart is created by the first add.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: AddItemRequest })
  @ApiOkResponse({ type: LineWrittenView })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ ...ERROR, description: 'conflict.stale' })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description: 'cart.offer-not-purchasable (details.reason) or cart.too-many-lines',
  })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    ...ERROR,
    description: 'request.throttled (guest; details.retryAfterSeconds, Retry-After)',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'cart.check-unavailable or access.unavailable',
  })
  async add(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const input = closedBody(request, body, ['offerId', 'variantId', 'quantity']);
    if (input instanceof HttpException) throw this.refused('cart.add-item', context, input);
    const args = {
      offerId: input.offerId as string,
      variantId: input.variantId as string,
      quantity: input.quantity as number,
    };
    const result =
      context.actor.kind === 'authenticated'
        ? await this.addAccount.execute(context, args)
        : await this.addGuest.execute(context, {
            ...args,
            token: guestTokenOf(request.headers.cookie, context.market.marketId),
            origin: clientOriginOf(clientAddressFrom(request)),
          });
    return this.answer('cart.add-item', context, response, result, written);
  }

  @Put('items/:lineId')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Set the quantity of one line' })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'lineId', format: 'uuid' })
  @ApiBody({ type: SetQuantityRequest })
  @ApiOkResponse({ type: LineWrittenView })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiNotFoundResponse({ ...ERROR, description: 'cart.line-not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'conflict.stale' })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  async setQuantity(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('lineId') lineId: string,
    @Body() body: unknown,
  ) {
    const input = closedBody(request, body, ['quantity']);
    if (input instanceof HttpException)
      throw this.refused('cart.set-line-quantity', context, input);
    const args = { lineId, quantity: input.quantity as number };
    const result =
      context.actor.kind === 'authenticated'
        ? await this.setAccount.execute(context, args)
        : await this.setGuest.execute(context, {
            ...args,
            token: guestTokenOf(request.headers.cookie, context.market.marketId),
            origin: clientOriginOf(clientAddressFrom(request)),
          });
    return this.answer('cart.set-line-quantity', context, response, result, written);
  }

  @Delete('items/:lineId')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Remove one line' })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'lineId', format: 'uuid' })
  @ApiOkResponse({ type: RemovedView })
  @ApiNotFoundResponse({ ...ERROR, description: 'cart.line-not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'conflict.stale' })
  async remove(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('lineId') lineId: string,
  ) {
    const result =
      context.actor.kind === 'authenticated'
        ? await this.removeAccount.execute(context, { lineId })
        : await this.removeGuest.execute(context, {
            lineId,
            token: guestTokenOf(request.headers.cookie, context.market.marketId),
            origin: clientOriginOf(clientAddressFrom(request)),
          });
    return this.answer('cart.remove-item', context, response, result, (value) => ({
      body: { removed: true as const },
      cookie: value.cookie,
    }));
  }

  @Post('merge')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Merge the guest cart of this browser into the signed-in customer cart',
    description:
      'Call right after sign-in. The guest cookie is read from the request and always cleared. ' +
      'No guest cart, an expired one or one already merged is a successful no-op.',
  })
  @ApiHeader({ ...CSRF, required: true })
  @ApiOkResponse({ type: MergedView })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ ...ERROR, description: 'conflict.stale' })
  async mergeGuest(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.merge.execute(context, {
      guestToken: guestTokenOf(request.headers.cookie, context.market.marketId),
    });
    return this.answer('cart.merge-guest-cart', context, response, result, (value) => ({
      body: { merged: value.merged, clamped: value.clamped, notAdded: value.notAdded },
      cookie: value.cookie,
    }));
  }

  private answer<T, B>(
    operation: string,
    context: CallContext,
    response: Response,
    result:
      | { readonly ok: true; readonly value: T }
      | { readonly ok: false; readonly error: { readonly code: string } },
    shape: (value: T) => { body: B; cookie: GuestCookie | null },
  ): B {
    response.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      throw this.refused(operation, context, this.refusal(result.error, context, response));
    }
    const { body, cookie } = shape(result.value);
    if (cookie !== null) {
      response.append(
        'Set-Cookie',
        cookie.action === 'set'
          ? guestCookie(context.market.marketId, cookie.token)
          : clearedGuestCookie(context.market.marketId),
      );
    }
    this.#logger.log({
      msg: operation,
      outcome: 'ok',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return body;
  }

  /** Logs the outcome code (never a body, an id or a token) and returns the exception to throw. */
  private refused(operation: string, context: CallContext, exception: HttpException) {
    const code = (exception.getResponse() as { code: string }).code;
    this.#logger[exception.getStatus() >= 500 ? 'warn' : 'log']({
      msg: operation,
      outcome: code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return exception;
  }

  private refusal(
    error: {
      readonly code: string;
      readonly fields?: unknown;
      readonly reason?: unknown;
      readonly retryAfterSeconds?: number;
    },
    context: CallContext,
    response: Response,
  ): HttpException {
    const status =
      CART_STATUS[error.code] ??
      ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS];
    if (status === undefined) {
      this.#logger.error({
        msg: 'cart.unmapped-refusal',
        code: error.code,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return fail(500, 'internal');
    }
    if (error.fields !== undefined) return fail(status, error.code, { fields: error.fields });
    if (error.reason !== undefined) return fail(status, error.code, { reason: error.reason });
    if (error.retryAfterSeconds !== undefined) {
      response.setHeader('Retry-After', String(error.retryAfterSeconds));
      return fail(status, error.code, { retryAfterSeconds: error.retryAfterSeconds });
    }
    return fail(status, error.code);
  }
}

const savedBody = (item: SavedItemView) => ({
  savedId: item.savedId,
  offerId: item.offerId,
  variantId: item.variantId,
  savedAt: item.savedAt.toString(),
  state: item.state,
  reason: item.reason,
  sellerId: item.sellerId,
  unitPrice: item.unitPrice === null ? null : money(item.unitPrice),
  availability: item.availability,
  display: displayBody(item.display),
  sellerName: item.sellerName,
});

const written = (value: LineWritten) => ({
  body: {
    lineId: value.lineId,
    quantity: value.quantity,
    changed: value.changed,
    clamped: value.clamped,
  },
  cookie: value.cookie,
});
