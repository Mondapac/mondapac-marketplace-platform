import { Body, Controller, Get, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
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
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import { writeChunks } from '../../../platform/list-export';
import { CountOwnPromotions } from '../application/use-cases/count-own-promotions.use-case';
import { ExportOwnPromotions } from '../application/use-cases/export-own-promotions.use-case';
import {
  ListOwnPromotionPage,
  OWN_PROMOTION_EXPORT_COLUMNS,
  OWN_PROMOTION_VIEWS,
} from '../application/use-cases/list-own-promotion-page.use-case';
import { PROMOTION_LIST_SORTS } from '../application/use-cases/list-admin-promotions.use-case';
import { PreviewOwnPromotion } from '../application/use-cases/preview-own-promotion.use-case';
import { ViewOwnPromotion } from '../application/use-cases/view-own-promotion.use-case';
import { ViewOwnPromotionFormOptions } from '../application/use-cases/view-own-promotion-form-options.use-case';
import { DISPLAY_STATUSES } from '../domain/display-status';
import { closedBody, refusal } from './http-answers';
import {
  OwnPromotionDetailBody,
  OwnPromotionFormOptionsBody,
  OwnPromotionListCountsBody,
  OwnPromotionListPageBody,
  OwnPromotionSampleBody,
  OwnPromotionSampleRequest,
  ownDetailBody,
  ownFormOptionsBody,
  ownPromotionListCountsBody,
  ownPromotionListPageBody,
  ownSampleBody,
} from './seller-promotion-list.dto';

const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const DENIED = {
  ...ERROR,
  description:
    'access.denied: no promotions.own-promotion.manage, a seller who is not approved, or an ' +
    'acting-as session',
};
const DISABLED = { ...ERROR, description: 'promotions.disabled' };
const NOT_FOUND = { ...ERROR, description: 'promotions.disabled or promotions.not-found' };
const UNAVAILABLE = { ...ERROR, description: 'promotions.unavailable' };

const VIEW = { name: 'view', required: false, enum: [...OWN_PROMOTION_VIEWS] };
const Q = {
  name: 'q',
  required: false,
  description: 'Part of the name, or the start of the code.',
};
const TYPE = { name: 'type', required: false, description: 'Promotion types, comma-separated.' };
const STATUS = { name: 'status', required: false, enum: [...DISPLAY_STATUSES] };
const BUDGET = {
  name: 'budget',
  required: false,
  enum: ['warning'],
  description: 'Running promotions that have used 80 percent of their budget or more.',
};
const SORT = { name: 'sort', required: false, enum: [...PROMOTION_LIST_SORTS] };
const DIRECTION = { name: 'direction', required: false, enum: ['asc', 'desc'] };

/**
 * The seller's own promotions as a super list, one of them, and what its form asks (marketing plan
 * PR 0.6). The seller comes from the session, never from the request. Thin adapters over the use
 * cases; every answer is `Cache-Control: no-store`, and a log line holds codes only, never a
 * promotion's name or code.
 */
@ApiTags('promotions')
@RoutePopulation('seller')
@ReadsSession()
@Controller('promotions/seller')
export class SellerPromotionListController {
  readonly #logger = new Logger('SellerPromotionListController');

  constructor(
    private readonly list: ListOwnPromotionPage,
    private readonly count: CountOwnPromotions,
    private readonly exportList: ExportOwnPromotions,
    private readonly view: ViewOwnPromotion,
    private readonly formOptions: ViewOwnPromotionFormOptions,
    private readonly preview: PreviewOwnPromotion,
  ) {}

  @Get('list')
  @ApiOperation({
    summary: 'The super list of the seller own promotions',
    description: 'Tabs, search, filters, sort and page numbers or Previous and Next.',
  })
  @ApiQuery(VIEW)
  @ApiQuery(Q)
  @ApiQuery(TYPE)
  @ApiQuery(STATUS)
  @ApiQuery(BUDGET)
  @ApiQuery(SORT)
  @ApiQuery(DIRECTION)
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiOkResponse({ type: OwnPromotionListPageBody })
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
    return ownPromotionListPageBody(this.settle('promotions.own-list-route', context, result));
  }

  @Get('list/counts')
  @ApiOperation({
    summary: 'How many of the seller own promotions each tab holds',
    description:
      'Under the same search and filters as the list, with the number of running promotions at 80 ' +
      'percent of their budget or more.',
  })
  @ApiQuery(Q)
  @ApiQuery(TYPE)
  @ApiQuery(STATUS)
  @ApiQuery(BUDGET)
  @ApiOkResponse({ type: OwnPromotionListCountsBody })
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
    return ownPromotionListCountsBody(this.settle('promotions.own-counts-route', context, result));
  }

  @Get('list/export')
  @ApiOperation({
    summary: 'The seller own promotions as a CSV or XLSX file',
    description:
      'The id, name and code are always there; `columns` adds ' +
      `${OWN_PROMOTION_EXPORT_COLUMNS.join(', ')} (comma-separated). The rows are \`ids\` (at most ` +
      '200; one that is not the seller own refuses the whole file as not found) or the tab, ' +
      'filters and sort of the list, at most 10,000. A CSV cell that starts like a formula is ' +
      'guarded.',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'xlsx'] })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiQuery(VIEW)
  @ApiQuery(Q)
  @ApiQuery(TYPE)
  @ApiQuery(STATUS)
  @ApiQuery(BUDGET)
  @ApiQuery(SORT)
  @ApiQuery(DIRECTION)
  @ApiProduces('text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiOkResponse({ description: 'discounts-<date>.csv or .xlsx, as an attachment' })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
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
      'promotions.own-export-route',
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
        msg: 'promotions.own-export-route',
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }

  @Get('form-options')
  @ApiOperation({
    summary: 'What the seller form says before anything is saved',
    description:
      'The Market currency, zone and limits, whether everything this seller starts waits for ' +
      'approval, and how many promotions it has of the number allowed.',
  })
  @ApiOkResponse({ type: OwnPromotionFormOptionsBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(DISABLED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async options(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.formOptions.execute(context, {});
    return ownFormOptionsBody(this.settle('promotions.own-form-options-route', context, result));
  }

  @Get('promotions/:id')
  @ApiOperation({ summary: 'One of the seller own promotions' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: OwnPromotionDetailBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async one(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, { promotionId: id });
    return ownDetailBody(this.settle('promotions.own-view-route', context, result));
  }

  @Post('preview')
  @HttpCode(200)
  @ApiOperation({
    summary: 'What the seller receives from a sample sale under a promotion that is not saved',
    description:
      '`promotion` holds the fields of a create; `lines` (at most 20) the sample. The same ' +
      'calculation as checkout, with only this promotion, on the seller own commission rate and a ' +
      'general tax rate. Nothing is saved.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: OwnPromotionSampleRequest })
  @ApiOkResponse({ type: OwnPromotionSampleBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse(DISABLED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async sample(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const refused = closedBody(request, body, ['promotion', 'lines']);
    if (refused !== null) throw refused;
    const result = await this.preview.execute(context, body as Record<string, unknown>);
    return ownSampleBody(this.settle('promotions.own-preview-route', context, result));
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
