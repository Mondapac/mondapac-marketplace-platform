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
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { writeChunks } from '../../../platform/list-export';
import { CountAdminPromotions } from '../application/use-cases/count-admin-promotions.use-case';
import { ExportAdminPromotions } from '../application/use-cases/export-admin-promotions.use-case';
import {
  ListAdminPromotions,
  PROMOTION_EXPORT_COLUMNS,
  PROMOTION_LIST_SORTS,
  PROMOTION_LIST_VIEWS,
  PROMOTION_OWNERS,
} from '../application/use-cases/list-admin-promotions.use-case';
import { DISPLAY_STATUSES } from '../domain/display-status';
import { FUNDINGS } from '../domain/promotion';
import {
  PromotionListCountsBody,
  PromotionListPageBody,
  promotionListCountsBody,
  promotionListPageBody,
} from './admin-promotion-list.dto';
import { refusal } from './http-answers';

const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const DENIED = {
  ...ERROR,
  description:
    'access.denied: no promotions.promotion.view, an acting-as session, or a money filter, ' +
    'column or the review tab without promotions.promotion.manage',
};
const DISABLED = { ...ERROR, description: 'promotions.disabled' };
const UNAVAILABLE = { ...ERROR, description: 'promotions.unavailable' };

const MANAGER_ONLY = 'Only with promotions.promotion.manage.';
const Q = {
  name: 'q',
  required: false,
  description: 'Part of the name, or the start of the code.',
};
const TYPE = { name: 'type', required: false, description: 'Promotion types, comma-separated.' };
const OWNER = { name: 'owner', required: false, enum: [...PROMOTION_OWNERS] };
const FUNDING = {
  name: 'funding',
  required: false,
  enum: [...FUNDINGS],
  description: MANAGER_ONLY,
};
const STATUS = { name: 'status', required: false, enum: [...DISPLAY_STATUSES] };
const BUDGET = {
  name: 'budget',
  required: false,
  enum: ['warning'],
  description: `Running promotions that have used 80 percent of their budget. ${MANAGER_ONLY}`,
};
const VIEW = { name: 'view', required: false, enum: [...PROMOTION_LIST_VIEWS] };
const SORT = { name: 'sort', required: false, enum: [...PROMOTION_LIST_SORTS] };
const DIRECTION = { name: 'direction', required: false, enum: ['asc', 'desc'] };

/**
 * The admin Promotions super list (marketing plan PR 0.3): the page, the tab counts and the file.
 * Thin adapters over the use cases; every answer is `Cache-Control: no-store`, and a log line holds
 * codes only, never a promotion's name or code.
 */
@ApiTags('promotions')
@RoutePopulation('admin')
@ReadsSession()
@Controller('promotions/admin/list')
export class AdminPromotionListController {
  readonly #logger = new Logger('AdminPromotionListController');

  constructor(
    private readonly list: ListAdminPromotions,
    private readonly count: CountAdminPromotions,
    private readonly exportList: ExportAdminPromotions,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The Promotions super list (admin)',
    description:
      'Needs promotions.promotion.view. Tabs, search, filters, sort and page numbers or Previous ' +
      'and Next. Without promotions.promotion.manage a row has money: null.',
  })
  @ApiQuery(VIEW)
  @ApiQuery(Q)
  @ApiQuery(TYPE)
  @ApiQuery(OWNER)
  @ApiQuery(FUNDING)
  @ApiQuery(STATUS)
  @ApiQuery(BUDGET)
  @ApiQuery(SORT)
  @ApiQuery(DIRECTION)
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiOkResponse({ type: PromotionListPageBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(DISABLED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async index(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, { query: request.query });
    return promotionListPageBody(this.settle('promotions.admin-list-route', context, result));
  }

  @Get('counts')
  @ApiOperation({
    summary: 'How many promotions each tab of the list holds (admin)',
    description:
      'Needs promotions.promotion.view. Under the same search and filters as the list; a manager ' +
      'also gets the number of running promotions at 80 percent of their budget or more.',
  })
  @ApiQuery(Q)
  @ApiQuery(TYPE)
  @ApiQuery(OWNER)
  @ApiQuery(FUNDING)
  @ApiQuery(STATUS)
  @ApiQuery(BUDGET)
  @ApiOkResponse({ type: PromotionListCountsBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(DISABLED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async counts(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.count.execute(context, { query: request.query });
    return promotionListCountsBody(this.settle('promotions.admin-counts-route', context, result));
  }

  @Get('export')
  @ApiOperation({
    summary: 'The Promotions list as a CSV or XLSX file (admin)',
    description:
      'Needs promotions.promotion.view. The id, name and code are always there; `columns` adds ' +
      `${PROMOTION_EXPORT_COLUMNS.join(', ')} (comma-separated; funding and budget only with ` +
      'promotions.promotion.manage). The rows are `ids` (at most 200; one that is not a promotion ' +
      'of the Market refuses the whole file as not found) or the tab, filters and sort of the ' +
      'list, at most 10,000. A CSV cell that starts like a formula is guarded.',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'xlsx'] })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiQuery(VIEW)
  @ApiQuery(Q)
  @ApiQuery(TYPE)
  @ApiQuery(OWNER)
  @ApiQuery(FUNDING)
  @ApiQuery(STATUS)
  @ApiQuery(BUDGET)
  @ApiQuery(SORT)
  @ApiQuery(DIRECTION)
  @ApiProduces('text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiOkResponse({ description: 'promotions-<date>.csv or .xlsx, as an attachment' })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large (details.max, total)' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async download(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.exportList.execute(context, { query: request.query });
    const { filename, contentType, chunks } = this.settle(
      'promotions.admin-export-route',
      context,
      result,
    );
    response.status(200);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, chunks);
    } catch {
      // The status line is gone: end the connection, so the client sees a failed download.
      this.#logger.warn({
        msg: 'promotions.admin-export-route',
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }

  private settle<T>(
    msg: string,
    context: CallContext,
    result: Result<T, { readonly code: string } & Record<string, unknown>>,
  ): T {
    this.#logger.log({
      msg,
      outcome: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
