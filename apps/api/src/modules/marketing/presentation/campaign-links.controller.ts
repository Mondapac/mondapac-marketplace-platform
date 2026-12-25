import { Body, Controller, Get, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { OpenCampaignLink } from '../application/use-cases/open-campaign-link.use-case';
import { ViewLinkCounting } from '../application/use-cases/view-link-counting.use-case';
import {
  CampaignLinkCountingBody,
  CampaignLinkOpenBody,
  CampaignLinkOpenRequest,
} from './campaign-link.dto';
import { DOCS, bodyOf, noStore, settle } from './http-answers';

/**
 * The buyer site asks where `/go/<slug>` goes (marketing plan PR 4.3). The route reads no session
 * and no cookie and sets none; only a number per link and Market day is kept, nothing about the
 * visitor. Whether the visitor may be remembered is the site's to decide, by their consent.
 */
@ApiTags('marketing')
@RoutePopulation('customer')
@RateLimit('default')
@Controller('marketing/campaign-links')
export class CampaignLinksController {
  readonly #logger = new Logger('CampaignLinksController');

  constructor(
    private readonly openLink: OpenCampaignLink,
    private readonly viewCounting: ViewLinkCounting,
  ) {}

  @Get('counting')
  @ApiOperation({
    summary: 'Whether this Market counts campaign links (public)',
    description: 'No session needed; the buyer site asks for permission only when it is true.',
  })
  @ApiOkResponse({ type: CampaignLinkCountingBody })
  @ApiTooManyRequestsResponse({ description: 'request.throttled' })
  async counting(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CampaignLinkCountingBody> {
    noStore(response);
    const result = await this.viewCounting.execute(context, undefined);
    const { counting } = settle(this.#logger, 'marketing.link-counting-route', context, result);
    return { counting };
  }

  @Post('open')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Where a campaign link goes, and one more opening of it (public)',
    description:
      'No session needed; none is read and no cookie is set. The page is answered also for a ' +
      'link that is off or whose campaign is over. An opening counts only while the link is on, ' +
      'its campaign runs and the Market counts links, never with Sec-GPC: 1.',
  })
  @ApiHeader({ name: 'Sec-GPC', required: false, description: '1: count nothing' })
  @ApiBody({ type: CampaignLinkOpenRequest })
  @ApiOkResponse({ type: CampaignLinkOpenBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiNotFoundResponse({ type: Object, description: 'marketing.not-found: no such link' })
  @ApiTooManyRequestsResponse({ description: 'request.throttled' })
  @ApiUnsupportedMediaTypeResponse({ type: Object, description: 'Not application/json' })
  async open(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ): Promise<CampaignLinkOpenBody> {
    noStore(response);
    const { slug, count } = bodyOf(request, requestBody, ['slug', 'count']);
    const result = await this.openLink.execute(context, {
      slug,
      count,
      globalPrivacyControl: request.headers['sec-gpc'] === '1',
    });
    const { path, counts } = settle(this.#logger, 'marketing.link-open-route', context, result);
    return { path, counts };
  }
}
