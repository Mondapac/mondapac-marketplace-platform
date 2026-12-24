import { Controller, Get, Logger, Res } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ViewOwnClub } from '../application/use-cases/view-own-club.use-case';
import { refusal } from './http-answers';
import { OwnClubBody, ownClubBody } from './own-club.dto';

const ERROR = { type: Object };

/** The signed-in buyer's own membership. The account comes from the session, never the request. */
@ApiTags('memberships')
@RoutePopulation('customer')
@ReadsSession()
@Controller('memberships/me')
export class CustomerMembershipsController {
  readonly #logger = new Logger('CustomerMembershipsController');

  constructor(private readonly viewClub: ViewOwnClub) {}

  @Get('club')
  @ApiOperation({
    summary: "The buyer's level in the buyer club, the way to the next one and its benefits",
    description:
      'Answers memberships.club-closed (404) while the club is off or the buyer is on no plan of ' +
      'it. state unknown: the club is on but the level could not be worked out; ask again.',
  })
  @ApiOkResponse({ type: OwnClubBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'memberships.club-closed' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'memberships.unavailable' })
  async club(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewClub.execute(context, {});
    this.#logger.log({
      msg: 'memberships.view-own-club-route',
      outcome: result.ok ? result.value.state : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return ownClubBody(result.value);
  }
}
