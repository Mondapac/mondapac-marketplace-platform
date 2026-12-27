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
import { SetShopPointsPrice } from '../application/use-cases/set-shop-points-price.use-case';
import { ViewShopPointsPrice } from '../application/use-cases/view-shop-points-price.use-case';
import { closedBody, settle } from './http-answers';
import {
  SetShopPointsPriceRequest,
  ShopPointsPriceBody,
  ShopPointsPriceViewBody,
  shopPointsPriceViewBody,
  shopPointsPriceBody,
} from './shop-points.dto';

const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const UNAVAILABLE = { ...ERROR, description: 'loyalty.unavailable: not configured in the Market' };
const NO_STORE = ['Cache-Control', 'no-store'] as const;

/** What shops pay for the extra points they give (marketing PR 6.8), for admins. */
@ApiTags('loyalty')
@RoutePopulation('admin')
@ReadsSession()
@Controller('loyalty/admin/shop-points')
export class AdminShopPointsController {
  readonly #logger = new Logger('AdminShopPointsController');

  constructor(
    private readonly view: ViewShopPointsPrice,
    private readonly change: SetShopPointsPrice,
  ) {}

  @Get()
  @Header(...NO_STORE)
  @ApiOperation({
    summary: 'What shops pay for 100 extra points (admin)',
    description: 'Needs loyalty.program.view.',
  })
  @ApiOkResponse({ type: ShopPointsPriceViewBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async read(@Call() context: CallContext) {
    const result = await this.view.execute(context, undefined);
    return shopPointsPriceViewBody(
      settle(this.#logger, 'loyalty.shop-points-price-route', context, result),
    );
  }

  @Put()
  @Header(...NO_STORE)
  @ApiOperation({
    summary: 'Set what shops pay for 100 extra points (admin)',
    description:
      'Needs loyalty.program.publish and a fresh two-step code; refused in an acting-as session. ' +
      'For what shops save from now on: the others keep the price they agreed to. Audited.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'Required on every unsafe route.' })
  @ApiBody({ type: SetShopPointsPriceRequest })
  @ApiOkResponse({ type: ShopPointsPriceBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, request.csrf, second-factor.required or second-factor.enrolment-required',
  })
  @ApiConflictResponse({ ...ERROR, description: 'loyalty.shop-points-changed: read it again' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async set(@Call() context: CallContext, @Req() request: Request, @Body() body: unknown) {
    const input = closedBody(request, body, ['pricePer100Minor', 'expectedVersion']);
    const result = await this.change.execute(context, input);
    return shopPointsPriceBody(
      settle(this.#logger, 'loyalty.shop-points-price-set-route', context, result),
    );
  }
}
