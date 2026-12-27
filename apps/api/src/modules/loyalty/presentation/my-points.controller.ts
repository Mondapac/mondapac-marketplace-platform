import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Logger,
  Param,
  Post,
  Query,
  Req,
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
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiServiceUnavailableResponse,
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
import { RedeemPoints } from '../application/use-cases/redeem-points.use-case';
import { ViewMyEarning } from '../application/use-cases/view-my-earning.use-case';
import { ViewMyPoints } from '../application/use-cases/view-my-points.use-case';
import { ViewMyRedemption } from '../application/use-cases/view-my-redemption.use-case';
import { closed, closedBody, settle } from './http-answers';
import {
  MyEarningBody,
  MyPointsBody,
  RedeemRequestBody,
  RedemptionBody,
  myEarningBody,
  myPointsBody,
  redemptionBody,
} from './my-points.dto';

const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const NO_STORE = ['Cache-Control', 'no-store'] as const;

/**
 * The signed-in buyer's points (marketing PR 6.3). The account comes from the session, never from the
 * request.
 */
@ApiTags('loyalty')
@RoutePopulation('customer')
@ReadsSession()
@Controller('loyalty')
export class MyPointsController {
  readonly #logger = new Logger('MyPointsController');

  constructor(
    private readonly view: ViewMyPoints,
    private readonly earning: ViewMyEarning,
    private readonly redeem: RedeemPoints,
    private readonly redemption: ViewMyRedemption,
  ) {}

  @Get('mine')
  @Header(...NO_STORE)
  @ApiOperation({ summary: "The buyer's points, the rewards they buy and the newest redemptions" })
  @ApiOkResponse({ type: MyPointsBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'loyalty.disabled' })
  async mine(@Call() context: CallContext) {
    const result = await this.view.execute(context, {});
    return myPointsBody(settle(this.#logger, 'loyalty.my-points-route', context, result));
  }

  @Get('mine/earning')
  @Header(...NO_STORE)
  @ApiOperation({
    summary: 'The points a purchase would give the buyer now',
    description:
      'For the product page and the cart. An order gives less for a share paid with store credit, ' +
      "and nothing for goods of the buyer's own shop.",
  })
  @ApiQuery({
    name: 'shops',
    required: false,
    description: 'Up to 50 shop ids, comma separated: those that give extra points are in `shops`.',
  })
  @ApiOkResponse({ type: MyEarningBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'loyalty.disabled' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: "loyalty.unavailable: the buyer's level cannot be read, so the rate is not known",
  })
  async purchase(@Call() context: CallContext, @Query() query: Record<string, unknown>) {
    const result = await this.earning.execute(context, closed(query, ['shops']));
    return myEarningBody(settle(this.#logger, 'loyalty.my-earning-route', context, result));
  }

  @Post('redemptions')
  @HttpCode(200)
  @Header(...NO_STORE)
  @ApiOperation({
    summary: 'Turn points into a reward',
    description:
      'Takes the points and answers HELD; the reward is made right after, so read the redemption ' +
      'again. When none can be made, the points come back by themselves (RETURNED). The same ' +
      '`requestKey` answers the same redemption and takes nothing twice.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'Required on every unsafe route.' })
  @ApiBody({ type: RedeemRequestBody })
  @ApiOkResponse({ type: RedemptionBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'loyalty.disabled' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'loyalty.program-changed (read the points again), loyalty.reward-not-available, ' +
      'loyalty.limit-reached (details.limit: MONTH or YEAR), loyalty.not-enough-points, ' +
      'loyalty.redemption-stopped or idempotency.key-reused',
  })
  @ApiTooManyRequestsResponse({
    ...ERROR,
    description: 'loyalty.too-many-redemptions: 20 in 24 hours',
  })
  async take(@Call() context: CallContext, @Req() request: Request, @Body() body: unknown) {
    const input = closedBody(request, body, ['rewardId', 'programVersion', 'requestKey']);
    const result = await this.redeem.execute(context, input);
    return redemptionBody(settle(this.#logger, 'loyalty.redeem-route', context, result));
  }

  @Get('redemptions/:id')
  @Header(...NO_STORE)
  @ApiOperation({ summary: 'How one of the redemptions of the buyer went' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: RedemptionBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'loyalty.redemption-not-found' })
  async one(@Call() context: CallContext, @Param('id') redemptionId: string) {
    const result = await this.redemption.execute(context, { redemptionId });
    return redemptionBody(settle(this.#logger, 'loyalty.my-redemption-route', context, result));
  }
}
