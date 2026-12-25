import { Controller, Get, Logger, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { err } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  MAX_CONTENT_CAMPAIGNS_READ,
  type DatedContentKind,
} from '../application/content-campaigns-flow';
import { ViewPopupCampaigns } from '../application/use-cases/view-popup-campaigns.use-case';
import { ViewShowcaseCampaigns } from '../application/use-cases/view-showcase-campaigns.use-case';
import { ViewSlideCampaigns } from '../application/use-cases/view-slide-campaigns.use-case';
import { DOCS, noStore, refuseUnknown, settle } from './http-answers';
import { ContentCampaignsBody, contentCampaignsBody } from './marketing.dto';

const KINDS: readonly DatedContentKind[] = ['POPUP', 'SLIDE', 'SHOWCASE'];

/**
 * For the lists and editors of popups, slides and showcases: the campaigns that decide when buyers
 * see them. Each kind has its own use case, because each has its own key.
 */
@ApiTags('marketing')
@RoutePopulation('admin')
@ReadsSession()
@Controller('marketing/admin/content-campaigns')
export class AdminContentCampaignsController {
  readonly #logger = new Logger('AdminContentCampaignsController');
  readonly #byKind: Readonly<
    Record<DatedContentKind, ViewPopupCampaigns | ViewSlideCampaigns | ViewShowcaseCampaigns>
  >;

  constructor(
    popups: ViewPopupCampaigns,
    slides: ViewSlideCampaigns,
    showcases: ViewShowcaseCampaigns,
  ) {
    this.#byKind = { POPUP: popups, SLIDE: slides, SHOWCASE: showcases };
  }

  @Get()
  @ApiOperation({
    summary: 'The planned campaigns that decide when popups, slides or showcases show (admin)',
    description:
      'Needs the read key of the kind: storefront.popup.read, storefront.slide.read or ' +
      'storefront.showcase.read. Name and dates of each campaign only; marketing.campaign.view is ' +
      'not needed. Answers no items while the Market does not show content by campaign dates.',
  })
  @ApiQuery({ name: 'kind', enum: [...KINDS] })
  @ApiQuery({
    name: 'ids',
    description: `Comma-separated ids, at most ${MAX_CONTENT_CAMPAIGNS_READ}; of the slides themselves for SLIDE.`,
  })
  @ApiOkResponse({ type: ContentCampaignsBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async index(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ContentCampaignsBody> {
    noStore(response);
    refuseUnknown(request.query, ['kind', 'ids']);
    const { ids } = request.query;
    const kind = KINDS.find((one) => one === request.query.kind);
    const result =
      kind === undefined
        ? err({ code: 'validation.failed', fields: [{ path: 'kind', code: 'value' }] } as const)
        : await this.#byKind[kind].execute(context, {
            ids: typeof ids === 'string' ? ids.split(',') : null,
          });
    return contentCampaignsBody(
      settle(this.#logger, 'marketing.content-campaigns-route', context, result),
    );
  }
}
