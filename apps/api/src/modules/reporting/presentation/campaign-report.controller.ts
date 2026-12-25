import { Controller, Get, HttpException, Logger, Param, Res } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ViewCampaignMargin } from '../application/use-cases/view-campaign-margin.use-case';
import {
  ViewCampaignResults,
  type CampaignReportFailure,
} from '../application/use-cases/view-campaign-results.use-case';
import { CampaignReportBody, campaignReportBody } from './campaign-report.dto';

const ERROR = { type: Object };

const statusOf = (code: CampaignReportFailure['code']): number =>
  code === 'marketing.not-found'
    ? 404
    : code === 'marketing.unavailable'
      ? 503
      : ACCESS_DENIED_STATUS[code];

/**
 * The results of one marketing campaign (marketing plan PR 4.4). `Cache-Control: no-store`. Logs
 * codes and ids of the request only, never a figure.
 */
@ApiTags('reporting')
@RoutePopulation('admin')
@ReadsSession()
@Controller('reporting/admin/campaigns')
export class CampaignReportController {
  readonly #logger = new Logger('CampaignReportController');

  constructor(
    private readonly results: ViewCampaignResults,
    private readonly margin: ViewCampaignMargin,
  ) {}

  @Get(':id')
  @ApiOperation({
    summary: 'What one marketing campaign brought and cost',
    description:
      'Needs marketing.campaign.view, commission-payouts.settlement.view and ' +
      'promotions.promotion.manage; `margin` also needs reporting.delivery-report.view and is ' +
      'null without it. Only a platform admin acting as themselves. An order is the ' +
      "campaign's when one of its links or partner codes brought it, or when it took one of its " +
      'discounts while it ran; it counts once. Unpaid, cancelled and fully refunded orders are ' +
      'left out of everything but the cost and the margin. The figures can still change after ' +
      'the end, by late orders and refunds.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: CampaignReportBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'marketing.not-found' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'access.unavailable, or marketing.unavailable: the Market configures none',
  })
  async view(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') campaignId: string,
  ): Promise<CampaignReportBody> {
    response.setHeader('Cache-Control', 'no-store');
    const results = await this.results.execute(context, { campaignId });
    // The margin fails alone: its keys are more, and the results are worth showing without it.
    const margin = results.ok ? await this.margin.execute(context, { campaignId }) : null;
    this.#logger.log({
      msg: 'reporting.campaign-report',
      outcome: results.ok ? 'ok' : results.error.code,
      margin: margin === null ? 'not-read' : margin.ok ? 'ok' : margin.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!results.ok) {
      const { code } = results.error;
      throw new HttpException({ statusCode: statusOf(code), code }, statusOf(code));
    }
    if (margin?.ok) return campaignReportBody(results.value, margin.value);
    const denied = margin?.error.code === 'access.denied';
    return campaignReportBody(results.value, denied ? 'denied' : 'unavailable');
  }
}
