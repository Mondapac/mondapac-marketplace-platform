import { Body, Controller, Get, Header, HttpCode, Logger, Param, Post, Req } from '@nestjs/common';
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
  ApiTags,
  ApiTooManyRequestsResponse,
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
import { ViewMyPoints } from '../application/use-cases/view-my-points.use-case';
import { ViewMyRedemption } from '../application/use-cases/view-my-redemption.use-case';
import { closedBody, settle } from './http-answers';
import {
  MyPointsBody,
  RedeemRequestBody,
  RedemptionBody,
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
    private readonly redeem: RedeemPoints,
    private readonly redemption: ViewMyRedemption,
  ) {}

  @Get('mine')
  @Header(...NO_STORE)
  @ApiOperation({ summary: "The buyer's points and the rewards they can be turned into" })
  @ApiOkResponse({ type: MyPointsBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'loyalty.disabled' })
  async mine(@Call() context: CallContext) {
    const result = await this.view.execute(context, {});
    return myPointsBody(settle(this.#logger, 'loyalty.my-points-route', context, result));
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
