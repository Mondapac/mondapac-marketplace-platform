import { Controller, Get, Logger, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiProduces,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { writeChunks } from '../../../platform/list-export';
import { CountCampaigns } from '../application/use-cases/count-campaigns.use-case';
import { ExportCampaigns } from '../application/use-cases/export-campaigns.use-case';
import {
  CAMPAIGN_EXPORT_COLUMNS,
  CAMPAIGN_LIST_VIEWS,
  CAMPAIGN_SORTS,
  ListCampaigns,
} from '../application/use-cases/list-campaigns.use-case';
import { CAMPAIGN_GOALS, CAMPAIGN_KINDS } from '../domain/campaign';
import { DOCS, noStore, settle } from './http-answers';
import {
  CampaignListCountsBody,
  CampaignListPageBody,
  campaignListPageBody,
} from './marketing.dto';

const Q = { name: 'q', required: false, description: 'Part of the name.' };
const GOAL = {
  name: 'goal',
  required: false,
  description: `Comma-separated: ${CAMPAIGN_GOALS.join(', ')}.`,
};
const KIND = {
  name: 'kind',
  required: false,
  description: `Comma-separated: ${CAMPAIGN_KINDS.join(', ')}.`,
};
const OCCASION = { name: 'occasion', required: false, description: 'The key of an occasion.' };
const VIEW = { name: 'view', required: false, enum: [...CAMPAIGN_LIST_VIEWS] };
const SORT = {
  name: 'sort',
  required: false,
  enum: [...CAMPAIGN_SORTS],
  description: 'Default starts.',
};
const DIRECTION = { name: 'direction', required: false, enum: ['asc', 'desc'] };

/** The admin Campaigns super list: the page, the tab counts and the file. */
@ApiTags('marketing')
@RoutePopulation('admin')
@ReadsSession()
@Controller('marketing/admin/campaign-list')
export class AdminCampaignListController {
  readonly #logger = new Logger('AdminCampaignListController');

  constructor(
    private readonly list: ListCampaigns,
    private readonly count: CountCampaigns,
    private readonly exportList: ExportCampaigns,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The Campaigns super list (admin)',
    description:
      'Needs marketing.campaign.view. Tabs, search, filters, sort and page numbers or Previous ' +
      'and Next.',
  })
  @ApiQuery(VIEW)
  @ApiQuery(Q)
  @ApiQuery(GOAL)
  @ApiQuery(KIND)
  @ApiQuery(OCCASION)
  @ApiQuery(SORT)
  @ApiQuery(DIRECTION)
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiOkResponse({ type: CampaignListPageBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async index(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CampaignListPageBody> {
    noStore(response);
    const result = await this.list.execute(context, { query: request.query });
    return campaignListPageBody(settle(this.#logger, 'marketing.list-route', context, result));
  }

  @Get('counts')
  @ApiOperation({
    summary: 'How many campaigns each tab of the list holds (admin)',
    description: 'Needs marketing.campaign.view. Under the same search and filters as the list.',
  })
  @ApiQuery(Q)
  @ApiQuery(GOAL)
  @ApiQuery(KIND)
  @ApiQuery(OCCASION)
  @ApiOkResponse({ type: CampaignListCountsBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async counts(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CampaignListCountsBody> {
    noStore(response);
    const result = await this.count.execute(context, { query: request.query });
    return { counts: settle(this.#logger, 'marketing.counts-route', context, result) };
  }

  @Get('export')
  @ApiOperation({
    summary: 'The Campaigns list as a CSV or XLSX file (admin)',
    description:
      'Needs marketing.campaign.view. The id and name are always there; `columns` adds ' +
      `${CAMPAIGN_EXPORT_COLUMNS.join(', ')} (comma-separated). The rows are \`ids\` (at most 200; ` +
      'one that is not a campaign of the Market refuses the whole file as not found) or the tab, ' +
      'filters and sort of the list, at most 10,000. A CSV cell that starts like a formula is ' +
      'guarded.',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'xlsx'] })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiQuery(VIEW)
  @ApiQuery(Q)
  @ApiQuery(GOAL)
  @ApiQuery(KIND)
  @ApiQuery(OCCASION)
  @ApiQuery(SORT)
  @ApiQuery(DIRECTION)
  @ApiProduces('text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiOkResponse({ description: 'campaigns-<date>.csv or .xlsx, as an attachment' })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiPayloadTooLargeResponse({
    type: Object,
    description: 'batch.too-large (details.max, total)',
  })
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async download(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    noStore(response);
    const result = await this.exportList.execute(context, { query: request.query });
    const file = settle(this.#logger, 'marketing.export-route', context, result);
    response.status(200);
    response.setHeader('Content-Type', file.contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, file.chunks);
    } catch {
      // The status line is gone: end the connection, so the client sees a failed download.
      this.#logger.warn({
        msg: 'marketing.export-route',
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }
}
