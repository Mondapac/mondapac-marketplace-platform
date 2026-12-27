import { Body, Controller, Get, Header, Logger, Put, Req } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { SetOwnShopPoints } from '../application/use-cases/set-own-shop-points.use-case';
import { ViewOwnShopPoints } from '../application/use-cases/view-own-shop-points.use-case';
import { closedBody, settle } from './http-answers';
import {
  OwnShopPointsBody,
  SetOwnShopPointsRequest,
  ShopTermsBody,
  ownShopPointsBody,
  shopTermsBody,
} from './shop-points.dto';

const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const UNAVAILABLE = { ...ERROR, description: 'loyalty.unavailable: not configured in the Market' };
const NO_STORE = ['Cache-Control', 'no-store'] as const;

/** The extra points the own shop gives and pays for (marketing PR 6.8). */
@ApiTags('loyalty')
@RoutePopulation('seller')
@ReadsSession()
@Controller('loyalty/seller/shop-points')
export class SellerShopPointsController {
  readonly #logger = new Logger('SellerShopPointsController');

  constructor(
    private readonly view: ViewOwnShopPoints,
    private readonly change: SetOwnShopPoints,
  ) {}

  @Get()
  @Header(...NO_STORE)
  @ApiOperation({
    summary: 'The extra points the own shop gives, and their price (seller)',
    description: 'Needs loyalty.own-shop-points.manage; refused in a Login as Seller session.',
  })
  @ApiOkResponse({ type: OwnShopPointsBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async read(@Call() context: CallContext) {
    const result = await this.view.execute(context, undefined);
    return ownShopPointsBody(
      settle(this.#logger, 'loyalty.own-shop-points-route', context, result),
    );
  }

  @Put()
  @Header(...NO_STORE)
  @ApiOperation({
    summary: 'Set the extra points the own shop gives (seller)',
    description:
      'Needs loyalty.own-shop-points.manage; refused in a Login as Seller session. For orders placed ' +
      'from now on. 0 points turns them off, also while the program is closed. Audited.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'Required on every unsafe route.' })
  @ApiBody({ type: SetOwnShopPointsRequest })
  @ApiOkResponse({ type: ShopTermsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'loyalty.shop-points-changed (read it again: the price or the shop’s points changed) or loyalty.shop-points-closed',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async set(@Call() context: CallContext, @Req() request: Request, @Body() body: unknown) {
    const input = closedBody(request, body, [
      'perMajor',
      'productIds',
      'pricePer100Minor',
      'expectedVersion',
    ]);
    const result = await this.change.execute(context, input);
    return shopTermsBody(
      settle(this.#logger, 'loyalty.own-shop-points-set-route', context, result),
    );
  }
}
