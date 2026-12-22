import { Controller, Get, Logger, Param, Query, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { recentViewsRequestOf } from '../../engagement';
import { ListPersonalShowcaseGuest } from '../application/use-cases/list-personal-showcase-guest.use-case';
import { ListPersonalShowcase } from '../application/use-cases/list-personal-showcase.use-case';
import { fail } from './shelf-request';
import { PersonalShowcasePageBody, showcaseBody } from './showcase.dto';

/**
 * One personal showcase ("for you", "recently viewed"; showcases phase 5) filled for the shopper
 * of the request: the signed-in customer of the session or, without one, the engagement guest
 * cookie; never a query or body field. The public `search/showcases` answer gives such a showcase
 * with no items; the buyer site asks here, only after the buyer accepted Personalization. Under
 * Global Privacy Control, with the customer's switch off, for a guest without
 * `Engagement-Consent: granted`, or with no views, `showcase` is null. Rate class
 * `public-showcases`, like the public read. `no-store`; never cached;
 * no cookie is set, extended or cleared; the cookie is never logged.
 */
@ApiTags('search')
@RoutePopulation('customer')
@Controller('search/showcases')
export class PersonalShowcaseController {
  readonly #logger = new Logger('PersonalShowcaseController');

  constructor(
    private readonly forCustomer: ListPersonalShowcase,
    private readonly forGuest: ListPersonalShowcaseGuest,
  ) {}

  @Get(':id/personal')
  // Several uncached reads per call: the showcases read's own per-origin class (Hassan, PR 2045).
  @RateLimit('public-showcases')
  @ReadsSession()
  @ApiOperation({
    summary: 'One personal showcase, filled for this shopper (customer or guest)',
    description:
      'Only for a live showcase whose source is "for you" or "recently viewed"; any other id is ' +
      '`showcase: null`, alike. Built like every showcase (catalog and sellers re-check, prices, ' +
      'card details) from the shopper’s recent views. Null with Sec-GPC: 1, the customer’s ' +
      'personalization switch off, a guest without Engagement-Consent: granted, no views or too ' +
      'few products. No query field is allowed.',
  })
  @ApiParam({ name: 'id', description: 'The showcase id.' })
  @ApiHeader({ name: 'Sec-GPC', required: false, description: '1: nothing personal is used' })
  @ApiHeader({
    name: 'Engagement-Consent',
    required: false,
    description: 'granted: the guest accepted the behaviour cookie. Ignored for a customer.',
  })
  @ApiOkResponse({ type: PersonalShowcasePageBody })
  @ApiBadRequestResponse({ description: 'validation.failed (details.fields)' })
  @ApiTooManyRequestsResponse({ description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ description: 'search.unavailable' })
  async personal(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
  ): Promise<PersonalShowcasePageBody> {
    response.setHeader('Cache-Control', 'no-store');
    const unknown = Object.keys(query)
      .sort()
      .slice(0, 10)
      .map((key) => ({
        path: Array.from(key).slice(0, 64).join('').replace(/\p{C}/gu, '�'),
        code: 'unknown-field',
      }));
    if (unknown.length > 0) throw fail(400, 'validation.failed', { fields: unknown });
    const input = {
      showcaseId: id,
      privacy: recentViewsRequestOf(request.headers, context.market.marketId),
    };
    const result = await (
      context.actor.kind === 'authenticated' ? this.forCustomer : this.forGuest
    ).execute(context, input);
    if (result.ok) {
      const page = result.value;
      return {
        now: page.now.toString(),
        timeZone: page.timeZone,
        showcase: page.showcase === null ? null : showcaseBody(page.showcase),
      };
    }
    const { error } = result;
    if (error.code === 'validation.failed') throw fail(400, error.code, { fields: error.fields });
    const denied = ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS];
    if (denied !== undefined) throw fail(denied, error.code);
    this.#logger.warn({
      msg: 'search.personal-showcase-refused',
      code: error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    throw fail(503, 'search.unavailable');
  }
}
